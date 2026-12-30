import { Injectable, Logger, NotFoundException, ForbiddenException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PayoutStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { DarajaService } from '../payments/daraja.service';
import { PayoutFilterDto } from './dto/payout-filter.dto';

@Injectable()
export class PayoutService {
  private readonly logger = new Logger(PayoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly daraja: DarajaService,
  ) {}

  private async getSetting(key: string): Promise<string | null> {
    return (await this.prisma.platformSetting.findUnique({ where: { key } }))?.value ?? null;
  }

  async setSetting(key: string, value: string) {
    return this.prisma.platformSetting.upsert({
      where: { key },
      create: { key, value },
      update: { value },
    });
  }

  async listSettings() {
    return this.prisma.platformSetting.findMany({ orderBy: { key: 'asc' } });
  }

  private async logEvent(data: Prisma.PaymentEventUncheckedCreateInput) {
    await this.prisma.paymentEvent.create({ data }).catch(() => undefined);
  }

  @Cron(CronExpression.EVERY_DAY_AT_2AM, { timeZone: 'Africa/Nairobi' })
  async runDailyPayout() {
    if (process.env.PAYOUTS_ENABLED === 'false') return { processed: 0, skipped: 0, failed: 0 };
    const commissionBps = Number(await this.getSetting('ticket_commission_bps')) || Number(process.env.TICKET_COMMISSION_BPS) || 500;
    const delayDays = Number(await this.getSetting('payout_settlement_delay_days')) || Number(process.env.PAYOUT_SETTLEMENT_DELAY_DAYS) || 7;
    const cutoff = new Date(Date.now() - delayDays * 24 * 60 * 60 * 1000);
    const bookings = await this.prisma.booking.findMany({
      where: {
        status: 'CONFIRMED',
        settlementStatus: 'UNSETTLED',
        confirmedAt: { lte: cutoff },
        event: { endsAt: { lte: cutoff } },
      },
      include: { event: { select: { organizerId: true } } },
      orderBy: { confirmedAt: 'asc' },
    });

    const groups = new Map<string, typeof bookings>();
    for (const booking of bookings) {
      const organizerId = booking.event.organizerId;
      groups.set(organizerId, [...(groups.get(organizerId) ?? []), booking]);
    }

    let processed = 0, skipped = 0, failed = 0;
    for (const [organizerId, items] of groups) {
      const organizer = await this.prisma.organizerProfile.findUnique({ where: { id: organizerId } });
      if (!organizer?.payoutPhone) {
        skipped++;
        await this.logEvent({ eventType: 'PAYOUT_SKIPPED_NO_PHONE', source: 'B2C_PAYOUT', metadata: { organizerId } });
        await this.notifications.create({ userId: organizer?.userId ?? '', type: 'PAYOUT_ACTION_REQUIRED', title: 'Add your M-Pesa payout number', message: 'Add a payout number to receive your confirmed-ticket revenue.' }).catch(() => undefined);
        continue;
      }
      const grossKes = items.reduce((sum, booking) => sum + booking.totalAmountKes, 0);
      const feeKes = Math.floor(grossKes * commissionBps / 10000);
      const netKes = grossKes - feeKes;
      if (netKes < 10) { skipped++; continue; }

      let payout: any;
      try {
        payout = await this.prisma.$transaction(async (tx) => {
          const created = await tx.organizerPayout.create({
            data: {
              organizerId,
              periodStart: items.reduce((min, b) => b.confirmedAt && b.confirmedAt < min ? b.confirmedAt : min, items[0].confirmedAt ?? cutoff),
              periodEnd: new Date(),
              grossKes,
              feeKes,
              netKes,
              feeRateBps: commissionBps,
              mpesaPhone: organizer.payoutPhone!,
              status: PayoutStatus.PENDING,
            },
          });
          await tx.payoutLedgerEntry.createMany({
            data: items.map((booking) => ({ payoutId: created.id, bookingId: booking.id, amountKes: booking.totalAmountKes })),
            skipDuplicates: true,
          });
          await tx.booking.updateMany({
            where: { id: { in: items.map((b) => b.id) } },
            data: { settlementStatus: 'SETTLED', payoutId: created.id },
          });
          await tx.paymentEvent.create({
            data: { eventType: 'PAYOUT_INITIATED', source: 'B2C_PAYOUT', metadata: { organizerId, payoutId: created.id, netKes } },
          });
          return created;
        });

        const result = await this.daraja.initiateB2C({
          phoneNumber: organizer.payoutPhone,
          amountKes: netKes,
          remarks: `ShereheConnect payout ${payout.id}`,
          occasion: organizerId,
          resultUrl: process.env.MPESA_B2C_RESULT_URL ?? '',
          timeoutUrl: process.env.MPESA_B2C_TIMEOUT_URL ?? '',
        });
        await this.prisma.organizerPayout.update({
          where: { id: payout.id },
          data: {
            b2cConversationId: result.ConversationID,
            b2cOriginatorId: result.OriginatorConversationID,
            status: PayoutStatus.PROCESSING,
          },
        });
        processed++;
      } catch (error) {
        failed++;
        if (payout?.id) await this.revertPayout(payout.id, String(error));
      }
    }
    return { processed, skipped, failed };
  }

  async runPayoutForOrganizer(organizerId: string) {
    await this.runDailyPayout();
    const payout = await this.prisma.organizerPayout.findFirst({ where: { organizerId }, orderBy: { createdAt: 'desc' } });
    if (!payout) throw new NotFoundException('No eligible payout was created for this organizer');
    return payout;
  }

  private async revertPayout(payoutId: string, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      await tx.organizerPayout.update({ where: { id: payoutId }, data: { status: PayoutStatus.FAILED, failureReason: reason } });
      await tx.booking.updateMany({ where: { payoutId }, data: { settlementStatus: 'UNSETTLED', payoutId: null } });
      await tx.paymentEvent.create({ data: { eventType: 'PAYOUT_FAILED', source: 'B2C_PAYOUT', reason, metadata: { payoutId } } });
    });
  }

  async handleB2cCallback(payload: unknown, callbackSecret?: string) {
    const parsed = this.daraja.parseB2CResult(payload);
    const payout = await this.prisma.organizerPayout.findFirst({ where: { b2cConversationId: parsed.conversationId } });
    if (!payout) return { ResultCode: 0, ResultDesc: 'OK' };
    if (payout.status === PayoutStatus.COMPLETED || payout.status === PayoutStatus.FAILED) return { ResultCode: 0, ResultDesc: 'OK' };

    if (parsed.success) {
      await this.prisma.$transaction(async (tx) => {
        await tx.organizerPayout.update({ where: { id: payout.id }, data: { status: PayoutStatus.COMPLETED, b2cReceipt: parsed.transactionReceipt, processedAt: new Date() } });
        await tx.paymentEvent.create({ data: { eventType: 'PAYOUT_COMPLETED', source: 'B2C_PAYOUT', receiptCode: parsed.transactionReceipt, amountKes: payout.netKes, metadata: { organizerId: payout.organizerId, payoutId: payout.id } } });
      });
      await this.notifications.create({ userId: payout.organizerId, type: 'PAYOUT_COMPLETED', title: 'Payout on the way', message: `Your payout of KES ${payout.netKes} is on its way to M-Pesa. Receipt: ${parsed.transactionReceipt}` }).catch(() => undefined);
    } else {
      await this.revertPayout(payout.id, parsed.resultDesc);
      await this.notifications.create({ userId: payout.organizerId, type: 'PAYOUT_FAILED', title: 'Payout failed', message: parsed.resultDesc }).catch(() => undefined);
    }
    return { ResultCode: 0, ResultDesc: 'OK' };
  }

  async handleB2cTimeout(payload: unknown, callbackSecret?: string) {
    const parsed = this.daraja.parseB2CResult(payload);
    const payout = await this.prisma.organizerPayout.findFirst({ where: { b2cConversationId: parsed.conversationId } });
    if (payout && payout.status !== PayoutStatus.COMPLETED && payout.status !== PayoutStatus.FAILED) {
      await this.revertPayout(payout.id, 'B2C timeout');
      await this.logEvent({ eventType: 'PAYOUT_TIMEOUT', source: 'B2C_PAYOUT', metadata: { organizerId: payout.organizerId, payoutId: payout.id } });
      await this.notifications.create({ userId: payout.organizerId, type: 'PAYOUT_FAILED', title: 'Payout failed', message: 'B2C timeout' }).catch(() => undefined);
    }
    return { ResultCode: 0, ResultDesc: 'OK' };
  }

  async listForOrganizer(organizerId: string, filter: PayoutFilterDto = {}) {
    return this.prisma.organizerPayout.findMany({
      where: { organizerId, ...(filter.status ? { status: filter.status } : {}) },
      include: { _count: { select: { bookings: true, ledger: true } } },
      orderBy: { createdAt: 'desc' },
      skip: filter.skip ?? 0,
      take: filter.take ?? 50,
    });
  }

  async getPayoutDetail(payoutId: string, organizerId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({ where: { id: payoutId }, include: { bookings: true, ledger: true } });
    if (!payout) throw new NotFoundException('Payout not found');
    if (payout.organizerId !== organizerId) throw new ForbiddenException('You do not have access to this payout');
    return payout;
  }

  async getPendingSettlementSummary(organizerId: string) {
    const delayDays = Number(await this.getSetting('payout_settlement_delay_days')) || Number(process.env.PAYOUT_SETTLEMENT_DELAY_DAYS) || 7;
    const bookings = await this.prisma.booking.findMany({
      where: { settlementStatus: 'UNSETTLED', status: 'CONFIRMED', event: { organizerId } },
      select: { totalAmountKes: true, confirmedAt: true },
    });
    const maxConfirmed = bookings.reduce<Date | null>((latest, b) => !b.confirmedAt ? latest : (!latest || b.confirmedAt > latest ? b.confirmedAt : latest), null);
    return {
      unsettledCount: bookings.length,
      unsettledGrossKes: bookings.reduce((sum, b) => sum + b.totalAmountKes, 0),
      nextEligibleAt: maxConfirmed ? new Date(maxConfirmed.getTime() + delayDays * 24 * 60 * 60 * 1000).toISOString() : null,
    };
  }

  async listAllForAdmin(filter: PayoutFilterDto = {}) {
    return this.prisma.organizerPayout.findMany({
      where: filter.status ? { status: filter.status } : undefined,
      include: {
        organizer: { select: { id: true, businessName: true, payoutPhone: true } },
        _count: { select: { bookings: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip: filter.skip ?? 0,
      take: filter.take ?? 50,
    });
  }

  async updatePayoutPhone(organizerId: string, phone: string) {
    return this.prisma.organizerProfile.update({ where: { id: organizerId }, data: { payoutPhone: phone, payoutMethod: 'MPESA_B2C' } });
  }

  async retryPayout(payoutId: string) {
    const payout = await this.prisma.organizerPayout.findUnique({ where: { id: payoutId } });
    if (!payout) throw new NotFoundException('Payout not found');
    if (payout.status !== PayoutStatus.FAILED) throw new ForbiddenException('Only FAILED payouts can be retried');
    await this.prisma.booking.updateMany({ where: { payoutId: payout.id }, data: { settlementStatus: 'SETTLED', payoutId: payout.id } });
    const result = await this.daraja.initiateB2C({
      phoneNumber: payout.mpesaPhone,
      amountKes: payout.netKes,
      remarks: `ShereheConnect payout ${payout.id}`,
      occasion: payout.organizerId,
      resultUrl: process.env.MPESA_B2C_RESULT_URL ?? '',
      timeoutUrl: process.env.MPESA_B2C_TIMEOUT_URL ?? '',
    });
    return this.prisma.organizerPayout.update({
      where: { id: payout.id },
      data: { status: PayoutStatus.PROCESSING, b2cConversationId: result.ConversationID, b2cOriginatorId: result.OriginatorConversationID, failureReason: null },
    });
  }
}
