import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DarajaService } from '../payments/daraja.service';

export type PayoutStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PENDING_REVIEW'
  | 'COMPLETED'
  | 'FAILED'
  | 'REVERSED'
  | 'MANUAL_REQUIRED'
  | 'REJECTED';

export interface PayoutFilterParams {
  status?: PayoutStatus;
  organizerId?: string;
  skip?: number;
  take?: number;
}

const ACTIVE_REQUEST_STATUSES: PayoutStatus[] = [
  'PENDING',
  'PROCESSING',
  'PENDING_REVIEW',
  'MANUAL_REQUIRED',
];

@Injectable()
export class PayoutsService {
  private readonly logger = new Logger(PayoutsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly daraja: DarajaService,
  ) {}

  private async resolveOrganizerForUser(userId: string) {
    const organizer = await this.prisma.organizerProfile.findUnique({
      where: { userId },
      include: {
        paymentMethods: true,
        subscriptions: {
          where: {
            status: 'ACTIVE',
            expiresAt: { gt: new Date() },
          },
          take: 1,
        },
      },
    });

    if (!organizer) {
      throw new NotFoundException('Organizer profile not found.');
    }
    return organizer;
  }

  private resolvePayoutPhone(organizer: {
    payoutPhone?: string | null;
    payoutMethodId?: string | null;
    paymentMethods?: Array<{
      id: string;
      phoneNumber?: string | null;
      methodType: string;
      isActive: boolean;
      isDefault: boolean;
    }>;
  }): string | null {
    const methods = (organizer.paymentMethods ?? []).filter(
      (m) =>
        m.isActive &&
        Boolean(m.phoneNumber) &&
        ['POCHI', 'SEND_MONEY'].includes(m.methodType),
    );
    const chosen =
      (organizer.payoutMethodId
        ? methods.find((m) => m.id === organizer.payoutMethodId)
        : undefined) ??
      methods.find((m) => m.isDefault) ??
      methods[0];

    const raw = chosen?.phoneNumber ?? organizer.payoutPhone ?? null;
    return raw ? raw.trim() : null;
  }

  private async getCommissionBps(hasActiveSubscription: boolean): Promise<number> {
    const key = hasActiveSubscription
      ? 'ticket_commission_bps_subscribed'
      : 'ticket_commission_bps_standard';
    const fallback = hasActiveSubscription ? 300 : 600;

    const setting = await this.prisma.platformSetting.findUnique({
      where: { key },
    });
    const parsed = setting ? Number(setting.value) : NaN;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  }

  private async getPayoutLimits(): Promise<{ minKes: number; maxKes: number }> {
    const rows = await this.prisma.platformSetting.findMany({
      where: { key: { in: ['payout_minimum_kes', 'payout_maximum_kes'] } },
    });
    const map = new Map(rows.map((r) => [r.key, Number(r.value)]));
    const minRaw = map.get('payout_minimum_kes');
    const maxRaw = map.get('payout_maximum_kes');
    return {
      minKes: Number.isFinite(minRaw) && (minRaw as number) > 0 ? (minRaw as number) : 10,
      maxKes:
        Number.isFinite(maxRaw) && (maxRaw as number) > 0 ? (maxRaw as number) : 250000,
    };
  }

  async getMySummary(userId: string) {
    const organizer = await this.resolveOrganizerForUser(userId);
    const feeRateBps = await this.getCommissionBps(
      organizer.subscriptions.length > 0,
    );

    const eligibleBookings = await this.prisma.booking.findMany({
      where: {
        organizerId: organizer.id,
        status: 'CONFIRMED',
        payoutId: null,
        event: {
          endsAt: { lte: new Date() },
        },
      },
      select: {
        id: true,
        totalAmountKes: true,
      },
    });

    const bookingsCount = eligibleBookings.length;
    const grossKes = eligibleBookings.reduce(
      (sum, b) => sum + Number(b.totalAmountKes || 0),
      0,
    );
    const estimatedFeeKes = Math.round((grossKes * feeRateBps) / 10000);
    const estimatedNetKes = Math.max(0, grossKes - estimatedFeeKes);

    return {
      organizerId: organizer.id,
      bookingsCount,
      grossKes,
      estimatedFeeKes,
      estimatedNetKes,
      feeRateBps,
      unsettledGrossKes: grossKes,
      unsettledCount: bookingsCount,
    };
  }

