import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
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
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';

export interface C2bCallbackPayload {
  TransID?: string;
  TransAmount?: string | number;
  BillRefNumber?: string;
  BusinessShortCode?: string;
  TransTime?: string;
  MSISDN?: string;
  [key: string]: unknown;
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
            orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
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
} as const;

@Injectable()
export class C2bTicketPaymentService {
  private readonly logger = new Logger(C2bTicketPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingsService: BookingsService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  private assertCallbackSecret(callbackSecret?: string): void {
    const expectedSecret = this.config.get<string>('MPESA_CALLBACK_SECRET');
    if (!expectedSecret) return;

    const actual = Buffer.from(callbackSecret ?? '', 'utf8');
    const expected = Buffer.from(expectedSecret, 'utf8');
    if (
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    ) {
      this.logger.warn('Rejected C2B callback with invalid secret token.');
      throw new UnauthorizedException('Invalid callback signature.');
    }
  }

  private normalizePhone(raw?: string | null): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    if (/^254[17]\d{8}$/.test(digits)) return digits;
    if (/^0[17]\d{8}$/.test(digits)) return `254${digits.slice(1)}`;
    if (/^[17]\d{8}$/.test(digits)) return `254${digits}`;
    return null;
  }

  private maskPhone(normalized?: string | null): string | null {
    if (!normalized) return null;
    if (normalized.length < 7) return normalized;
    return `${normalized.slice(0, 5)}***${normalized.slice(-3)}`;
  }

