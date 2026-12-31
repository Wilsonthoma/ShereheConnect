import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  PaymentMethodType,
  PayoutStatus,
  Prisma,
  SubscriptionStatus,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { assertMpesaCallbackSecret } from '../common/mpesa-callback-auth';
import { NotificationsService } from '../notifications/notifications.service';
import { DarajaService } from '../payments/daraja.service';
import { PayoutFilterDto } from './dto/payout-filter.dto';

const STANDARD_COMMISSION_KEY = 'ticket_commission_bps_standard';
const SUBSCRIBED_COMMISSION_KEY = 'ticket_commission_bps_subscribed';
const MINIMUM_PAYOUT_KEY = 'payout_minimum_kes';
const MAXIMUM_PAYOUT_KEY = 'payout_maximum_kes';
const RUN_LOCK_KEY = 'monthly_payout_run_lock';

interface PayoutPeriod {
  start: Date;
  end: Date;
}

function getPreviousEATMonth(now: Date): PayoutPeriod {
  const eatNow = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const year = eatNow.getUTCFullYear();
  const month = eatNow.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - 3 * 60 * 60 * 1000),
    end: new Date(Date.UTC(year, month, 1) - 3 * 60 * 60 * 1000),
  };
}

function getNextPayoutAt(now: Date): Date {
  const eatNow = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const year = eatNow.getUTCFullYear();
  const month = eatNow.getUTCMonth();
  const payoutThisMonth = new Date(
    Date.UTC(year, month, 1, 2) - 3 * 60 * 60 * 1000,
  );
  return now < payoutThisMonth
    ? payoutThisMonth
    : new Date(Date.UTC(year, month + 1, 1, 2) - 3 * 60 * 60 * 1000);
}

