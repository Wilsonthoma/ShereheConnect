import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentClaimStatus,
  PaymentMethodApi,
  PaymentStatus,
  PaymentType,
  Prisma,
} from '@prisma/client';
import { createHash } from 'crypto';
import { assertMpesaCallbackSecret } from '../common/mpesa-callback-auth';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingsService } from '../bookings/bookings.service';

export interface C2bCallbackPayload {
  TransactionType?: string;
  TransID?: string;
  TransTime?: string;
  TransAmount?: string | number;
  BusinessShortCode?: string;
  BillRefNumber?: string;
  InvoiceNumber?: string;
  OrgAccountBalance?: string;
  ThirdPartyTransID?: string;
  MSISDN?: string;
  FirstName?: string;
  MiddleName?: string;
  LastName?: string;
}

@Injectable()
export class C2bInboundService {
  private readonly logger = new Logger(C2bInboundService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly bookingsService: BookingsService,
  ) {}

  verifyCallbackSecret(providedSecret?: string): void {
    assertMpesaCallbackSecret(
      this.config.get<string>('MPESA_CALLBACK_SECRET'),
      providedSecret,
    );
  }

  /**
   * Always returns accepted — External Validation is OFF on Safaricom's
   * C2B API by default. Real validation happens in `handleConfirmation`.
   */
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

    // Upsert ledger; on re-delivery, refresh the raw payload and amount
    // (Safaricom may retry with the same TransID after a timeout).
    const ledger = await this.prisma.mpesaLedgerTransaction.upsert({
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
      update: {
        amountKes,
        rawPayload: payload as Prisma.InputJsonValue,
      },
    });

    await this.logEvent({
      ledgerId: ledger.id,
      eventType: 'C2B_LEDGER_RECEIVED',
      receiptCode: receipt,
      amountKes,
      metadata: { accountRef, shortcode },
    });

    const booking = accountRef
      ? await this.prisma.booking.findFirst({
          where: {
            bookingReference: { equals: accountRef, mode: 'insensitive' },
          },
          select: {
            id: true,
            bookingReference: true,
            attendeeId: true,
            totalAmountKes: true,
            amountDueKes: true,
            status: true,
            expiresAt: true,
            claimedReceiptCode: true,
          },
        })
      : null;

    if (!booking) {
      await this.logEvent({
        ledgerId: ledger.id,
        eventType: 'C2B_UNMATCHED',
        receiptCode: receipt,
        amountKes,
        reason: 'Booking reference not found',
        metadata: { accountRef },
      });
      return { ResultCode: '0', ResultDesc: 'Unmatched - ledger only' };
    }

    if (
      booking.status === BookingStatus.CANCELLED ||
      booking.status === BookingStatus.EXPIRED
    ) {
      await this.disputeLedger(ledger.id, booking.id, receipt, amountKes, {
        eventType: 'C2B_BOOKING_UNAVAILABLE',
        reason: `Booking ${booking.status}`,
      });
      return { ResultCode: '0', ResultDesc: 'Processed' };
    }

    if (amountKes < booking.amountDueKes) {
      await this.recordAmountMismatch(
        ledger.id,
        booking.id,
        booking.attendeeId,
        receipt,
        amountKes,
        booking.amountDueKes,
        payload,
      );
      return { ResultCode: '0', ResultDesc: 'Processed' };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.mpesaLedgerTransaction.update({
          where: { id: ledger.id },
          data: {
            status: MpesaLedgerStatus.ALLOCATED,
            claimedBookingId: booking.id,
          },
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
        await tx.paymentEvent.create({
          data: {
            bookingId: booking.id,
            ledgerId: ledger.id,
            eventType: 'C2B_LEDGER_ALLOCATED',
            source: 'C2B_CALLBACK',
            receiptCode: receipt,
            amountKes,
          },
        });
        await tx.paymentEvent.create({
          data: {
            bookingId: booking.id,
            ledgerId: ledger.id,
            eventType: 'BOOKING_CONFIRMED',
            source: 'C2B_CALLBACK',
            receiptCode: receipt,
            amountKes,
          },
        });
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { ResultCode: '0', ResultDesc: 'Processed' };
      }
      this.logger.error(`Central C2B allocation failed: ${String(error)}`);
      throw error;
    }

    await this.notifications
      .create({
        userId: booking.attendeeId,
        type: 'PAYMENT_CONFIRMED',
        title: 'Payment confirmed',
        message: `Your payment of KES ${amountKes} was confirmed. Your e-tickets are ready.`,
      })
      .catch((err: unknown) => {
        this.logger.warn(`Could not notify attendee: ${String(err)}`);
      });

    return { ResultCode: '0', ResultDesc: 'Processed' };
  }

