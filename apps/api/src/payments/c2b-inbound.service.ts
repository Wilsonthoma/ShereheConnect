import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BookingStatus, MpesaLedgerStatus, PaymentClaimStatus, PaymentMethodApi, PaymentStatus, PaymentType, Prisma } from '@prisma/client';
import { timingSafeEqual } from 'crypto';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingsService } from '../bookings/bookings.service';
import type { C2bCallbackPayload } from './c2b-ticket-payment.service';

@Injectable()
export class C2bInboundService {
  private readonly logger = new Logger(C2bInboundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly bookingsService: BookingsService,
  ) {}

  verifyCallbackSecret(providedHeader?: string, providedQueryToken?: string): void {
    const expected = this.config.get<string>('MPESA_CALLBACK_SECRET')?.trim();
    if (!expected) return;
    const candidate = (providedHeader || providedQueryToken || '').trim();
    if (!candidate) throw new UnauthorizedException('Missing callback authentication token');
    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid callback authentication token');
    }
  }

  private normalizeRef(raw?: string | null): string {
    return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private parseAmount(raw?: string | number | null): number {
    if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : 0;
    const parsed = Number.parseFloat(String(raw ?? '').replace(/,/g, '').trim());
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }

  private parseTransTime(raw?: string): Date {
    const digits = (raw ?? '').replace(/\D/g, '');
    const match = digits.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
    if (!match) return new Date();
    const [, y, m, d, h, mi, s] = match;
    return new Date(Date.UTC(+y, +m - 1, +d, +h, +mi, +s));
  }

  private maskPhone(raw?: string | null): string | null {
    const digits = (raw ?? '').replace(/\D/g, '');
    if (!digits) return null;
    return digits.length <= 6 ? digits : `${digits.slice(0, 5)}***${digits.slice(-3)}`;
  }

  async handleValidation(_payload: C2bCallbackPayload) {
    return { ResultCode: '0', ResultDesc: 'Accepted' };
  }

  async handleConfirmation(payload: C2bCallbackPayload) {
    const receipt = (payload.TransID ?? '').trim();
    const amountKes = this.parseAmount(payload.TransAmount);
    const accountRef = this.normalizeRef(payload.BillRefNumber);
    const shortcode = (payload.BusinessShortCode ?? '').trim();
    const centralShortcode = this.config.get<string>('MPESA_SHORTCODE')?.trim();

    if (centralShortcode && shortcode !== centralShortcode) {
      return { ResultCode: '0', ResultDesc: 'Not for this merchant' };
    }
    if (!receipt) return { ResultCode: '0', ResultDesc: 'Processed' };

    let ledger = await this.prisma.mpesaLedgerTransaction.upsert({
      where: { receiptCode: receipt },
      create: {
        receiptCode: receipt,
        amountKes,
        shortcode,
        accountRef: payload.BillRefNumber ?? null,
        payerPhoneMasked: this.maskPhone(payload.MSISDN),
        transactionAt: this.parseTransTime(payload.TransTime),
        rawPayload: payload as Prisma.InputJsonValue,
      },
      update: {},
    });

    await this.prisma.paymentEvent.create({
      data: {
        ledgerId: ledger.id,
        eventType: 'C2B_LEDGER_RECEIVED',
        source: 'C2B_CALLBACK',
        receiptCode: receipt,
        amountKes,
        metadata: { accountRef, shortcode },
      },
    }).catch(() => undefined);

    const booking = accountRef
      ? await this.prisma.booking.findFirst({
          where: { bookingReference: { equals: accountRef, mode: 'insensitive' } },
          select: { id: true, bookingReference: true, attendeeId: true, totalAmountKes: true, status: true, expiresAt: true, claimedReceiptCode: true },
        })
      : null;

    if (!booking) {
      await this.prisma.paymentEvent.create({ data: { ledgerId: ledger.id, eventType: 'C2B_UNMATCHED', source: 'C2B_CALLBACK', receiptCode: receipt, amountKes, reason: 'Booking reference not found', metadata: { accountRef } } }).catch(() => undefined);
      return { ResultCode: '0', ResultDesc: 'Unmatched - ledger only' };
    }

    if (booking.status === BookingStatus.CANCELLED || booking.status === BookingStatus.EXPIRED) {
      await this.prisma.$transaction([
        this.prisma.mpesaLedgerTransaction.update({ where: { id: ledger.id }, data: { status: MpesaLedgerStatus.DISPUTED } }),
        this.prisma.paymentEvent.create({ data: { bookingId: booking.id, ledgerId: ledger.id, eventType: 'C2B_BOOKING_UNAVAILABLE', source: 'C2B_CALLBACK', receiptCode: receipt, amountKes, reason: `Booking ${booking.status}` } }),
      ]).catch(() => undefined);
      return { ResultCode: '0', ResultDesc: 'Processed' };
    }

    if (amountKes < booking.totalAmountKes) {
      await this.prisma.$transaction(async (tx) => {
        await tx.mpesaLedgerTransaction.update({ where: { id: ledger.id }, data: { status: MpesaLedgerStatus.DISPUTED } });
        await tx.paymentClaim.create({
          data: {
            bookingId: booking.id,
            userId: booking.attendeeId,
            ledgerTxId: ledger.id,
            receiptCode: receipt,
            smsSha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
            mismatchReason: `Amount KES ${amountKes} is less than booking total KES ${booking.totalAmountKes}`,
            status: PaymentClaimStatus.REJECTED,
          },
        });
        await tx.paymentEvent.create({ data: { bookingId: booking.id, ledgerId: ledger.id, eventType: 'C2B_AMOUNT_MISMATCH', source: 'C2B_CALLBACK', receiptCode: receipt, amountKes, reason: 'Amount less than booking total' } });
      }).catch(() => undefined);
      return { ResultCode: '0', ResultDesc: 'Processed' };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        ledger = await tx.mpesaLedgerTransaction.update({
          where: { id: ledger.id },
          data: { status: MpesaLedgerStatus.ALLOCATED, claimedBookingId: booking.id },
        });
        await tx.payment.upsert({
          where: { mpesaReceipt: receipt },
          create: {
            bookingId: booking.id,
            paymentType: PaymentType.TICKET_PAYMENT,
            method: PaymentMethodApi.MPESA_C2B,
            amountKes,
            mpesaReceipt: receipt,
            mpesaPhone: payload.MSISDN ?? null,
            billReference: payload.BillRefNumber ?? null,
            rawCallbackPayload: payload as Prisma.InputJsonValue,
            status: PaymentStatus.SUCCESS,
            processedAt: new Date(),
          },
          update: {
            bookingId: booking.id,
            status: PaymentStatus.SUCCESS,
            processedAt: new Date(),
          },
        });
        await tx.booking.update({
          where: { id: booking.id },
          data: {
            claimedReceiptCode: receipt,
            settlementStatus: 'UNSETTLED',
            verificationNote: 'Auto-confirmed via central C2B callback.',
          },
        });
        await this.bookingsService.confirmBookingPayment(booking.id, tx);
        await tx.paymentEvent.create({ data: { bookingId: booking.id, ledgerId: ledger.id, eventType: 'C2B_LEDGER_ALLOCATED', source: 'C2B_CALLBACK', receiptCode: receipt, amountKes } });
        await tx.paymentEvent.create({ data: { bookingId: booking.id, ledgerId: ledger.id, eventType: 'BOOKING_CONFIRMED', source: 'C2B_CALLBACK', receiptCode: receipt, amountKes } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { ResultCode: '0', ResultDesc: 'Processed' };
      }
      this.logger.error(`Central C2B allocation failed: ${error}`);
      throw error;
    }

    await this.notifications.create({
      userId: booking.attendeeId,
      type: 'PAYMENT_CONFIRMED',
      title: 'Payment confirmed',
      message: `Your payment of KES ${amountKes} was confirmed. Your e-tickets are ready.`,
    }).catch(() => undefined);

    return { ResultCode: '0', ResultDesc: 'Processed' };
  }
}
