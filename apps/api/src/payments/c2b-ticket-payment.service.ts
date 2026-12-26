import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  PaymentMethodApi,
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
  MSISDN?: string;
  [key: string]: unknown;
}

@Injectable()
export class C2bTicketPaymentService {
  private readonly logger = new Logger(C2bTicketPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingsService: BookingsService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  async handleC2bConfirmation(
    payload: C2bCallbackPayload,
    callbackSecret?: string,
  ) {
    const expectedSecret = this.config.get<string>('MPESA_CALLBACK_SECRET');
    if (expectedSecret && callbackSecret !== expectedSecret) {
      throw new UnauthorizedException('Invalid callback signature.');
    }

    const mpesaReceipt = String(payload?.TransID ?? '').trim();
    const bookingReference = String(payload?.BillRefNumber ?? '').trim();
    const amountKes = Math.round(Number(payload?.TransAmount ?? 0));
    const mpesaPhone = String(payload?.MSISDN ?? '').trim() || null;

    if (!mpesaReceipt) {
      throw new BadRequestException('Missing M-Pesa receipt number (TransID).');
    }
    if (!bookingReference) {
      return { ResultCode: 0, ResultDesc: 'Accepted (missing booking reference)' };
    }

    const booking = await this.prisma.booking.findUnique({
      where: { bookingReference },
      select: {
        id: true,
        bookingReference: true,
        attendeeId: true,
        totalAmountKes: true,
        status: true,
        expiresAt: true,
        event: { select: { id: true, title: true } },
      },
    });
    if (!booking) {
      return { ResultCode: 0, ResultDesc: 'Accepted (unknown booking)' };
    }

    const now = new Date();
    let mismatchReason: string | null = null;
    if (
      booking.status !== BookingStatus.PENDING &&
      booking.status !== BookingStatus.PAYMENT_RECEIVED
    ) {
      mismatchReason = `Booking not in confirmable hold state (${booking.status})`;
    } else if (booking.expiresAt <= now) {
      mismatchReason = 'Booking hold expired before payment confirmation';
    } else if (amountKes < booking.totalAmountKes) {
      mismatchReason = `Expected KES ${booking.totalAmountKes}, received KES ${amountKes}`;
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.create({
          data: {
            bookingId: booking.id,
            paymentType: PaymentType.TICKET_PAYMENT,
            method: PaymentMethodApi.MPESA_C2B,
            amountKes,
            mpesaReceipt,
            mpesaPhone,
            billReference: bookingReference,
            status: mismatchReason ? PaymentStatus.MISMATCHED : PaymentStatus.SUCCESS,
            failureReason: mismatchReason ?? undefined,
            rawCallbackPayload: payload as Prisma.InputJsonValue,
            processedAt: now,
          },
        });

        if (!mismatchReason) {
          await this.bookingsService.confirmBookingPayment(booking.id, tx);

          await tx.auditLog.create({
            data: {
              userId: booking.attendeeId,
              action: 'TICKET_PAYMENT_CONFIRMED',
              entityType: 'Booking',
              entityId: booking.id,
              changes: {
                bookingReference: booking.bookingReference,
                amountKes,
                mpesaReceipt,
              },
            },
          });
        }
      });
    } catch (err: unknown) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        this.logger.log(`Duplicate C2B receipt ignored: ${mpesaReceipt}`);
        return { ResultCode: 0, ResultDesc: 'Duplicate receipt ignored' };
      }
      throw err;
    }

    if (mismatchReason) {
      this.logger.warn(
        `C2B mismatch on ${booking.bookingReference} (${mpesaReceipt}): ${mismatchReason}`,
      );
      return { ResultCode: 0, ResultDesc: 'Mismatch recorded' };
    }

    await this.notifications
      .create({
        userId: booking.attendeeId,
        title: 'Tickets Confirmed',
        message: `Your payment for ${booking.event.title} (${booking.bookingReference}) is confirmed (Receipt: ${mpesaReceipt}).`,
        type: 'TICKET_CONFIRMED',
        metadata: {
          bookingId: booking.id,
          bookingReference: booking.bookingReference,
          mpesaReceipt,
        },
      })
      .catch(() => undefined);

    return { ResultCode: 0, ResultDesc: 'Success' };
  }
}