import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentClaimStatus,
  PaymentMethodApi,
  PaymentMethodType,
  PaymentStatus,
  PaymentType,
  Prisma,
} from '@prisma/client';
import { timingSafeEqual } from 'crypto';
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

const BOOKING_MATCH_SELECT = {
  id: true,
  bookingReference: true,
  attendeeId: true,
  totalAmountKes: true,
  status: true,
  expiresAt: true,
  claimedReceiptCode: true,
  event: {
    select: {
      id: true,
      title: true,
      organizer: {
        select: {
          paymentMethods: {
            where: { isActive: true },
            orderBy: [
              { isDefault: 'desc' as const },
              { createdAt: 'asc' as const },
            ],
            select: {
              methodType: true,
              shortcode: true,
              accountNumber: true,
              phoneNumber: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.BookingSelect;

@Injectable()
/** @deprecated Legacy organizer payment matching. Use C2bInboundService for central C2B callbacks. */
export class C2bTicketPaymentService {
  private readonly logger = new Logger(C2bTicketPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly notifications: NotificationsService,
    private readonly bookingsService: BookingsService,
  ) {}

  verifyCallbackSecret(
    providedHeader?: string,
    providedQueryToken?: string,
  ): void {
    const expected = this.config.get<string>('MPESA_CALLBACK_SECRET')?.trim();
    if (!expected) return;

    const candidate = (providedHeader || providedQueryToken || '').trim();
    if (!candidate) {
      throw new UnauthorizedException('Missing callback authentication token');
    }

    const a = Buffer.from(candidate, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new UnauthorizedException('Invalid callback authentication token');
    }
  }

  private normalizeDigits(raw?: string | null): string {
    return (raw ?? '').replace(/\D/g, '');
  }

  private normalizeRef(raw?: string | null): string {
    return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private parseAmountKes(raw?: string | number | null): number {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? Math.round(raw) : 0;
    }
    if (!raw) return 0;
    const cleaned = String(raw).replace(/,/g, '').trim();
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }

  private parseMpesaTransTime(raw?: string): Date | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    const match = digits.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
    if (!match) return null;
    const [, year, month, day, hour, minute, second] = match;
    const parsed = new Date(
      Date.UTC(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second),
      ),
    );
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private maskPhone(raw?: string | null): string | null {
    const digits = this.normalizeDigits(raw);
    if (!digits) return null;
    if (digits.length <= 6) return digits;
    return `${digits.slice(0, 5)}***${digits.slice(-3)}`;
  }

  private async findMatchingBooking(billRef?: string | null) {
    const normalized = this.normalizeRef(billRef);
    if (!normalized) return null;

    const byRef = await this.prisma.booking.findFirst({
      where: { bookingReference: { equals: normalized, mode: 'insensitive' } },
      select: BOOKING_MATCH_SELECT,
    });
    if (byRef) return byRef;

    return this.prisma.booking.findFirst({
      where: { claimedReceiptCode: { equals: normalized, mode: 'insensitive' } },
      select: BOOKING_MATCH_SELECT,
    });
  }

  async handleValidation(payload: C2bCallbackPayload) {
    const billRef = (payload.BillRefNumber || payload.InvoiceNumber || '').trim();
    const amountKes = this.parseAmountKes(payload.TransAmount);
    const booking = await this.findMatchingBooking(billRef);

    if (!booking) {
      return { ResultCode: '0', ResultDesc: 'Accepted for ledger recording' };
    }

    if (
      booking.status === BookingStatus.CANCELLED ||
      booking.status === BookingStatus.EXPIRED
    ) {
      return {
        ResultCode: 'C2B00016',
        ResultDesc: `Booking ${booking.bookingReference} is ${booking.status}`,
      };
    }

    if (amountKes > 0 && amountKes < booking.totalAmountKes) {
      return {
        ResultCode: 'C2B00013',
        ResultDesc: `Amount KES ${amountKes} is less than booking total KES ${booking.totalAmountKes}`,
      };
    }

    const methods = booking.event.organizer?.paymentMethods ?? [];
    const incomingCode = this.normalizeDigits(payload.BusinessShortCode);
    if (methods.length > 0 && incomingCode) {
      const matched = methods.some((m) => {
        if (
          m.methodType === PaymentMethodType.TILL ||
          m.methodType === PaymentMethodType.PAYBILL
        ) {
          return this.normalizeDigits(m.shortcode) === incomingCode;
        }
        return this.normalizeDigits(m.phoneNumber || m.shortcode) === incomingCode;
      });
      if (!matched) {
        return {
          ResultCode: 'C2B00014',
          ResultDesc: 'Shortcode does not match organizer payment method',
        };
      }
    }

    return { ResultCode: '0', ResultDesc: 'Accepted' };
  }

  async handleConfirmation(payload: C2bCallbackPayload) {
    const receiptCode = (payload.TransID || '').trim().toUpperCase();
    if (!receiptCode) {
      throw new BadRequestException('TransID is required for C2B confirmation');
    }

    const shortcode = this.normalizeDigits(payload.BusinessShortCode) || 'UNKNOWN';
    const accountRef =
      (payload.BillRefNumber || payload.InvoiceNumber || '').trim() || null;
    const amountKes = this.parseAmountKes(payload.TransAmount);
    const payerPhoneMasked = this.maskPhone(payload.MSISDN);
    const now = new Date();
    const transactionAt = this.parseMpesaTransTime(payload.TransTime) ?? now;

    const matchedBooking = await this.findMatchingBooking(accountRef ?? receiptCode);
    const eventTitle = matchedBooking?.event.title ?? 'event';

    const result = await this.prisma.$transaction(async (tx) => {
      let ledgerTx = await tx.mpesaLedgerTransaction.findUnique({
        where: { receiptCode },
      });

      const isNewLedger = !ledgerTx;

      if (!ledgerTx) {
        try {
          ledgerTx = await tx.mpesaLedgerTransaction.create({
            data: {
              receiptCode,
              shortcode,
              accountRef,
              amountKes,
              payerPhoneMasked,
              transactionAt,
              status: MpesaLedgerStatus.RECEIVED,
              rawPayload: payload as unknown as Prisma.InputJsonValue,
            },
          });
        } catch (err) {
          if (
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2002'
          ) {
            ledgerTx = await tx.mpesaLedgerTransaction.findUnique({
              where: { receiptCode },
            });
          } else {
            throw err;
          }
        }
      }

      if (!ledgerTx) {
        throw new ConflictException(
          `Unable to record ledger transaction ${receiptCode}`,
        );
      }

      await tx.paymentEvent
        .create({
          data: {
            ledgerId: ledgerTx.id,
            eventType: isNewLedger ? 'C2B_LEDGER_RECEIVED' : 'C2B_LEDGER_UPDATED',
            source: 'C2B_CALLBACK',
            receiptCode,
            amountKes,
            metadata: { shortcode, accountRef, isNewLedger },
          },
        })
        .catch(() => undefined);

      const existingClaim = await tx.paymentClaim.findFirst({
        where: {
          receiptCode,
          status: {
            in: [PaymentClaimStatus.VERIFIED, PaymentClaimStatus.PENDING_REVIEW],
          },
        },
        orderBy: { createdAt: 'desc' },
      });

      const targetBookingId =
        ledgerTx.claimedBookingId ??
        existingClaim?.bookingId ??
        matchedBooking?.id ??
        null;

      if (!targetBookingId) {
        return {
          status: 'RECEIVED' as const,
          receiptCode,
          ledgerTxId: ledgerTx.id,
          bookingId: null,
          eventTitle,
          attendeeId: null,
          bookingReference: null,
        };
      }

      const booking = await tx.booking.findUnique({
        where: { id: targetBookingId },
        select: BOOKING_MATCH_SELECT,
      });

      if (!booking) {
        return {
          status: 'RECEIVED' as const,
          receiptCode,
          ledgerTxId: ledgerTx.id,
          bookingId: null,
          eventTitle,
          attendeeId: null,
          bookingReference: null,
        };
      }

      if (ledgerTx.claimedBookingId && ledgerTx.claimedBookingId !== booking.id) {
        throw new ConflictException(
          `Receipt ${receiptCode} is already allocated to another booking`,
        );
      }

      if (amountKes > 0 && amountKes < booking.totalAmountKes) {
        await tx.mpesaLedgerTransaction.update({
          where: { id: ledgerTx.id },
          data: { status: MpesaLedgerStatus.DISPUTED },
        });
        if (existingClaim) {
          await tx.paymentClaim.update({
            where: { id: existingClaim.id },
            data: {
              ledgerTxId: ledgerTx.id,
              status: PaymentClaimStatus.REJECTED,
              mismatchReason: `LEDGER_AMOUNT_MISMATCH: expected ${booking.totalAmountKes}, got ${amountKes}`,
            },
          });
        }
        await tx.paymentEvent
          .create({
            data: {
              bookingId: booking.id,
              ledgerId: ledgerTx.id,
              claimId: existingClaim?.id ?? null,
              eventType: 'C2B_AMOUNT_MISMATCH',
              source: 'C2B_CALLBACK',
              receiptCode,
              amountKes,
              reason: `Expected ${booking.totalAmountKes}, got ${amountKes}`,
            },
          })
          .catch(() => undefined);
        return {
          status: 'DISPUTED' as const,
          receiptCode,
          ledgerTxId: ledgerTx.id,
          bookingId: booking.id,
          eventTitle: booking.event.title,
          attendeeId: booking.attendeeId,
          bookingReference: booking.bookingReference,
        };
      }

      await tx.mpesaLedgerTransaction.update({
        where: { id: ledgerTx.id },
        data: {
          claimedBookingId: booking.id,
          status: MpesaLedgerStatus.ALLOCATED,
        },
      });

      let verifiedClaimId: string | null = existingClaim?.id ?? null;
      if (existingClaim) {
        await tx.paymentClaim.update({
          where: { id: existingClaim.id },
          data: {
            ledgerTxId: ledgerTx.id,
            status: PaymentClaimStatus.VERIFIED,
            mismatchReason: null,
          },
        });
      } else {
        const newClaim = await tx.paymentClaim.create({
          data: {
            bookingId: booking.id,
            userId: booking.attendeeId,
            ledgerTxId: ledgerTx.id,
            receiptCode,
            smsSha256: `c2b:${receiptCode}`,
            status: PaymentClaimStatus.VERIFIED,
          },
          select: { id: true },
        });
        verifiedClaimId = newClaim.id;
      }

      await tx.payment.upsert({
        where: { mpesaReceipt: receiptCode },
        update: {
          booking: { connect: { id: booking.id } },
          status: PaymentStatus.SUCCESS,
          amountKes: amountKes > 0 ? amountKes : booking.totalAmountKes,
          processedAt: now,
        },
        create: {
          bookingId: booking.id,
          paymentType: PaymentType.TICKET_PAYMENT,
          method: PaymentMethodApi.MPESA_C2B,
          amountKes: amountKes > 0 ? amountKes : booking.totalAmountKes,
          mpesaReceipt: receiptCode,
          mpesaPhone: payerPhoneMasked,
          billReference: accountRef ?? booking.bookingReference,
          status: PaymentStatus.SUCCESS,
          processedAt: now,
        },
      });

      await tx.booking.update({
        where: { id: booking.id },
        data: {
          claimedReceiptCode: receiptCode,
          verificationNote: 'Confirmed via M-Pesa C2B ledger callback.',
        },
      });

      await tx.paymentEvent
        .create({
          data: {
            bookingId: booking.id,
            ledgerId: ledgerTx.id,
            claimId: verifiedClaimId,
            eventType: 'C2B_LEDGER_ALLOCATED',
            source: 'C2B_CALLBACK',
            receiptCode,
            amountKes: amountKes > 0 ? amountKes : booking.totalAmountKes,
          },
        })
        .catch(() => undefined);

      await this.bookingsService.confirmBookingPayment(booking.id, tx);

      await tx.paymentEvent
        .create({
          data: {
            bookingId: booking.id,
            claimId: verifiedClaimId,
            eventType: 'BOOKING_CONFIRMED',
            source: 'C2B_CALLBACK',
            receiptCode,
            metadata: { via: 'C2B_CALLBACK' },
          },
        })
        .catch(() => undefined);

      return {
        status: 'ALLOCATED' as const,
        receiptCode,
        ledgerTxId: ledgerTx.id,
        bookingId: booking.id,
        eventTitle: booking.event.title,
        attendeeId: booking.attendeeId,
        bookingReference: booking.bookingReference,
      };
    });

    // Resolve any in-flight SMS verification attempt for this receipt.
    // Runs AFTER the transaction commits so it opens its own transaction.
    if (receiptCode) {
      try {
        await this.bookingsService.resolveVerificationAttemptForReceipt(receiptCode);
      } catch (err) {
        this.logger.warn(
          `Failed to resolve verification attempt for ${receiptCode}: ${(err as Error).message}`,
        );
      }
    }

    if (
      result.status === 'ALLOCATED' &&
      result.attendeeId &&
      result.bookingReference
    ) {
      try {
        await this.notifications.create({
          userId: result.attendeeId,
          type: 'PAYMENT_CONFIRMED',
          title: 'M-Pesa Payment Confirmed',
          message: `Your payment for ${result.eventTitle} (${result.bookingReference}) is confirmed (Receipt: ${receiptCode}).`,
          metadata: {
            bookingId: result.bookingId,
            bookingReference: result.bookingReference,
            receiptCode,
          },
        });
      } catch (err) {
        this.logger.warn(
          `Failed to emit payment notification for booking ${result.bookingId}: ${(err as Error).message}`,
        );
      }
    }

    return {
      ResultCode: '0',
      ResultDesc: 'Confirmation processed',
      ...result,
    };
  }
}