function isPhonePayoutMethod(
  methodType: PaymentMethodType,
): methodType is 'POCHI' | 'SEND_MONEY' {
  return (
    methodType === PaymentMethodType.POCHI ||
    methodType === PaymentMethodType.SEND_MONEY
  );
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

  private async getSetting(key: string): Promise<string | null> {
    return (
      (await this.prisma.platformSetting.findUnique({ where: { key } }))
        ?.value ?? null
    );
  }

  async setSetting(key: string, value: string) {
    const allowedKeys = new Set([
      STANDARD_COMMISSION_KEY,
      SUBSCRIBED_COMMISSION_KEY,
      MINIMUM_PAYOUT_KEY,
      MAXIMUM_PAYOUT_KEY,
    ]);
    if (!allowedKeys.has(key)) {
      throw new BadRequestException('This payout setting cannot be changed.');
    }
    const numericValue = Number(value);
    if (!Number.isInteger(numericValue) || numericValue < 0) {
      throw new BadRequestException(
        'Payout settings must be non-negative integers.',
      );
    }
    if (key.includes('commission') && numericValue > 10_000) {
      throw new BadRequestException('Commission cannot exceed 100%.');
    }
    if (key === MINIMUM_PAYOUT_KEY || key === MAXIMUM_PAYOUT_KEY) {
      if (numericValue > 10_000_000) {
        throw new BadRequestException('Payout amount limit is too large.');
      }
      const otherKey =
        key === MINIMUM_PAYOUT_KEY ? MAXIMUM_PAYOUT_KEY : MINIMUM_PAYOUT_KEY;
      const otherValue = Number(await this.getSetting(otherKey));
      if (
        Number.isFinite(otherValue) &&
        ((key === MINIMUM_PAYOUT_KEY && numericValue > otherValue) ||
          (key === MAXIMUM_PAYOUT_KEY && numericValue < otherValue))
      ) {
        throw new BadRequestException(
          'Minimum payout cannot exceed the maximum payout.',
        );
      }
    }
    return this.prisma.platformSetting.upsert({
      where: { key },
      create: { key, value: String(numericValue) },
      update: { value: String(numericValue) },
    });
  }

  async listSettings() {
    return this.prisma.platformSetting.findMany({
      where: {
        key: {
          in: [
            STANDARD_COMMISSION_KEY,
            SUBSCRIBED_COMMISSION_KEY,
            MINIMUM_PAYOUT_KEY,
            MAXIMUM_PAYOUT_KEY,
          ],
        },
      },
      orderBy: { key: 'asc' },
    });
  }

  private async getNumberSetting(
    key: string,
    defaultValue: number,
  ): Promise<number> {
    const stored = await this.getSetting(key);
    if (stored === null) return defaultValue;
    const parsed = Number(stored);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new Error(`Invalid numeric platform setting: ${key}`);
    }
    return parsed;
  }

  private async acquireRunLock(): Promise<string | null> {
    const now = new Date();
    const lockOwner = JSON.stringify({
      id: randomUUID(),
      lockedAt: now.toISOString(),
    });
    const current = await this.prisma.platformSetting.findUnique({
      where: { key: RUN_LOCK_KEY },
    });
    if (!current) {
      try {
        await this.prisma.platformSetting.create({
          data: { key: RUN_LOCK_KEY, value: lockOwner },
        });
        return lockOwner;
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          return null;
        }
        throw error;
      }
    }

    let lockedAt = 0;
    try {
      const parsed: unknown = JSON.parse(current.value);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'lockedAt' in parsed &&
        typeof parsed.lockedAt === 'string'
      ) {
        lockedAt = Date.parse(parsed.lockedAt);
      }
    } catch {
      lockedAt = 0;
    }
    if (Number.isFinite(lockedAt) && now.getTime() - lockedAt < 30 * 60_000) {
      return null;
    }

    const updated = await this.prisma.platformSetting.updateMany({
      where: { key: RUN_LOCK_KEY, value: current.value },
      data: { value: lockOwner },
    });
    return updated.count === 1 ? lockOwner : null;
  }

  private async releaseRunLock(lockOwner: string): Promise<void> {
    await this.prisma.platformSetting.deleteMany({
      where: { key: RUN_LOCK_KEY, value: lockOwner },
    });
  }

  @Cron('0 2 1 * *', { timeZone: 'Africa/Nairobi' })
  async runMonthlyPayout() {
    if (
      process.env.PAYOUTS_ENABLED === 'false' ||
      (await this.getSetting('payouts_enabled')) === 'false'
    ) {
      return { processed: 0, skipped: 0, failed: 0, disabled: true };
    }

    const lockOwner = await this.acquireRunLock();
    if (!lockOwner) {
      return { processed: 0, skipped: 0, failed: 0, locked: true };
    }

    try {
      const period = getPreviousEATMonth(new Date());
      const [standardRate, subscribedRate, minimumKes, maximumKes] =
        await Promise.all([
          this.getNumberSetting(STANDARD_COMMISSION_KEY, 600),
          this.getNumberSetting(SUBSCRIBED_COMMISSION_KEY, 300),
          this.getNumberSetting(MINIMUM_PAYOUT_KEY, 10),
          this.getNumberSetting(MAXIMUM_PAYOUT_KEY, 250_000),
        ]);
      if (minimumKes > maximumKes) {
        throw new Error(
          'Configured payout minimum exceeds the payout maximum.',
        );
      }

      const bookings = await this.prisma.booking.findMany({
        where: {
          status: 'CONFIRMED',
          settlementStatus: 'UNSETTLED',
          confirmedAt: { lt: period.end },
          event: { endsAt: { lt: period.end } },
        },
        include: {
          event: { select: { organizerId: true } },
        },
        orderBy: { confirmedAt: 'asc' },
      });

      const groups = new Map<string, typeof bookings>();
      for (const booking of bookings) {
        const organizerId = booking.event.organizerId;
        groups.set(organizerId, [...(groups.get(organizerId) ?? []), booking]);
      }

      let processed = 0;
      let skipped = 0;
      let failed = 0;
      for (const [organizerId, items] of groups) {
        const organizer = await this.prisma.organizerProfile.findUnique({
          where: { id: organizerId },
          include: {
            user: { select: { id: true, phone: true } },
            payoutMethod: true,
            paymentMethods: {
              where: { isActive: true, isDefault: true },
              take: 1,
            },
            subscriptions: {
              where: {
                status: SubscriptionStatus.ACTIVE,
                currentPeriodStart: { lte: new Date() },
                currentPeriodEnd: { gt: new Date() },
              },
              take: 1,
              select: { id: true },
            },
          },
        });
        if (!organizer) {
          skipped++;
          continue;
        }

        const destination = this.resolvePayoutPhone(organizer);
        const isSubscribed = organizer.subscriptions.length > 0;
        const feeRateBps = isSubscribed ? subscribedRate : standardRate;
        const grossKes = items.reduce(
          (sum, booking) => sum + booking.totalAmountKes,
          0,
        );
        const feeKes = Math.floor((grossKes * feeRateBps) / 10_000);
        const netKes = grossKes - feeKes;
        if (netKes < minimumKes) {
          skipped++;
          continue;
        }

        if (netKes > maximumKes) {
          const payout = await this.createPayoutRecord(
            organizerId,
            items,
            period,
            grossKes,
            feeKes,
            netKes,
            feeRateBps,
            destination,
            PayoutStatus.MANUAL_REQUIRED,
          );
          await this.logEvent({
            eventType: 'PAYOUT_MANUAL_REQUIRED',
            source: 'MONTHLY_PAYOUT',
            amountKes: netKes,
            metadata: {
              organizerId,
              payoutId: payout.id,
              maximumKes,
            },
          });
          await this.notifications.notifyAdmins(
            'Manual organizer payout required',
            `${organizer.businessName} has a net payout of KES ${netKes}, above the automated limit of KES ${maximumKes}.`,
            'PAYOUT_MANUAL_REQUIRED',
            { payoutId: payout.id, organizerId, netKes },
          );
          await this.notifications
            .create({
              userId: organizer.userId,
              title: 'Payout requires manual processing',
              message:
                'Your payout exceeds the automatic M-Pesa limit and is awaiting admin processing.',
              type: 'PAYOUT_MANUAL_REQUIRED',
              metadata: { payoutId: payout.id, netKes },
            })
            .catch((error: unknown) =>
              this.logger.warn(`Could not notify organizer: ${String(error)}`),
            );
          processed++;
          continue;
        }

        if (!destination) {
          skipped++;
          await this.logEvent({
            eventType: 'PAYOUT_SKIPPED_NO_PHONE',
            source: 'MONTHLY_PAYOUT',
            metadata: { organizerId },
          });
          await this.notifications
            .create({
              userId: organizer.userId,
              title: 'Choose a payout method',
              message:
                'Select an active M-Pesa phone payout method to receive your monthly ticket revenue.',
              type: 'PAYOUT_ACTION_REQUIRED',
              metadata: { organizerId },
            })
            .catch((error: unknown) =>
              this.logger.warn(`Could not notify organizer: ${String(error)}`),
            );
          continue;
        }

        let payoutId: string | null = null;
        try {
          const payout = await this.createPayoutRecord(
            organizerId,
            items,
            period,
            grossKes,
            feeKes,
            netKes,
            feeRateBps,
            destination,
            PayoutStatus.PENDING,
          );
          payoutId = payout.id;
          const result = await this.daraja.initiateB2C({
            phoneNumber: destination,
            amountKes: netKes,
            remarks: `ShereheConnect payout ${payout.id}`,
            resultUrl: this.config.get<string>('MPESA_B2C_RESULT_URL', ''),
            timeoutUrl: this.config.get<string>('MPESA_B2C_TIMEOUT_URL', ''),
          });
          await this.prisma.organizerPayout.updateMany({
            where: { id: payout.id, status: PayoutStatus.PENDING },
            data: {
              b2cConversationId: result.ConversationID,
              b2cOriginatorId: result.OriginatorConversationID,
              status: PayoutStatus.PROCESSING,
            },
          });
          processed++;
        } catch (error) {
          failed++;
          if (payoutId) await this.revertPayout(payoutId, String(error));
          this.logger.error(
            `Monthly payout failed for organizer ${organizerId}: ${String(error)}`,
          );
        }
      }
      return { processed, skipped, failed };
    } finally {
      await this.releaseRunLock(lockOwner);
    }
  }

  private resolvePayoutPhone(organizer: {
    payoutMethod: {
      methodType: PaymentMethodType;
      phoneNumber: string | null;
      isActive: boolean;
    } | null;
    paymentMethods: Array<{
      methodType: PaymentMethodType;
      phoneNumber: string | null;
    }>;
    payoutPhone: string | null;
    user: { phone: string | null };
  }): string | null {
    const candidates = [
      organizer.payoutMethod?.isActive &&
      isPhonePayoutMethod(organizer.payoutMethod.methodType)
        ? organizer.payoutMethod.phoneNumber
        : null,
      ...organizer.paymentMethods
        .filter((method) => isPhonePayoutMethod(method.methodType))
        .map((method) => method.phoneNumber),
      organizer.payoutPhone,
      organizer.user.phone,
    ];
    for (const candidate of candidates) {
      if (candidate && /^(?:\+?254|0)(?:7|1)\d{8}$/.test(candidate.trim())) {
        return this.daraja.formatMsisdn(candidate.trim());
      }
    }
    return null;
  }

  private async createPayoutRecord(
    organizerId: string,
    bookings: Array<{ id: string; totalAmountKes: number }>,
    period: PayoutPeriod,
    grossKes: number,
    feeKes: number,
    netKes: number,
    feeRateBps: number,
    phone: string | null,
    initialStatus: PayoutStatus,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const payout = await tx.organizerPayout.create({
        data: {
          organizerId,
          periodStart: period.start,
          periodEnd: period.end,
          grossKes,
          feeKes,
          netKes,
          feeRateBps,
          mpesaPhone: phone,
          status: initialStatus,
        },
      });
      await tx.payoutLedgerEntry.createMany({
        data: bookings.map((booking) => ({
          payoutId: payout.id,
          bookingId: booking.id,
          amountKes: booking.totalAmountKes,
        })),
        skipDuplicates: true,
      });
      const updated = await tx.booking.updateMany({
        where: {
          id: { in: bookings.map((booking) => booking.id) },
          settlementStatus: 'UNSETTLED',
          status: 'CONFIRMED',
        },
        data: { settlementStatus: 'SETTLED', payoutId: payout.id },
      });
      if (updated.count !== bookings.length) {
        throw new Error('Booking settlement changed while creating a payout.');
      }
      await tx.paymentEvent.create({
        data: {
          eventType:
            initialStatus === PayoutStatus.MANUAL_REQUIRED
              ? 'PAYOUT_MANUAL_REQUIRED'
              : 'PAYOUT_INITIATED',
          source: 'MONTHLY_PAYOUT',
          amountKes: netKes,
          metadata: { organizerId, payoutId: payout.id, feeRateBps },
        },
      });
      return payout;
    });
  }

  private async logEvent(data: Prisma.PaymentEventUncheckedCreateInput) {
    await this.prisma.paymentEvent.create({ data });
  }

  private assertCallbackSecret(callbackSecret?: string): void {
    assertMpesaCallbackSecret(
      this.config.get<string>('MPESA_CALLBACK_SECRET'),
      callbackSecret,
    );
  }

  private async revertPayout(payoutId: string, reason: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const payout = await tx.organizerPayout.update({
        where: { id: payoutId },
        data: { status: PayoutStatus.FAILED, failureReason: reason },
        select: { organizerId: true },
      });
      await tx.booking.updateMany({
        where: { payoutId },
        data: { settlementStatus: 'UNSETTLED', payoutId: null },
      });
      await tx.paymentEvent.create({
        data: {
          eventType: 'PAYOUT_FAILED',
          source: 'B2C_PAYOUT',
          reason,
          metadata: { organizerId: payout.organizerId, payoutId },
        },
      });
    });
  }

  async handleB2cCallback(payload: unknown, callbackSecret?: string) {
    this.assertCallbackSecret(callbackSecret);
    const parsed = this.daraja.parseB2CResult(payload);
    if (!parsed.conversationId) {
      throw new BadRequestException(
        'B2C result is missing its conversation ID.',
      );
    }
    const payout = await this.prisma.organizerPayout.findFirst({
      where: { b2cConversationId: parsed.conversationId },
      include: { organizer: { select: { userId: true } } },
    });
    if (!payout)
      return { ResultCode: 0, ResultDesc: 'Accepted (untracked payout)' };
    if (
      payout.status === PayoutStatus.COMPLETED ||
      payout.status === PayoutStatus.FAILED
    ) {
      return { ResultCode: 0, ResultDesc: 'Already processed' };
    }

    if (parsed.success) {
      const updated = await this.prisma.organizerPayout.updateMany({
        where: {
          id: payout.id,
          status: {
            in: [PayoutStatus.PENDING, PayoutStatus.PROCESSING],
          },
        },
        data: {
          status: PayoutStatus.COMPLETED,
          b2cReceipt: parsed.transactionReceipt || parsed.transactionId || null,
          processedAt: parsed.completedAt
            ? this.parseMpesaResultDate(parsed.completedAt)
            : new Date(),
        },
      });
      if (updated.count) {
        await this.logEvent({
          eventType: 'PAYOUT_COMPLETED',
          source: 'B2C_PAYOUT',
          receiptCode:
            parsed.transactionReceipt || parsed.transactionId || null,
          amountKes: payout.netKes,
          metadata: {
            organizerId: payout.organizerId,
            payoutId: payout.id,
            receiverPublicName: parsed.receiverPublicName,
            raw: parsed.raw as Prisma.InputJsonValue,
          },
        });
        await this.notifications
          .create({
            userId: payout.organizer.userId,
            type: 'PAYOUT_COMPLETED',
            title: 'Payout completed',
            message: `Your payout of KES ${payout.netKes} has been sent to M-Pesa.`,
            metadata: {
              payoutId: payout.id,
              receipt: parsed.transactionReceipt || parsed.transactionId,
            },
          })
          .catch((error: unknown) =>
            this.logger.warn(
              `Could not notify payout recipient: ${String(error)}`,
            ),
          );
      }
    } else {
      await this.revertPayout(
        payout.id,
        parsed.resultDesc || 'B2C payout failed',
      );
      await this.notifications
        .create({
          userId: payout.organizer.userId,
          type: 'PAYOUT_FAILED',
          title: 'Payout failed',
          message: parsed.resultDesc || 'M-Pesa could not complete the payout.',
          metadata: { payoutId: payout.id },
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not notify payout recipient: ${String(error)}`,
          ),
        );
    }
    return { ResultCode: 0, ResultDesc: 'Accepted' };
  }

  async handleB2cTimeout(payload: unknown, callbackSecret?: string) {
    this.assertCallbackSecret(callbackSecret);
    const parsed = this.daraja.parseB2CResult(payload);
    if (!parsed.conversationId) {
      throw new BadRequestException(
        'B2C timeout is missing its conversation ID.',
      );
    }
    const payout = await this.prisma.organizerPayout.findFirst({
      where: { b2cConversationId: parsed.conversationId },
      include: { organizer: { select: { userId: true } } },
    });
    if (
      payout &&
      payout.status !== PayoutStatus.COMPLETED &&
      payout.status !== PayoutStatus.FAILED
    ) {
      await this.revertPayout(payout.id, 'B2C timeout');
      await this.logEvent({
        eventType: 'PAYOUT_TIMEOUT',
        source: 'B2C_PAYOUT',
        metadata: { organizerId: payout.organizerId, payoutId: payout.id },
      });
      await this.notifications
        .create({
          userId: payout.organizer.userId,
          type: 'PAYOUT_FAILED',
          title: 'Payout timed out',
          message: 'Your payout could not be confirmed. It will be reviewed.',
          metadata: { payoutId: payout.id },
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not notify payout recipient: ${String(error)}`,
          ),
        );
    }
    return { ResultCode: 0, ResultDesc: 'Accepted' };
  }

  private parseMpesaResultDate(value: string): Date {
    const digits = value.replace(/\D/g, '');
    const match = digits.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
    if (!match) return new Date();
    const [, year, month, day, hour, minute, second] = match;
    return new Date(
      Date.UTC(+year, +month - 1, +day, +hour - 3, +minute, +second),
    );
  }

  async listForOrganizer(organizerId: string, filter: PayoutFilterDto = {}) {
    return this.prisma.organizerPayout.findMany({
      where: {
        organizerId,
        ...(filter.status ? { status: filter.status } : {}),
      },
      include: { _count: { select: { bookings: true, ledger: true } } },
      orderBy: { createdAt: 'desc' },
      skip: filter.skip ?? 0,
      take: filter.take ?? 50,
    });
  }

  async getPayoutDetail(payoutId: string, organizerId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
      include: { bookings: true, ledger: true },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.organizerId !== organizerId) {
      throw new ForbiddenException('You do not have access to this payout.');
    }
    return payout;
  }

  async getPendingSettlementSummary(organizerId: string) {
    const [bookings, organizer, standardRate, subscribedRate] =
      await Promise.all([
        this.prisma.booking.findMany({
          where: {
            settlementStatus: 'UNSETTLED',
            status: 'CONFIRMED',
            event: { organizerId, endsAt: { lt: new Date() } },
          },
          select: { totalAmountKes: true },
        }),
        this.prisma.organizerProfile.findUnique({
          where: { id: organizerId },
          select: {
            subscriptions: {
              where: {
                status: SubscriptionStatus.ACTIVE,
                currentPeriodStart: { lte: new Date() },
                currentPeriodEnd: { gt: new Date() },
              },
              take: 1,
              select: { id: true },
            },
          },
        }),
        this.getNumberSetting(STANDARD_COMMISSION_KEY, 600),
        this.getNumberSetting(SUBSCRIBED_COMMISSION_KEY, 300),
      ]);
    const gross = bookings.reduce(
      (sum, booking) => sum + booking.totalAmountKes,
      0,
    );
    const feeRateBps = organizer?.subscriptions.length
      ? subscribedRate
      : standardRate;
    const estimatedFeeKes = Math.floor((gross * feeRateBps) / 10_000);
    return {
      unsettledCount: bookings.length,
      unsettledGrossKes: gross,
      feeRateBps,
      estimatedFeeKes,
      estimatedNetKes: gross - estimatedFeeKes,
      nextPayoutAt: getNextPayoutAt(new Date()).toISOString(),
    };
  }

  async listAllForAdmin(filter: PayoutFilterDto = {}) {
    return this.prisma.organizerPayout.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.organizerId ? { organizerId: filter.organizerId } : {}),
      },
      include: {
        organizer: {
          select: { id: true, businessName: true, payoutPhone: true },
        },
        _count: { select: { bookings: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: filter.skip ?? 0,
      take: filter.take ?? 50,
    });
  }

  async updatePayoutMethod(
    organizerId: string,
    paymentMethodId: string | null,
  ) {
    if (paymentMethodId) {
      const method = await this.prisma.paymentMethod.findFirst({
        where: {
          id: paymentMethodId,
          organizerId,
          isActive: true,
          methodType: {
            in: [PaymentMethodType.POCHI, PaymentMethodType.SEND_MONEY],
          },
          phoneNumber: { not: null },
        },
        select: { id: true, phoneNumber: true },
      });
      if (
        !method?.phoneNumber ||
        !/^(?:\+?254|0)(?:7|1)\d{8}$/.test(method.phoneNumber.trim())
      ) {
        throw new BadRequestException(
          'Choose an active M-Pesa phone payout method with a phone number.',
        );
      }
    }
    return this.prisma.organizerProfile.update({
      where: { id: organizerId },
      data: { payoutMethodId: paymentMethodId },
      select: { payoutMethodId: true },
    });
  }

  async retryPayout(payoutId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== PayoutStatus.FAILED) {
      throw new ForbiddenException('Only failed payouts can be retried.');
    }
    if (!payout.mpesaPhone) {
      throw new BadRequestException('This payout has no M-Pesa destination.');
    }

    const started = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.organizerPayout.updateMany({
        where: { id: payout.id, status: PayoutStatus.FAILED },
        data: { status: PayoutStatus.PENDING, failureReason: null },
      });
      if (!updated.count) {
        throw new ForbiddenException('This payout is already being processed.');
      }
      await tx.booking.updateMany({
        where: { payoutId: payout.id },
        data: { settlementStatus: 'SETTLED', payoutId: payout.id },
      });
      return true;
    });

    if (started) {
      try {
        const result = await this.daraja.initiateB2C({
          phoneNumber: payout.mpesaPhone,
          amountKes: payout.netKes,
          remarks: `ShereheConnect payout ${payout.id}`,
          resultUrl: this.config.get<string>('MPESA_B2C_RESULT_URL', ''),
          timeoutUrl: this.config.get<string>('MPESA_B2C_TIMEOUT_URL', ''),
        });
        await this.prisma.organizerPayout.updateMany({
          where: { id: payout.id, status: PayoutStatus.PENDING },
          data: {
            status: PayoutStatus.PROCESSING,
            b2cConversationId: result.ConversationID,
            b2cOriginatorId: result.OriginatorConversationID,
          },
        });
      } catch (error) {
        await this.revertPayout(payout.id, String(error));
        throw error;
      }
    }

    return this.prisma.organizerPayout.findUniqueOrThrow({
      where: { id: payout.id },
    });
  }

  async markManualPaid(
    adminUserId: string,
    payoutId: string,
    reference?: string,
  ) {
    const payout = await this.prisma.organizerPayout.findUnique({
      where: { id: payoutId },
    });
    if (!payout) throw new NotFoundException('Payout not found.');
    if (payout.status !== PayoutStatus.MANUAL_REQUIRED) {
      throw new ForbiddenException(
        'Only payouts requiring manual processing can be marked paid.',
      );
    }
    const completed = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.organizerPayout.updateMany({
        where: { id: payoutId, status: PayoutStatus.MANUAL_REQUIRED },
        data: {
          status: PayoutStatus.COMPLETED,
          b2cReceipt: reference?.trim() || null,
          processedAt: new Date(),
        },
      });
      if (!updated.count) {
        throw new ForbiddenException('This payout was already processed.');
      }
      await tx.paymentEvent.create({
        data: {
          eventType: 'PAYOUT_MANUALLY_COMPLETED',
          actorId: adminUserId,
          actorRole: 'ADMIN',
          source: 'ADMIN',
          receiptCode: reference?.trim() || null,
          amountKes: payout.netKes,
          metadata: { payoutId, organizerId: payout.organizerId },
        },
      });
      await tx.auditLog.create({
        data: {
          userId: adminUserId,
          action: 'PAYOUT_MANUALLY_COMPLETED',
          entityType: 'OrganizerPayout',
          entityId: payoutId,
          changes: { reference: reference?.trim() || null, netKes: payout.netKes },
        },
      });
      return tx.organizerPayout.findUniqueOrThrow({ where: { id: payoutId } });
    });
    const organizer = await this.prisma.organizerProfile.findUnique({
      where: { id: payout.organizerId },
      select: { userId: true },
    });
    if (organizer) {
      await this.notifications
        .create({
          userId: organizer.userId,
          title: 'Payout completed',
          message: `Your manual payout of KES ${payout.netKes} has been recorded.`,
          type: 'PAYOUT_COMPLETED',
          metadata: { payoutId, reference: reference?.trim() || null },
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not notify payout recipient: ${String(error)}`,
          ),
        );
    }
    return completed;
  }
}
