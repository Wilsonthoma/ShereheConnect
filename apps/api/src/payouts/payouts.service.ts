import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  BookingStatus,
  PayoutStatus,
  PaymentMethodType,
  Prisma,
  SettlementStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { DarajaService } from '../payments/daraja.service';
import { PrismaService } from '../prisma/prisma.service';
import { PayoutFilterDto } from './dto/payout-filter.dto';

const LOCK_KEY = 'monthly_payout_run_lock';
const LOCK_TTL_MS = 30 * 60 * 1000;
const SETTINGS_KEYS = [
  'payouts_enabled',
  'ticket_commission_bps_standard',
  'ticket_commission_bps_subscribed',
  'payout_minimum_kes',
  'payout_maximum_kes',
] as const;

const ALLOWED_PAYOUT_METHODS = new Set<PaymentMethodType>([
  PaymentMethodType.POCHI,
  PaymentMethodType.SEND_MONEY,
]);

type EligibleBooking = {
  id: string;
  totalAmountKes: number;
  event: {
    id: string;
    title: string;
    organizerId: string;
  };
};

type OrganizerForPayout = {
  id: string;
  userId: string;
  payoutPhone: string | null;
  payoutMethod: {
    isActive: boolean;
    methodType: PaymentMethodType | null;
    phoneNumber: string | null;
  } | null;
  paymentMethods: Array<{
    isActive: boolean;
    isDefault: boolean;
    methodType: PaymentMethodType | null;
    phoneNumber: string | null;
  }>;
  user: { id: string; phone: string | null } | null;
  subscriptions: Array<{ id: string }>;
};