  private normalizeRef(raw?: string | null): string {
    return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  private parseDarajaTimestamp(
    raw?: unknown,
    fallback: Date = new Date(),
  ): Date {
    const digits = String(raw ?? '').replace(/\D/g, '');
    if (digits.length === 14) {
      const year = Number(digits.slice(0, 4));
      const month = Number(digits.slice(4, 6)) - 1;
      const day = Number(digits.slice(6, 8));
      const hour = Number(digits.slice(8, 10));
      const minute = Number(digits.slice(10, 12));
      const second = Number(digits.slice(12, 14));
      const parsed = new Date(
        Date.UTC(year, month, day, hour - 3, minute, second),
      );
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return fallback;
  }

  private async resolveBookingForCallback(
    bookingReference: string,
    receiptCode: string,
  ) {
    if (bookingReference) {
      const byRef = await this.prisma.booking.findUnique({
        where: { bookingReference },
        select: BOOKING_MATCH_SELECT,
      });
      if (byRef) return byRef;
    }

    return this.prisma.booking.findFirst({
      where: {
        claimedReceiptCode: receiptCode,
        status: {
          in: [
            BookingStatus.PENDING_VERIFICATION,
            BookingStatus.PENDING,
            BookingStatus.PAYMENT_RECEIVED,
            BookingStatus.CONFIRMED,
          ],
        },
      },
      select: BOOKING_MATCH_SELECT,
    });
  }

  async handleC2bValidation(
    payload: C2bCallbackPayload,
    callbackSecret?: string,
  ) {
    this.assertCallbackSecret(callbackSecret);

    const bookingReference = String(payload?.BillRefNumber ?? '').trim();
    const amountKes = Math.round(Number(payload?.TransAmount ?? 0));

    if (!bookingReference) {
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    const booking = await this.prisma.booking.findUnique({
      where: { bookingReference },
      select: {
        id: true,
        status: true,
        expiresAt: true,
        totalAmountKes: true,
      },
    });

    if (!booking) {
      return { ResultCode: 0, ResultDesc: 'Accepted' };
    }

    if (
      booking.status === BookingStatus.CANCELLED ||
      booking.status === BookingStatus.EXPIRED
    ) {
      return {
        ResultCode: 'C2B00016',
        ResultDesc: 'Booking is no longer active',
      };
    }

    if (amountKes > 0 && amountKes < booking.totalAmountKes) {
      this.logger.warn(
        `C2B validation underpayment for ${bookingReference}: ${amountKes} < ${booking.totalAmountKes}`,
      );
    }

    return { ResultCode: 0, ResultDesc: 'Accepted' };
  }

  async handleC2bConfirmation(
    payload: C2bCallbackPayload,
    callbackSecret?: string,
  ) {
    this.assertCallbackSecret(callbackSecret);

    const receiptCode = String(payload?.TransID ?? '')
      .trim()
      .toUpperCase();
    const bookingReference = String(payload?.BillRefNumber ?? '').trim();
    const amountKes = Math.round(Number(payload?.TransAmount ?? 0));
    const normalizedPhone = this.normalizePhone(
      payload?.MSISDN ? String(payload.MSISDN) : null,
    );
    const payerPhoneMasked = this.maskPhone(normalizedPhone);
    const shortcode =
      String(payload?.BusinessShortCode ?? '').replace(/\D/g, '') ||
      normalizedPhone ||
      'UNKNOWN';

    if (!receiptCode) {
      throw new BadRequestException('Missing M-Pesa receipt number (TransID).');
    }

    const now = new Date();
    const transactionAt = this.parseDarajaTimestamp(payload?.TransTime, now);
    const rawJson = payload as Prisma.InputJsonValue;

    const booking = await this.resolveBookingForCallback(
      bookingReference,
      receiptCode,
    );

    let mismatchReason: string | null = null;
    if (booking) {
      const activeMethod = booking.event.organizer?.paymentMethods?.[0];
      if (activeMethod) {
        const expectedCode = (
          activeMethod.shortcode ||
          activeMethod.phoneNumber ||
          ''
        ).replace(/\D/g, '');
        if (
          expectedCode &&
          shortcode !== 'UNKNOWN' &&
          expectedCode !== shortcode
        ) {
          mismatchReason = `RECIPIENT_MISMATCH: expected ${expectedCode}, got ${shortcode}`;
        } else if (
          activeMethod.methodType === PaymentMethodType.PAYBILL &&
          activeMethod.accountNumber &&
          bookingReference &&
          this.normalizeRef(activeMethod.accountNumber) !==
            this.normalizeRef(bookingReference)
        ) {
          mismatchReason = `ACCOUNT_MISMATCH: expected ${activeMethod.accountNumber}, got ${bookingReference}`;
        }
      }

      if (
        !mismatchReason &&
        booking.status !== BookingStatus.PENDING &&
        booking.status !== BookingStatus.PENDING_VERIFICATION &&
        booking.status !== BookingStatus.PAYMENT_RECEIVED &&
        booking.status !== BookingStatus.CONFIRMED
      ) {
        mismatchReason = `Booking not in confirmable state (${booking.status})`;
      } else if (
        !mismatchReason &&
        booking.status === BookingStatus.PENDING &&
        booking.expiresAt <= now
      ) {
        mismatchReason = 'Booking hold expired before payment confirmation';
      } else if (!mismatchReason && amountKes < booking.totalAmountKes) {
        mismatchReason = `Expected KES ${booking.totalAmountKes}, received KES ${amountKes}`;
      }
    }

    let shouldNotifyConfirmed = false;

    try {
      await this.prisma.$transaction(async (tx) => {
        const existingLedger = await tx.mpesaLedgerTransaction.findUnique({
          where: { receiptCode },
        });

        const canAllocateToBooking =
          Boolean(booking) &&
          !mismatchReason &&
          (!existingLedger?.claimedBookingId ||
            existingLedger.claimedBookingId === booking!.id);

        const effectiveRef =
          bookingReference || booking?.bookingReference || null;

        const ledgerRow = await tx.mpesaLedgerTransaction.upsert({
          where: { receiptCode },
          update: {
            amountKes: amountKes > 0 ? amountKes : undefined,
            shortcode:
              shortcode !== 'UNKNOWN'
                ? shortcode
                : (existingLedger?.shortcode ?? 'UNKNOWN'),
            accountRef: effectiveRef ?? existingLedger?.accountRef ?? null,
            payerPhoneMasked:
              payerPhoneMasked ?? existingLedger?.payerPhoneMasked ?? null,
            rawPayload: rawJson,
            ...(canAllocateToBooking && booking
              ? {
                  claimedBookingId: booking.id,
                  status: MpesaLedgerStatus.ALLOCATED,
                }
              : mismatchReason && booking
                ? { status: MpesaLedgerStatus.DISPUTED }
                : {}),
          },
          create: {
            receiptCode,
            amountKes: Math.max(0, amountKes),
            shortcode,
            accountRef: effectiveRef,
            payerPhoneMasked,
            transactionAt,
            rawPayload: rawJson,
            status:
              canAllocateToBooking && booking
                ? MpesaLedgerStatus.ALLOCATED
                : mismatchReason && booking
                  ? MpesaLedgerStatus.DISPUTED
                  : MpesaLedgerStatus.RECEIVED,
            claimedBookingId:
              canAllocateToBooking && booking ? booking.id : null,
          },
        });

        if (!booking) {
          return;
        }

        if (
          existingLedger?.claimedBookingId &&
          existingLedger.claimedBookingId !== booking.id
        ) {
          this.logger.warn(
            `Ledger receipt ${receiptCode} already claimed by booking ${existingLedger.claimedBookingId}; skipping ${booking.id}`,
          );
          return;
        }

        if (mismatchReason) {
          await tx.payment.upsert({
            where: { mpesaReceipt: receiptCode },
            update: {
              bookingId: booking.id,
              amountKes,
              status: PaymentStatus.MISMATCHED,
              failureReason: mismatchReason,
              rawCallbackPayload: rawJson,
              processedAt: now,
            },
            create: {
              bookingId: booking.id,
              paymentType: PaymentType.TICKET_PAYMENT,
              method: PaymentMethodApi.MPESA_C2B,
              amountKes,
              mpesaReceipt: receiptCode,
              mpesaPhone: normalizedPhone,
              billReference: effectiveRef,
              status: PaymentStatus.MISMATCHED,
              failureReason: mismatchReason,
              rawCallbackPayload: rawJson,
              processedAt: now,
            },
          });
          return;
        }

        await tx.payment.upsert({
          where: { mpesaReceipt: receiptCode },
          update: {
            bookingId: booking.id,
            amountKes,
            status: PaymentStatus.SUCCESS,
            failureReason: null,
            rawCallbackPayload: rawJson,
            processedAt: now,
          },
          create: {
            bookingId: booking.id,
            paymentType: PaymentType.TICKET_PAYMENT,
            method: PaymentMethodApi.MPESA_C2B,
            amountKes,
            mpesaReceipt: receiptCode,
            mpesaPhone: normalizedPhone,
            billReference: effectiveRef,
            status: PaymentStatus.SUCCESS,
            rawCallbackPayload: rawJson,
            processedAt: now,
          },
        });

        await tx.paymentClaim.updateMany({
          where: {
            receiptCode,
            bookingId: booking.id,
            status: PaymentClaimStatus.PENDING_REVIEW,
          },
          data: {
            ledgerTxId: ledgerRow.id,
            status: PaymentClaimStatus.VERIFIED,
            mismatchReason: null,
          },
        });

        await tx.booking.update({
          where: { id: booking.id },
          data: {
            claimedReceiptCode: booking.claimedReceiptCode ?? receiptCode,
            verificationNote: 'Confirmed via M-Pesa C2B ledger callback.',
          },
        });

        const wasConfirmed = booking.status === BookingStatus.CONFIRMED;
        await this.bookingsService.confirmBookingPayment(booking.id, tx);

        if (!wasConfirmed) {
          shouldNotifyConfirmed = true;
          await tx.auditLog.create({
            data: {
              userId: booking.attendeeId,
              action: 'TICKET_PAYMENT_CONFIRMED',
              entityType: 'Booking',
              entityId: booking.id,
              changes: {
                bookingReference: booking.bookingReference,
                amountKes,
                mpesaReceipt: receiptCode,
                source: 'MPESA_C2B',
                matchedBy: bookingReference
                  ? 'BillRefNumber'
                  : 'claimedReceiptCode',
              },
            },
          });
        }
      });
    } catch (err: unknown) {
      if (err instanceof ConflictException) {
        this.logger.warn(`C2B conflict on ${receiptCode}: ${err.message}`);
        return { ResultCode: 0, ResultDesc: 'Conflict ignored' };
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        this.logger.log(`Duplicate C2B receipt ignored: ${receiptCode}`);
        return { ResultCode: 0, ResultDesc: 'Duplicate receipt ignored' };
      }
      throw err;
    }

    if (!booking) {
      return { ResultCode: 0, ResultDesc: 'Ledger recorded (unknown booking)' };
    }

    if (mismatchReason) {
      this.logger.warn(
        `C2B mismatch on ${booking.bookingReference} (${receiptCode}): ${mismatchReason}`,
      );
      return { ResultCode: 0, ResultDesc: 'Mismatch recorded' };
    }

    if (shouldNotifyConfirmed) {
      await this.notifications
        .create({
          userId: booking.attendeeId,
          title: 'Tickets Confirmed',
          message: `Your payment for ${booking.event.title} (${booking.bookingReference}) is confirmed (Receipt: ${receiptCode}).`,
          type: 'TICKET_CONFIRMED',
          metadata: {
            bookingId: booking.id,
            bookingReference: booking.bookingReference,
            mpesaReceipt: receiptCode,
          },
        })
        .catch(() => undefined);
    }

    return { ResultCode: 0, ResultDesc: 'Success' };
  }
}