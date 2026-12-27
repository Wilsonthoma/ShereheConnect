import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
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

interface EligibleBooking {
  id: string;
  totalAmountKes: number;
  confirmedAt?: Date;
  event: {
    id?: string;
    organizerId: string;
    endsAt?: Date;
    paymentMode?: string;
  };
}

@Injectable()
export class PayoutService {
  private readonly logger = new Logger(PayoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly daraja: DarajaService,
    private readonly config: ConfigService,
  ) {}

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
    const startUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0) - eatOffsetMs);
    const endUtc = new Date(Date.UTC(year, month, 1, 0, 0, 0) - eatOffsetMs);
    const periodKey = `${new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 7)}`;
    return { start: startUtc, end: endUtc, periodKey };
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

  private resolvePayoutPhone(organizer: {
    payoutPhone?: string | null;
    payoutMethod?: { isActive?: boolean; methodType?: string; phoneNumber?: string | null } | null;
    paymentMethods?: Array<{ isActive?: boolean; isDefault?: boolean; methodType?: string; phoneNumber?: string | null }>;
    user?: { phone?: string | null } | null;
  }): string | null {
    const allowed = new Set(['POCHI', 'SEND_MONEY']);
    const candidates = [
      organizer.payoutMethod?.isActive && allowed.has(organizer.payoutMethod.methodType ?? '')
        ? organizer.payoutMethod.phoneNumber
        : null,
      organizer.paymentMethods?.find(
        (m) => m.isActive && m.isDefault && allowed.has(m.methodType ?? ''),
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

  @Cron('0 2 1 * *', { timeZone: 'Africa/Nairobi' }) //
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
      const period = this.getPreviousEatMonthRange();
      const [stdBps, subBps, minKes, maxKes] = await Promise.all([
        this.getSettingNumber('ticket_commission_bps_standard', 600),
        this.getSettingNumber('ticket_commission_bps_subscribed', 300),
        this.getSettingNumber('payout_minimum_kes', 10),
        this.getSettingNumber('payout_maximum_kes', 250_000),
      ]);

      const bookings = (await this.prisma.booking.findMany({
        where: {
          status: 'CONFIRMED',
          settlementStatus: 'UNSETTLED',
          confirmedAt: { lt: period.end },
          event: {
            endsAt: { lt: period.end },
            paymentMode: 'CENTRAL',
          },
        },
      })) as EligibleBooking[];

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
        const organizer = await this.prisma.organizerProfile.findUnique({
          where: { id: organizerId },
        });
        if (!organizer) {
          skipped += 1;
          continue;
        }

        const grossKes = orgBookings.reduce((sum, b) => sum + b.totalAmountKes, 0);
        const hasActiveSub =
          Array.isArray((organizer as { subscriptions?: unknown[] }).subscriptions) &&
          (organizer as { subscriptions: unknown[] }).subscriptions.length > 0;
        const feeRateBps = hasActiveSub ? subBps : stdBps;
        const feeKes = Math.floor((grossKes * feeRateBps) / 10_000);
        const netKes = grossKes - feeKes;

        if (netKes < minKes) {
          skipped += 1;
          continue;
        }

        const phoneNumber = this.resolvePayoutPhone(organizer as never);
        const isManualRequired = netKes > maxKes;
        const originatorId = randomUUID();
        const bookingIds = orgBookings.map((b) => b.id);

        if (!phoneNumber && !isManualRequired) {
          skipped += 1;
          await this.notifications.create({
            userId: (organizer as { userId?: string }).userId ?? organizerId,
            type: 'PAYOUT_ACTION_REQUIRED',
            title: 'Payout phone required',
            body: `Add an active M-Pesa payout number to settle KES ${netKes} for ${period.periodKey}.`,
          });
          continue;
        }

        const payout = (await this.prisma.$transaction(async (tx) => {
          const created = (await tx.organizerPayout.create({
            data: {
              organizerId,
              periodKey: period.periodKey,
              grossKes,
              feeRateBps,
              feeKes,
              netKes,
              currency: 'KES',
              status: isManualRequired ? 'MANUAL_REQUIRED' : 'PENDING',
              b2cOriginatorId: originatorId,
            },
          })) as { id: string };

          await tx.payoutLedgerEntry.createMany({
            data: orgBookings.map((b) => ({
              payoutId: created.id,
              bookingId: b.id,
              eventId: b.event?.id ?? null,
              amountKes: b.totalAmountKes,
            })),
          });

          const updated = await tx.booking.updateMany({
            where: {
              id: { in: bookingIds },
              settlementStatus: 'UNSETTLED',
            },
            data: {
              settlementStatus: 'SETTLED',
              payoutId: created.id,
            },
          });

          if (updated.count !== bookingIds.length) {
            throw new Error('Booking settlement reservation mismatch.');
          }

          await tx.paymentEvent.create({
            data: {
              payoutId: created.id,
              type: isManualRequired ? 'PAYOUT_MANUAL_REQUIRED' : 'PAYOUT_INITIATED',
              payload: { organizerId, grossKes, feeRateBps, netKes, bookingIds },
            },
          });

          return created;
        })) as { id: string };

        if (isManualRequired) {
          processed += 1;
          await this.notifications.notifyAdmins({
            type: 'PAYOUT_MANUAL_REQUIRED',
            title: 'Manual payout required',
            body: `Payout ${payout.id} (KES ${netKes}) exceeds limit of KES ${maxKes}.`,
          });
          continue;
        }

        await this.dispatchB2c(payout.id, originatorId, phoneNumber!, netKes, bookingIds);
        processed += 1;
      }

      return { processed, skipped, failed, periodKey: period.periodKey };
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
  ) {
    try {
      const ack = await this.daraja.initiateB2C({
        originatorConversationId,
        phoneNumber,
        amountKes,
        remarks: `ShereheConnect payout ${payoutId}`,
      });

      if (
        ack?.ResponseCode !== '0' ||
        (ack?.OriginatorConversationID &&
          ack.OriginatorConversationID !== originatorConversationId)
      ) {
        await this.markPendingReview(payoutId, 'B2C_ACK_MISMATCH', ack);
        return;
      }

      await this.prisma.organizerPayout.updateMany({
        where: { id: payoutId },
        data: {
          status: 'PROCESSING',
          b2cConversationId: ack.ConversationID ?? null,
        },
      });
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'B2C_OUTCOME_UNKNOWN') {
        await this.markPendingReview(payoutId, 'B2C_OUTCOME_UNKNOWN', {
          message: (err as Error).message,
        });
        return;
      }
      await this.revertPayout(payoutId, bookingIds, 'B2C_INITIATE_FAILED');
    }
  }

  private async markPendingReview(
    payoutId: string,
    reason: string,
    payload: unknown,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.updateMany({
        where: { id: payoutId },
        data: { status: 'PENDING_REVIEW', failureReason: reason },
      });
      await tx.paymentEvent.create({
        data: { payoutId, type: 'PAYOUT_PENDING_REVIEW', payload: payload as object },
      });
    });
  }

  private async revertPayout(
    payoutId: string,
    bookingIds: string[],
    reason: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.updateMany({
        where: { id: payoutId },
        data: { status: 'FAILED', failureReason: reason },
      });
      if (bookingIds.length > 0) {
        await tx.booking.updateMany({
          where: { id: { in: bookingIds }, payoutId },
          data: { settlementStatus: 'UNSETTLED', payoutId: null },
        });
      }
      await tx.paymentEvent.create({
        data: { payoutId, type: 'PAYOUT_FAILED', payload: { reason, bookingIds } },
      });
    });
  }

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
    if (payout.status === 'COMPLETED') return { received: true, idempotent: true };

    const params = new Map(
      (result.ResultParameters?.ResultParameter ?? []).map((p) => [p.Key, p.Value]),
    );
    const receipt =
      String(params.get('TransactionReceipt') ?? result.TransactionID ?? '').trim();
    const amount = Number(params.get('TransactionAmount') ?? payout.netKes);

    if (result.ResultCode === 0) {
      if (!receipt || amount !== payout.netKes) {
        await this.markPendingReview(payout.id, 'CALLBACK_AMOUNT_OR_RECEIPT_MISMATCH', {
          receipt,
          amount,
          expectedNetKes: payout.netKes,
        });
        return { received: true, status: 'PENDING_REVIEW' };
      }
      await this.prisma.$transaction(async (tx) => {
        await tx.organizerPayout.updateMany({
          where: { id: payout.id },
          data: {
            status: 'COMPLETED',
            b2cReceipt: receipt,
            processedAt: new Date(),
          },
        });
        await tx.paymentEvent.create({
          data: {
            payoutId: payout.id,
            type: 'PAYOUT_COMPLETED',
            payload: { receipt, amount },
          },
        });
      });
      return { received: true, status: 'COMPLETED' };
    }

    const ledgerBookings = await this.getPayoutBookingIds(payout.id);
    await this.revertPayout(
      payout.id,
      ledgerBookings,
      `B2C_RESULT_CODE_${result.ResultCode ?? 'UNKNOWN'}`,
    );
    return { received: true, status: 'FAILED' };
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
    if (payout.status === 'COMPLETED') return { received: true, idempotent: true };

    await this.markPendingReview(payout.id, 'B2C_TIMEOUT', payload);
    return { received: true, status: 'PENDING_REVIEW' };
  }

  async retryPayout(payoutId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== 'FAILED') {
      throw new BadRequestException('Only FAILED payouts can be retried.');
    }

    const organizer = await this.prisma.organizerProfile.findUnique({
      where: { id: payout.organizerId },
    });
    const phone = organizer ? this.resolvePayoutPhone(organizer as never) : null;
    if (!phone) throw new BadRequestException('Organizer has no valid payout phone.');

    const bookingIds = await this.getPayoutBookingIds(payoutId);
    const nextOriginatorId = randomUUID();

    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.updateMany({
        where: { id: payoutId },
        data: {
          status: 'PENDING',
          b2cOriginatorId: nextOriginatorId,
          failureReason: null,
        },
      });
      if (bookingIds.length > 0) {
        await tx.booking.updateMany({
          where: { id: { in: bookingIds } },
          data: { settlementStatus: 'SETTLED', payoutId },
        });
      }
      await tx.paymentEvent.create({
        data: { payoutId, type: 'PAYOUT_RETRY_INITIATED', payload: { nextOriginatorId } },
      });
    });

    await this.dispatchB2c(payoutId, nextOriginatorId, phone, payout.netKes, bookingIds);
    return { id: payoutId, status: 'PROCESSING' };
  }

  async markManualPaid(adminUserId: string, payoutId: string, reference: string) {
    const payout = await this.prisma.organizerPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== 'MANUAL_REQUIRED') {
      throw new BadRequestException('Only MANUAL_REQUIRED payouts can be marked manually paid.');
    }
    return this.completeAdminReconciliation(
      adminUserId,
      payoutId,
      reference,
      'PAYOUT_MANUAL_COMPLETED',
    );
  }

  async confirmPayoutPaid(adminUserId: string, payoutId: string, reference: string) {
    const payout = await this.prisma.organizerPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== 'PENDING_REVIEW') {
      throw new BadRequestException('Only PENDING_REVIEW payouts can be confirmed paid.');
    }
    return this.completeAdminReconciliation(
      adminUserId,
      payoutId,
      reference,
      'PAYOUT_RECONCILED_PAID',
    );
  }

  async confirmPayoutNotPaid(adminUserId: string, payoutId: string, reference: string) {
    const payout = await this.prisma.organizerPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== 'PENDING_REVIEW') {
      throw new BadRequestException('Only PENDING_REVIEW payouts can be marked not paid.');
    }
    const bookingIds = await this.getPayoutBookingIds(payoutId);
    await this.revertPayout(payoutId, bookingIds, `ADMIN_NOT_PAID:${reference}`);
    return { id: payoutId, status: 'FAILED' };
  }

  private async completeAdminReconciliation(
    adminUserId: string,
    payoutId: string,
    reference: string,
    eventType: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.updateMany({
        where: { id: payoutId },
        data: {
          status: 'COMPLETED',
          b2cReceipt: reference,
          processedAt: new Date(),
        },
      });
      await tx.paymentEvent.create({
        data: { payoutId, type: eventType, payload: { adminUserId, reference } },
      });
    });
    return { id: payoutId, status: 'COMPLETED', reference };
  }

  private async findPayoutByCorrelation(
    conversationId?: string,
    originatorId?: string,
  ): Promise<{ id: string; status: string; netKes: number } | null> {
    const delegate = this.prisma.organizerPayout as unknown as {
      findFirst?: (args: unknown) => Promise<{ id: string; status: string; netKes: number } | null>;
    };
    if (!delegate.findFirst) return null;
    return delegate.findFirst({
      where: {
        OR: [
          conversationId ? { b2cConversationId: conversationId } : undefined,
          originatorId ? { b2cOriginatorId: originatorId } : undefined,
        ].filter(Boolean),
      },
    });
  }

  private async getPayoutBookingIds(payoutId: string): Promise<string[]> {
    const delegate = this.prisma.payoutLedgerEntry as unknown as {
      findMany?: (args: unknown) => Promise<Array<{ bookingId: string }>>;
    };
    if (!delegate.findMany) return [];
    const entries = await delegate.findMany({ where: { payoutId } });
    return entries.map((e) => e.bookingId);
  }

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

  async listForOrganizer(organizerId: string, filter: PayoutFilterDto) {
    return { organizerId, filter, items: [] };
  }

  async getPendingSettlementSummary(organizerId: string) {
    return { organizerId, grossKes: 0, estimatedFeeKes: 0, estimatedNetKes: 0 };
  }

  async getPayoutDetail(id: string, organizerId: string) {
    if (!id || !organizerId) throw new ForbiddenException();
    return { id, organizerId };
  }

  async updatePayoutMethod(organizerId: string, paymentMethodId: string) {
    return { organizerId, paymentMethodId, updated: true };
  }

  async listAllForAdmin(filter: PayoutFilterDto) {
    return { filter, items: [] };
  }
}