  // ─────────────── helpers ───────────────

  private normalizeRef(raw?: string | null): string {
    return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private parseAmount(raw?: string | number | null): number {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? Math.round(raw) : 0;
    }
    const parsed = Number.parseFloat(
      String(raw ?? '').replace(/,/g, '').trim(),
    );
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }

  private parseTransTime(raw?: string): Date {
    const digits = (raw ?? '').replace(/\D/g, '');
    const match = digits.match(
      /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/,
    );
    if (!match) return new Date();
    const [, y, m, d, h, mi, s] = match;
    return new Date(Date.UTC(+y, +m - 1, +d, +h, +mi, +s));
  }

  private maskPhone(raw?: string | null): string | null {
    const digits = (raw ?? '').replace(/\D/g, '');
    if (!digits) return null;
    return digits.length <= 6
      ? digits
      : `${digits.slice(0, 5)}***${digits.slice(-3)}`;
  }

  private async logEvent(data: {
    bookingId?: string | null;
    ledgerId: string;
    eventType: string;
    receiptCode: string;
    amountKes?: number;
    reason?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.prisma.paymentEvent.create({
        data: {
          bookingId: data.bookingId ?? null,
          ledgerId: data.ledgerId,
          eventType: data.eventType,
          source: 'C2B_CALLBACK',
          receiptCode: data.receiptCode,
          amountKes: data.amountKes ?? null,
          reason: data.reason ?? null,
          metadata: (data.metadata ?? {}) as Prisma.InputJsonValue,
        },
      });
    } catch (err: unknown) {
      this.logger.warn(
        `Could not log C2B event ${data.eventType}: ${String(err)}`,
      );
    }
  }

  private async disputeLedger(
    ledgerId: string,
    bookingId: string,
    receipt: string,
    amountKes: number,
    opts: { eventType: string; reason: string },
  ): Promise<void> {
    await this.prisma
      .$transaction(async (tx) => {
        await tx.mpesaLedgerTransaction.update({
          where: { id: ledgerId },
          data: { status: MpesaLedgerStatus.DISPUTED },
        });
        await tx.paymentEvent.create({
          data: {
            bookingId,
            ledgerId,
            eventType: opts.eventType,
            source: 'C2B_CALLBACK',
            receiptCode: receipt,
            amountKes,
            reason: opts.reason,
          },
        });
      })
      .catch((err: unknown) => {
        this.logger.warn(`Could not dispute ledger ${ledgerId}: ${String(err)}`);
      });
  }

  private async recordAmountMismatch(
    ledgerId: string,
    bookingId: string,
    userId: string,
    receipt: string,
    amountKes: number,
    amountDueKes: number,
    payload: C2bCallbackPayload,
  ): Promise<void> {
    const reason = `Amount KES ${amountKes} is less than amount due KES ${amountDueKes}`;
    await this.prisma
      .$transaction(async (tx) => {
        await tx.mpesaLedgerTransaction.update({
          where: { id: ledgerId },
          data: { status: MpesaLedgerStatus.DISPUTED },
        });
        await tx.paymentClaim.create({
          data: {
            bookingId,
            userId,
            ledgerTxId: ledgerId,
            receiptCode: receipt,
            smsSha256: createHash('sha256')
              .update(JSON.stringify(payload))
              .digest('hex'),
            mismatchReason: reason,
            status: PaymentClaimStatus.REJECTED,
          },
        });
        await tx.paymentEvent.create({
          data: {
            bookingId,
            ledgerId,
            eventType: 'C2B_AMOUNT_MISMATCH',
            source: 'C2B_CALLBACK',
            receiptCode: receipt,
            amountKes,
            reason,
          },
        });
      })
      .catch((err: unknown) => {
        this.logger.warn(`Could not record amount mismatch: ${String(err)}`);
      });
  }
}