  async listMyPayouts(userId: string, filter: PayoutFilterParams) {
    const organizer = await this.resolveOrganizerForUser(userId);
    const skip = Math.max(0, filter.skip ?? 0);
    const take = Math.min(100, Math.max(1, filter.take ?? 50));

    const where = {
      organizerId: organizer.id,
      ...(filter.status ? { status: filter.status } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.organizerPayout.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          _count: {
            select: { ledger: true, bookings: true },
          },
        },
      }),
      this.prisma.organizerPayout.count({ where }),
    ]);

    return { items, total, skip, take };
  }

  async getPayoutDetail(userId: string, role: string, id: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id },
      include: {
        organizer: {
          select: { id: true, userId: true, businessName: true, payoutPhone: true },
        },
        _count: {
          select: { ledger: true, bookings: true },
        },
      },
    });

    if (!payout) {
      throw new NotFoundException('Payout not found.');
    }

    if (role !== 'ADMIN' && payout.organizer?.userId !== userId) {
      throw new ForbiddenException('You do not have access to this payout.');
    }

    return payout;
  }

  async requestPayout(userId: string, notes?: string) {
    const organizer = await this.resolveOrganizerForUser(userId);

    if (organizer.kycStatus !== 'VERIFIED') {
      throw new BadRequestException(
        'Complete organizer verification before requesting a payout.',
      );
    }

    const payoutPhone = this.resolvePayoutPhone(organizer);
    if (!payoutPhone) {
      throw new BadRequestException(
        'No default M-Pesa payout phone is configured for your account.',
      );
    }

    const existingActive = await this.prisma.organizerPayout.findFirst({
      where: {
        organizerId: organizer.id,
        status: { in: ACTIVE_REQUEST_STATUSES },
      },
      select: { id: true, status: true },
    });

    if (existingActive) {
      throw new ConflictException(
        `You already have a payout in ${existingActive.status} status.`,
      );
    }

    const feeRateBps = await this.getCommissionBps(
      organizer.subscriptions.length > 0,
    );
    const { minKes, maxKes } = await this.getPayoutLimits();

    return this.prisma.$transaction(async (tx) => {
      const bookings = await tx.booking.findMany({
        where: {
          organizerId: organizer.id,
          status: 'CONFIRMED',
          payoutId: null,
          event: {
            endsAt: { lte: new Date() },
          },
        },
        select: { id: true, totalAmountKes: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      });

      if (bookings.length === 0) {
        throw new BadRequestException(
          'No eligible settled bookings are available for a payout request.',
        );
      }

      const grossKes = bookings.reduce(
        (sum, b) => sum + Number(b.totalAmountKes || 0),
        0,
      );
      const feeKes = Math.round((grossKes * feeRateBps) / 10000);
      const netKes = Math.max(0, grossKes - feeKes);

      if (netKes < minKes) {
        throw new BadRequestException(
          `Minimum payout amount is KES ${minKes.toLocaleString()}.`,
        );
      }
      if (netKes > maxKes) {
        throw new BadRequestException(
          `Payout exceeds maximum single transfer of KES ${maxKes.toLocaleString()}.`,
        );
      }

      const now = new Date();
      const periodStart = bookings[0].createdAt;
      const periodEnd = bookings[bookings.length - 1].createdAt;

      const payout = await tx.organizerPayout.create({
        data: {
          organizerId: organizer.id,
          periodStart,
          periodEnd,
          grossKes,
          feeKes,
          netKes,
          feeRateBps,
          mpesaPhone: payoutPhone,
          status: 'PENDING',
          failureReason: notes ? `Requested: ${notes}` : null,
          createdAt: now,
        },
      });

      await tx.booking.updateMany({
        where: { id: { in: bookings.map((b) => b.id) } },
        data: { payoutId: payout.id },
      });

      return payout;
    });
  }

  async listAllPayouts(filter: PayoutFilterParams) {
    const skip = Math.max(0, filter.skip ?? 0);
    const take = Math.min(100, Math.max(1, filter.take ?? 50));

    const where = {
      ...(filter.status ? { status: filter.status } : {}),
      ...(filter.organizerId ? { organizerId: filter.organizerId } : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.organizerPayout.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          organizer: {
            select: {
              id: true,
              businessName: true,
              payoutPhone: true,
            },
          },
          _count: {
            select: { ledger: true, bookings: true },
          },
        },
      }),
      this.prisma.organizerPayout.count({ where }),
    ]);

    return { items, total, skip, take };
  }

  async approveAndSend(payoutId: string, adminUserId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
      include: {
        organizer: {
          include: { paymentMethods: true },
        },
      },
    });

    if (!payout) {
      throw new NotFoundException('Payout request not found.');
    }

    if (payout.status !== 'PENDING') {
      throw new ConflictException(
        `Only PENDING payout requests can be approved and sent (current: ${payout.status}).`,
      );
    }

    const phone =
      payout.mpesaPhone?.trim() || this.resolvePayoutPhone(payout.organizer);
    if (!phone) {
      throw new BadRequestException(
        'Organizer does not have a valid M-Pesa payout phone configured.',
      );
    }

    await this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: {
        status: 'PROCESSING',
        mpesaPhone: phone,
        failureReason: null,
      },
    });

    try {
      const b2c = await this.daraja.initiateB2C({
        payoutId: payout.id,
        phoneNumber: phone,
        amountKes: payout.netKes,
        remarks: `ShereheConnect payout ${payout.id}`,
        occasion: `Approved by ${adminUserId}`,
      });

      return this.prisma.organizerPayout.update({
        where: { id: payout.id },
        data: {
          status: 'PROCESSING',
          b2cConversationId: b2c.conversationId ?? null,
          b2cOriginatorId: b2c.originatorConversationId ?? null,
        },
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Daraja B2C initiation failed.';
      this.logger.error(`B2C initiation failed for payout ${payout.id}: ${message}`);
      await this.prisma.organizerPayout.update({
        where: { id: payout.id },
        data: {
          status: 'FAILED',
          failureReason: message,
        },
      });
      throw new BadRequestException(message);
    }
  }

  async rejectPayout(payoutId: string, reason?: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });

    if (!payout) {
      throw new NotFoundException('Payout request not found.');
    }

    if (payout.status !== 'PENDING') {
      throw new ConflictException(
        `Only PENDING payout requests can be rejected (current: ${payout.status}).`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.booking.updateMany({
        where: { payoutId: payout.id },
        data: { payoutId: null },
      });

      return tx.organizerPayout.update({
        where: { id: payout.id },
        data: {
          status: 'REJECTED',
          failureReason: reason?.trim() || 'Rejected by administrator.',
          processedAt: new Date(),
        },
      });
    });
  }

  async retryPayout(payoutId: string, adminUserId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });

    if (!payout) {
      throw new NotFoundException('Payout not found.');
    }

    if (payout.status !== 'FAILED') {
      throw new ConflictException('Only FAILED payouts can be retried.');
    }

    await this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: { status: 'PENDING', failureReason: null },
    });

    return this.approveAndSend(payout.id, adminUserId);
  }

  async markManualPaid(payoutId: string, reference?: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });

    if (!payout) {
      throw new NotFoundException('Payout not found.');
    }

    if (!['PENDING', 'FAILED', 'MANUAL_REQUIRED', 'PENDING_REVIEW'].includes(payout.status)) {
      throw new ConflictException(
        `Cannot mark payout in ${payout.status} status as manually paid.`,
      );
    }

    return this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: {
        status: 'COMPLETED',
        b2cReceipt: reference?.trim() || payout.b2cReceipt || 'MANUAL',
        processedAt: new Date(),
        failureReason: null,
      },
    });
  }

  async confirmPaid(payoutId: string, reference: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });

    if (!payout) {
      throw new NotFoundException('Payout not found.');
    }

    return this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: {
        status: 'COMPLETED',
        b2cReceipt: reference.trim(),
        processedAt: payout.processedAt ?? new Date(),
        failureReason: null,
      },
    });
  }

  async confirmNotPaid(payoutId: string, reference: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });

    if (!payout) {
      throw new NotFoundException('Payout not found.');
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.booking.updateMany({
        where: { payoutId: payout.id },
        data: { payoutId: null },
      });

      return tx.organizerPayout.update({
        where: { id: payout.id },
        data: {
          status: 'FAILED',
          failureReason: `Confirmed not paid (${reference.trim()})`,
        },
      });
    });
  }

  async handleB2CResultCallback(payload: {
    Result?: {
      ConversationID?: string;
      OriginatorConversationID?: string;
      ResultCode?: number;
      ResultDesc?: string;
      TransactionID?: string;
    };
  }) {
    const result = payload?.Result;
    const conversationId = result?.ConversationID;
    if (!conversationId) {
      return { accepted: true, matched: false };
    }

    const payout = await this.prisma.organizerPayout.findFirst({
      where: { b2cConversationId: conversationId },
    });

    if (!payout) {
      return { accepted: true, matched: false };
    }

    if (payout.status === 'COMPLETED') {
      return { accepted: true, matched: true, idempotent: true };
    }

    const isSuccess = Number(result?.ResultCode) === 0;
    await this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: isSuccess
        ? {
            status: 'COMPLETED',
            b2cReceipt: result?.TransactionID ?? payout.b2cReceipt,
            processedAt: new Date(),
            failureReason: null,
          }
        : {
            status: 'PENDING_REVIEW',
            failureReason:
              result?.ResultDesc || `B2C ResultCode ${result?.ResultCode}`,
          },
    });

    return { accepted: true, matched: true };
  }

  async handleB2CTimeoutCallback(payload: {
    ConversationID?: string;
    OriginatorConversationID?: string;
  }) {
    const conversationId = payload?.ConversationID;
    if (!conversationId) {
      return { accepted: true, matched: false };
    }

    const payout = await this.prisma.organizerPayout.findFirst({
      where: { b2cConversationId: conversationId },
    });

    if (!payout || payout.status === 'COMPLETED') {
      return { accepted: true, matched: Boolean(payout) };
    }

    await this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: {
        status: 'PENDING_REVIEW',
        failureReason: 'B2C callback timed out; requires reconciliation.',
      },
    });

    return { accepted: true, matched: true };
  }
}