@Injectable()
export class PayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly daraja: DarajaService,
    private readonly config: ConfigService,
  ) {}

  // ─────────────── helpers ───────────────

  private isPayoutsEnabled(): boolean {
    const raw = (
      process.env.PAYOUTS_ENABLED ??
      this.config.get<string>('PAYOUTS_ENABLED') ??
      'false'
    )
      .trim()
      .toLowerCase();
    return raw === 'true' || raw === '1' || raw === 'yes';
  }

  private getPreviousEatMonthRange(now = new Date()) {
    const eatOffsetMs = 3 * 60 * 60 * 1000;
    const eatNow = new Date(now.getTime() + eatOffsetMs);
    const year = eatNow.getUTCFullYear();
    const month = eatNow.getUTCMonth();
    const periodStart = new Date(
      Date.UTC(year, month - 1, 1, 0, 0, 0) - eatOffsetMs,
    );
    const periodEnd = new Date(
      Date.UTC(year, month, 1, 0, 0, 0) - eatOffsetMs,
    );
    const nextPayoutAt = new Date(
      Date.UTC(year, month + 1, 1, 2, 0, 0) - eatOffsetMs,
    );
    const periodKey = new Date(Date.UTC(year, month - 1, 1))
      .toISOString()
      .slice(0, 7);
    return { periodStart, periodEnd, nextPayoutAt, periodKey };
  }

  private async getSettingNumber(key: string, fallback: number): Promise<number> {
    const row = await this.prisma.platformSetting.findUnique({ where: { key } });
    const parsed = row ? Number(row.value) : NaN;
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  private async isDbPayoutsEnabled(): Promise<boolean> {
    const row = await this.prisma.platformSetting.findUnique({
      where: { key: 'payouts_enabled' },
    });
    if (!row) return true;
    return ['true', '1', 'yes'].includes(row.value.trim().toLowerCase());
  }

  private resolvePayoutPhone(organizer: OrganizerForPayout): string | null {
    const candidates = [
      organizer.payoutMethod?.isActive &&
      organizer.payoutMethod.methodType &&
      ALLOWED_PAYOUT_METHODS.has(organizer.payoutMethod.methodType)
        ? organizer.payoutMethod.phoneNumber
        : null,
      organizer.paymentMethods.find(
        (m) =>
          m.isActive &&
          m.isDefault &&
          m.methodType &&
          ALLOWED_PAYOUT_METHODS.has(m.methodType),
      )?.phoneNumber,
      organizer.payoutPhone,
      organizer.user?.phone,
    ];
    for (const raw of candidates) {
      const cleaned = raw?.trim();
      if (cleaned) return this.daraja.formatMsisdn(cleaned);
    }
    return null;
  }

  private async acquireRunLock(): Promise<boolean> {
    const now = Date.now();
    const existing = await this.prisma.platformSetting.findUnique({
      where: { key: LOCK_KEY },
    });
    if (existing) {
      const acquiredAt = Number(existing.value);
      if (Number.isFinite(acquiredAt) && now - acquiredAt < LOCK_TTL_MS) {
        return false;
      }
      await this.prisma.platformSetting.deleteMany({ where: { key: LOCK_KEY } });
    }
    try {
      await this.prisma.platformSetting.create({
        data: { key: LOCK_KEY, value: String(now) },
      });
      return true;
    } catch {
      return false;
    }
  }

  private async releaseRunLock(): Promise<void> {
    await this.prisma.platformSetting.deleteMany({ where: { key: LOCK_KEY } });
  }

  private async recordAuditLog(params: {
    userId?: string | null;
    action: string;
    entityId: string;
    changes: Prisma.InputJsonValue;
  }) {
    await this.prisma.auditLog.create({
      data: {
        userId: params.userId ?? null,
        action: params.action,
        entityType: 'ORGANIZER_PAYOUT',
        entityId: params.entityId,
        changes: params.changes,
      },
    });
  }

  // ─────────────── monthly run ───────────────

  @Cron('0 2 1 * *', { timeZone: 'Africa/Nairobi' })
  async handleMonthlyCron() {
    await this.runMonthlyPayout();
  }

  async runMonthlyPayout() {
    if (!this.isPayoutsEnabled() || !(await this.isDbPayoutsEnabled())) {
      return { processed: 0, skipped: 0, failed: 0, disabled: true };
    }

    const locked = await this.acquireRunLock();
    if (!locked) {
      return { processed: 0, skipped: 0, failed: 0, locked: true };
    }

    try {
      const { periodStart, periodEnd, periodKey } =
        this.getPreviousEatMonthRange();
      const now = new Date();
      const [stdBps, subBps, minKes, maxKes] = await Promise.all([
        this.getSettingNumber('ticket_commission_bps_standard', 600),
        this.getSettingNumber('ticket_commission_bps_subscribed', 300),
        this.getSettingNumber('payout_minimum_kes', 10),
        this.getSettingNumber('payout_maximum_kes', 250_000),
      ]);

      const bookings: EligibleBooking[] = await this.prisma.booking.findMany({
        where: {
          status: BookingStatus.CONFIRMED,
          settlementStatus: SettlementStatus.UNSETTLED,
          confirmedAt: { lt: periodEnd },
          event: {
            endsAt: { lt: periodEnd },
            paymentMode: 'CENTRAL',
          },
        },
        select: {
          id: true,
          totalAmountKes: true,
          event: {
            select: { id: true, title: true, organizerId: true },
          },
        },
      });

      const byOrganizer = new Map<string, EligibleBooking[]>();
      for (const b of bookings) {
        const orgId = b.event?.organizerId;
        if (!orgId) continue;
        const list = byOrganizer.get(orgId) ?? [];
        list.push(b);
        byOrganizer.set(orgId, list);
      }

      let processed = 0;
      let skipped = 0;
      let failed = 0;

      for (const [organizerId, orgBookings] of byOrganizer.entries()) {
        const organizer: OrganizerForPayout | null =
          await this.prisma.organizerProfile.findUnique({
            where: { id: organizerId },
            select: {
              id: true,
              userId: true,
              payoutPhone: true,
              payoutMethod: {
                select: {
                  isActive: true,
                  methodType: true,
                  phoneNumber: true,
                },
              },
              paymentMethods: {
                select: {
                  isActive: true,
                  isDefault: true,
                  methodType: true,
                  phoneNumber: true,
                },
              },
              user: { select: { id: true, phone: true } },
              subscriptions: {
                where: {
                  status: 'ACTIVE',
                  currentPeriodStart: { lte: now },
                  currentPeriodEnd: { gte: now },
                },
                take: 1,
                select: { id: true },
              },
            },
          });
        if (!organizer) {
          skipped += 1;
          continue;
        }

        const grossKes = orgBookings.reduce(
          (sum, b) => sum + b.totalAmountKes,
          0,
        );
        const feeRateBps = organizer.subscriptions.length > 0 ? subBps : stdBps;
        const feeKes = Math.floor((grossKes * feeRateBps) / 10_000);
        const netKes = grossKes - feeKes;

        if (netKes < minKes) {
          skipped += 1;
          continue;
        }

        const phoneNumber = this.resolvePayoutPhone(organizer);
        const isManualRequired = netKes > maxKes;
        const originatorId = randomUUID();
        const bookingIds = orgBookings.map((b) => b.id);

        if (!phoneNumber && !isManualRequired) {
          skipped += 1;
          await this.notifications.create({
            userId: organizer.userId,
            type: 'PAYOUT_ACTION_REQUIRED',
            title: 'Payout phone required',
            message: `Add an active M-Pesa payout number to settle KES ${netKes} for ${periodKey}.`,
          });
          continue;
        }

        const payout = await this.prisma.$transaction(async (tx) => {
          const created = await tx.organizerPayout.create({
            data: {
              organizerId,
              periodStart,
              periodEnd,
              grossKes,
              feeKes,
              netKes,
              feeRateBps,
              mpesaPhone: phoneNumber,
              b2cOriginatorId: originatorId,
              status: isManualRequired
                ? PayoutStatus.MANUAL_REQUIRED
                : PayoutStatus.PENDING,
            },
          });

          await tx.payoutLedgerEntry.createMany({
            data: orgBookings.map((b) => ({
              payoutId: created.id,
              bookingId: b.id,
              amountKes: b.totalAmountKes,
            })),
          });

          const updated = await tx.booking.updateMany({
            where: {
              id: { in: bookingIds },
              settlementStatus: SettlementStatus.UNSETTLED,
            },
            data: {
              settlementStatus: SettlementStatus.SETTLED,
              payoutId: created.id,
            },
          });

          if (updated.count !== bookingIds.length) {
            throw new Error('Booking settlement reservation mismatch.');
          }

          return created;
        });

        await this.recordAuditLog({
          action: isManualRequired
            ? 'PAYOUT_MANUAL_REQUIRED'
            : 'PAYOUT_INITIATED',
          entityId: payout.id,
          changes: {
            organizerId,
            periodKey,
            grossKes,
            feeRateBps,
            netKes,
            bookingIds,
          },
        });

        if (isManualRequired) {
          processed += 1;
          await this.notifications.notifyAdmins(
            'Manual payout required',
            `Payout ${payout.id} (KES ${netKes}) exceeds limit of KES ${maxKes}.`,
            'PAYOUT_MANUAL_REQUIRED',
            { payoutId: payout.id, netKes },
          );
          continue;
        }

        const success = await this.dispatchB2c(
          payout.id,
          originatorId,
          phoneNumber!,
          netKes,
          bookingIds,
        );
        if (success) {
          processed += 1;
        } else {
          failed += 1;
        }
      }

      return { processed, skipped, failed, periodKey };
    } finally {
      await this.releaseRunLock();
    }
  }

  private async dispatchB2c(
    payoutId: string,
    originatorConversationId: string,
    phoneNumber: string,
    amountKes: number,
    bookingIds: string[],
  ): Promise<boolean> {
    try {
      const resultUrl = this.config.get<string>('MPESA_B2C_RESULT_URL');
      const timeoutUrl = this.config.get<string>('MPESA_B2C_TIMEOUT_URL');
      if (!resultUrl || !timeoutUrl) {
        await this.revertPayout(payoutId, bookingIds, 'B2C_URLS_NOT_CONFIGURED');
        return false;
      }

      const ack = await this.daraja.initiateB2C({
        originatorConversationId,
        phoneNumber,
        amountKes,
        remarks: `ShereheConnect payout ${payoutId}`,
        resultUrl,
        timeoutUrl,
      });

      if (
        ack?.ResponseCode !== '0' ||
        (ack?.OriginatorConversationID &&
          ack.OriginatorConversationID !== originatorConversationId)
      ) {
        await this.markPendingReview(payoutId, 'B2C_ACK_MISMATCH', ack);
        return true; // not counted as failed — it's pending review
      }

      await this.prisma.organizerPayout.update({
        where: { id: payoutId },
        data: {
          status: PayoutStatus.PROCESSING,
          b2cConversationId: ack.ConversationID ?? null,
        },
      });
      return true;
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'B2C_OUTCOME_UNKNOWN') {
        await this.markPendingReview(payoutId, 'B2C_OUTCOME_UNKNOWN', {
          message: (err as Error).message,
        });
        return true;
      }
      await this.revertPayout(payoutId, bookingIds, 'B2C_INITIATE_FAILED');
      return false;
    }
  }

  private async markPendingReview(
    payoutId: string,
    reason: string,
    payload: unknown,
  ) {
    await this.prisma.organizerPayout.update({
      where: { id: payoutId },
      data: { status: PayoutStatus.PENDING_REVIEW, failureReason: reason },
    });
    await this.recordAuditLog({
      action: 'PAYOUT_PENDING_REVIEW',
      entityId: payoutId,
      changes: { reason, payload: payload as Prisma.InputJsonValue },
    });
  }

  private async revertPayout(
    payoutId: string,
    bookingIds: string[],
    reason: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.update({
        where: { id: payoutId },
        data: { status: PayoutStatus.FAILED, failureReason: reason },
      });
      if (bookingIds.length > 0) {
        await tx.booking.updateMany({
          where: { id: { in: bookingIds }, payoutId },
          data: { settlementStatus: SettlementStatus.UNSETTLED, payoutId: null },
        });
      }
    });
    await this.recordAuditLog({
      action: 'PAYOUT_FAILED',
      entityId: payoutId,
      changes: { reason, bookingIds },
    });
  }

  // ─────────────── callbacks ───────────────

  private verifyCallbackSecret(secret: string) {
    const expected =
      this.config.get<string>('MPESA_CALLBACK_SECRET') ??
      process.env.MPESA_CALLBACK_SECRET ??
      '';
    if (!expected || secret !== expected) {
      throw new UnauthorizedException('Invalid callback secret.');
    }
  }

  async handleB2cCallback(payload: unknown, callbackSecret: string) {
    this.verifyCallbackSecret(callbackSecret);
    const body = (payload ?? {}) as {
      Result?: {
        ResultCode?: number;
        ConversationID?: string;
        OriginatorConversationID?: string;
        TransactionID?: string;
        ResultParameters?: {
          ResultParameter?: Array<{ Key: string; Value: string | number }>;
        };
      };
    };
    const result = body.Result;
    if (!result) return { received: true };

    const payout = await this.findPayoutByCorrelation(
      result.ConversationID,
      result.OriginatorConversationID,
    );
    if (!payout) return { received: true, matched: false };
    if (payout.status === PayoutStatus.COMPLETED) {
      return { received: true, idempotent: true };
    }

    const params = new Map(
      (result.ResultParameters?.ResultParameter ?? []).map((p) => [
        p.Key,
        p.Value,
      ]),
    );
    const receipt = String(
      params.get('TransactionReceipt') ?? result.TransactionID ?? '',
    ).trim();
    const amount = Number(params.get('TransactionAmount') ?? payout.netKes);

    if (result.ResultCode === 0) {
      if (!receipt || amount !== payout.netKes) {
        await this.markPendingReview(
          payout.id,
          'CALLBACK_AMOUNT_OR_RECEIPT_MISMATCH',
          { receipt, amount, expectedNetKes: payout.netKes },
        );
        return { received: true, status: PayoutStatus.PENDING_REVIEW };
      }

      await this.prisma.organizerPayout.update({
        where: { id: payout.id },
        data: {
          status: PayoutStatus.COMPLETED,
          b2cReceipt: receipt,
          failureReason: null,
          processedAt: new Date(),
        },
      });
      await this.recordAuditLog({
        action: 'PAYOUT_COMPLETED',
        entityId: payout.id,
        changes: { receipt, amount },
      });
      return { received: true, status: PayoutStatus.COMPLETED };
    }

    const bookingIds = await this.getPayoutBookingIds(payout.id);
    await this.revertPayout(
      payout.id,
      bookingIds,
      `B2C_RESULT_CODE_${result.ResultCode ?? 'UNKNOWN'}`,
    );
    return { received: true, status: PayoutStatus.FAILED };
  }

  async handleB2cTimeout(payload: unknown, callbackSecret: string) {
    this.verifyCallbackSecret(callbackSecret);
    const body = (payload ?? {}) as {
      ConversationID?: string;
      OriginatorConversationID?: string;
    };
    const payout = await this.findPayoutByCorrelation(
      body.ConversationID,
      body.OriginatorConversationID,
    );
    if (!payout) return { received: true, matched: false };
    if (payout.status === PayoutStatus.COMPLETED) {
      return { received: true, idempotent: true };
    }
    await this.markPendingReview(payout.id, 'B2C_TIMEOUT', payload);
    return { received: true, status: PayoutStatus.PENDING_REVIEW };
  }

  // ─────────────── admin actions ───────────────

  async retryPayout(payoutId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== PayoutStatus.FAILED) {
      throw new BadRequestException('Only FAILED payouts can be retried.');
    }

    const organizer = await this.prisma.organizerProfile.findUnique({
      where: { id: payout.organizerId },
      select: {
        id: true,
        userId: true,
        payoutPhone: true,
        payoutMethod: {
          select: { isActive: true, methodType: true, phoneNumber: true },
        },
        paymentMethods: {
          select: {
            isActive: true,
            isDefault: true,
            methodType: true,
            phoneNumber: true,
          },
        },
        user: { select: { id: true, phone: true } },
        subscriptions: { take: 0, select: { id: true } },
      },
    });
    const phone = organizer ? this.resolvePayoutPhone(organizer) : null;
    if (!phone) {
      throw new BadRequestException('Organizer has no valid payout phone.');
    }

    const bookingIds = await this.getPayoutBookingIds(payoutId);
    const nextOriginatorId = randomUUID();

    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.update({
        where: { id: payoutId },
        data: {
          status: PayoutStatus.PENDING,
          b2cOriginatorId: nextOriginatorId,
          mpesaPhone: phone,
          failureReason: null,
        },
      });
      if (bookingIds.length > 0) {
        await tx.booking.updateMany({
          where: { id: { in: bookingIds } },
          data: { settlementStatus: SettlementStatus.SETTLED, payoutId },
        });
      }
    });

    await this.recordAuditLog({
      action: 'PAYOUT_RETRY_INITIATED',
      entityId: payoutId,
      changes: { nextOriginatorId, phone },
    });

    await this.dispatchB2c(
      payoutId,
      nextOriginatorId,
      phone,
      payout.netKes,
      bookingIds,
    );
    return { id: payoutId, status: PayoutStatus.PROCESSING };
  }

  async markManualPaid(adminUserId: string, payoutId: string, reference: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== PayoutStatus.MANUAL_REQUIRED) {
      throw new BadRequestException(
        'Only MANUAL_REQUIRED payouts can be marked manually paid.',
      );
    }
    return this.completeAdminReconciliation(
      adminUserId,
      payoutId,
      reference,
      'PAYOUT_MANUAL_COMPLETED',
    );
  }

  async confirmPayoutPaid(
    adminUserId: string,
    payoutId: string,
    reference: string,
  ) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== PayoutStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        'Only PENDING_REVIEW payouts can be confirmed paid.',
      );
    }
    return this.completeAdminReconciliation(
      adminUserId,
      payoutId,
      reference,
      'PAYOUT_RECONCILED_PAID',
    );
  }

  async confirmPayoutNotPaid(
    adminUserId: string,
    payoutId: string,
    reference: string,
  ) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== PayoutStatus.PENDING_REVIEW) {
      throw new BadRequestException(
        'Only PENDING_REVIEW payouts can be marked not paid.',
      );
    }
    const bookingIds = await this.getPayoutBookingIds(payoutId);
    await this.revertPayout(payoutId, bookingIds, `ADMIN_NOT_PAID:${reference}`);
    await this.recordAuditLog({
      userId: adminUserId,
      action: 'PAYOUT_RECONCILED_NOT_PAID',
      entityId: payoutId,
      changes: { reference, bookingIds },
    });
    return { id: payoutId, status: PayoutStatus.FAILED };
  }

  private async completeAdminReconciliation(
    adminUserId: string,
    payoutId: string,
    reference: string,
    action: string,
  ) {
    await this.prisma.organizerPayout.update({
      where: { id: payoutId },
      data: {
        status: PayoutStatus.COMPLETED,
        b2cReceipt: reference,
        failureReason: null,
        processedAt: new Date(),
      },
    });
    await this.recordAuditLog({
      userId: adminUserId,
      action,
      entityId: payoutId,
      changes: { reference },
    });
    return { id: payoutId, status: PayoutStatus.COMPLETED, reference };
  }

  private async findPayoutByCorrelation(
    conversationId?: string,
    originatorId?: string,
  ) {
    const filters = [
      conversationId ? { b2cConversationId: conversationId } : null,
      originatorId ? { b2cOriginatorId: originatorId } : null,
    ].filter(
      (x): x is { b2cConversationId: string } | { b2cOriginatorId: string } =>
        Boolean(x),
    );
    if (filters.length === 0) return null;
    return this.prisma.organizerPayout.findFirst({
      where: { OR: filters },
    });
  }

  private async getPayoutBookingIds(payoutId: string): Promise<string[]> {
    const entries = await this.prisma.payoutLedgerEntry.findMany({
      where: { payoutId },
      select: { bookingId: true },
    });
    return entries.map((e) => e.bookingId);
  }

  // ─────────────── settings ───────────────

  async listSettings() {
    return this.prisma.platformSetting.findMany({
      where: { key: { in: [...SETTINGS_KEYS] } },
    });
  }

  async setSetting(key: string, value: string) {
    return this.prisma.platformSetting.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });
  }

  // ─────────────── queries ───────────────

  async listForOrganizer(organizerId: string, filter: PayoutFilterDto) {
    const skip = Math.max(0, Number(filter?.skip ?? 0) || 0);
    const take = Math.min(200, Math.max(1, Number(filter?.take ?? 20) || 20));
    const where: Prisma.OrganizerPayoutWhereInput = {
      organizerId,
      ...(filter?.status ? { status: filter.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.organizerPayout.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          ledger: {
            include: {
              booking: {
                select: {
                  id: true,
                  bookingReference: true,
                  event: { select: { id: true, title: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.organizerPayout.count({ where }),
    ]);

    return { items, total, skip, take };
  }

  async getPendingSettlementSummary(organizerId: string) {
    const now = new Date();
    const { nextPayoutAt, periodKey } = this.getPreviousEatMonthRange(now);
    const [stdBps, subBps, organizer, unsettled] = await Promise.all([
      this.getSettingNumber('ticket_commission_bps_standard', 600),
      this.getSettingNumber('ticket_commission_bps_subscribed', 300),
      this.prisma.organizerProfile.findUnique({
        where: { id: organizerId },
        select: {
          id: true,
          subscriptions: {
            where: {
              status: 'ACTIVE',
              currentPeriodStart: { lte: now },
              currentPeriodEnd: { gte: now },
            },
            take: 1,
            select: { id: true },
          },
        },
      }),
      this.prisma.booking.findMany({
        where: {
          status: BookingStatus.CONFIRMED,
          settlementStatus: SettlementStatus.UNSETTLED,
          event: {
            organizerId,
            paymentMode: 'CENTRAL',
          },
        },
        select: {
          totalAmountKes: true,
          event: { select: { id: true, title: true, endsAt: true } },
        },
      }),
    ]);

    const grossKes = unsettled.reduce((sum, b) => sum + b.totalAmountKes, 0);
    const feeRateBps =
      (organizer?.subscriptions.length ?? 0) > 0 ? subBps : stdBps;
    const estimatedFeeKes = Math.floor((grossKes * feeRateBps) / 10_000);
    const estimatedNetKes = grossKes - estimatedFeeKes;

    return {
      organizerId,
      periodKey,
      nextPayoutAt,
      bookingsCount: unsettled.length,
      grossKes,
      feeRateBps,
      estimatedFeeKes,
      estimatedNetKes,
    };
  }

  async getPayoutDetail(id: string, organizerId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id },
      include: {
        ledger: {
          include: {
            booking: {
              select: {
                id: true,
                bookingReference: true,
                totalAmountKes: true,
                event: { select: { id: true, title: true, endsAt: true } },
              },
            },
          },
        },
      },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.organizerId !== organizerId) {
      throw new ForbiddenException('You do not own this payout.');
    }
    return payout;
  }

  async updatePayoutMethod(
    organizerId: string,
    paymentMethodId: string | null,
  ) {
    if (paymentMethodId === null) {
      await this.prisma.organizerProfile.update({
        where: { id: organizerId },
        data: {
          payoutMethodId: null,
          payoutMethodCode: null,
        },
      });
      return { organizerId, payoutMethodId: null, updated: true };
    }

    const method = await this.prisma.paymentMethod.findFirst({
      where: {
        id: paymentMethodId,
        organizerId,
        isActive: true,
        methodType: {
          in: [PaymentMethodType.POCHI, PaymentMethodType.SEND_MONEY],
        },
      },
    });
    if (!method) {
      throw new BadRequestException(
        'Select an active POCHI or SEND_MONEY payment method belonging to your profile.',
      );
    }

    await this.prisma.organizerProfile.update({
      where: { id: organizerId },
      data: {
        payoutMethodId: method.id,
        payoutMethodCode: method.methodType,
        payoutPhone: method.phoneNumber,
      },
    });

    return { organizerId, payoutMethodId: method.id, updated: true };
  }

  async listAllForAdmin(filter: PayoutFilterDto) {
    const skip = Math.max(0, Number(filter?.skip ?? 0) || 0);
    const take = Math.min(200, Math.max(1, Number(filter?.take ?? 20) || 20));
    const where: Prisma.OrganizerPayoutWhereInput = {
      ...(filter?.status ? { status: filter.status } : {}),
      ...(filter?.organizerId ? { organizerId: filter.organizerId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.organizerPayout.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          organizer: {
            select: { id: true, businessName: true, payoutPhone: true },
          },
          _count: { select: { ledger: true } },
        },
      }),
      this.prisma.organizerPayout.count({ where }),
    ]);

    return { items, total, skip, take };
  }
}