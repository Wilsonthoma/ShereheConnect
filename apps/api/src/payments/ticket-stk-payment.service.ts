import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentMethodApi,
  PaymentStatus,
  PaymentType,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BookingsService } from '../bookings/bookings.service';
import { DarajaService } from './daraja.service';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function maskPhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  return digits.length <= 6
    ? digits
    : `${digits.slice(0, 5)}***${digits.slice(-3)}`;
}

@Injectable()
export class TicketStkPaymentService {
  private readonly logger = new Logger(TicketStkPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly daraja: DarajaService,
    private readonly bookings: BookingsService,
    private readonly notifications: NotificationsService,
  ) {}

  async initiate(userId: string, bookingId: string, phoneNumber: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        attendeeId: true,
        bookingReference: true,
        amountDueKes: true,
        status: true,
        expiresAt: true,
        event: { select: { title: true } },
      },
    });
    if (!booking) throw new NotFoundException('Booking not found.');
    if (booking.attendeeId !== userId) {
      throw new ForbiddenException('You do not have access to this booking.');
    }
    if (
      (booking.status !== BookingStatus.PENDING &&
        booking.status !== BookingStatus.PENDING_VERIFICATION) ||
      booking.expiresAt <= new Date()
    ) {
      throw new BadRequestException(
        'This booking hold has expired or is no longer payable.',
      );
    }
    if (booking.amountDueKes <= 0) {
      throw new BadRequestException(
        'This booking has no remaining payment due.',
      );
    }

    const existing = await this.prisma.payment.findFirst({
      where: {
        bookingId,
        paymentType: PaymentType.TICKET_PAYMENT,
        method: PaymentMethodApi.MPESA_STK,
        status: PaymentStatus.PENDING,
        checkoutRequestId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        checkoutRequestId: true,
        merchantRequestId: true,
        amountKes: true,
        mpesaPhone: true,
      },
    });
    if (existing?.checkoutRequestId) {
      return {
        paymentId: existing.id,
        checkoutRequestId: existing.checkoutRequestId,
        merchantRequestId: existing.merchantRequestId,
        amountKes: existing.amountKes,
        customerMessage: 'A payment request is already in progress.',
        phoneNumber: existing.mpesaPhone,
      };
    }

    const formattedPhone = this.daraja.formatMsisdn(phoneNumber);
    const stkResponse = await this.daraja.initiateStkPush({
      phoneNumber: formattedPhone,
      amountKes: booking.amountDueKes,
      accountReference: booking.bookingReference,
      transactionDesc: `Tickets ${booking.bookingReference}`.slice(0, 100),
    });

    const payment = await this.prisma.payment.create({
      data: {
        bookingId,
        paymentType: PaymentType.TICKET_PAYMENT,
        method: PaymentMethodApi.MPESA_STK,
        amountKes: booking.amountDueKes,
        mpesaPhone: formattedPhone,
        billReference: booking.bookingReference,
        checkoutRequestId: stkResponse.CheckoutRequestID,
        merchantRequestId: stkResponse.MerchantRequestID,
        status: PaymentStatus.PENDING,
        rawCallbackPayload: {
          initiation: {
            bookingId,
            attendeeId: userId,
            initiatedAt: new Date().toISOString(),
          },
        },
      },
      select: { id: true },
    });

    await this.prisma.paymentEvent.create({
      data: {
        bookingId,
        paymentId: payment.id,
        eventType: 'TICKET_STK_INITIATED',
        source: 'STK_CALLBACK',
        amountKes: booking.amountDueKes,
        metadata: { checkoutRequestId: stkResponse.CheckoutRequestID },
      },
    });

    return {
      paymentId: payment.id,
      checkoutRequestId: stkResponse.CheckoutRequestID,
      merchantRequestId: stkResponse.MerchantRequestID,
      amountKes: booking.amountDueKes,
      customerMessage: stkResponse.CustomerMessage,
      phoneNumber: formattedPhone,
    };
  }

  async getStatus(
    userId: string,
    bookingId: string,
    checkoutRequestId: string,
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        bookingId,
        checkoutRequestId,
        paymentType: PaymentType.TICKET_PAYMENT,
      },
      include: { booking: { select: { attendeeId: true, status: true } } },
    });
    if (!payment) throw new NotFoundException('Payment request not found.');
    if (payment.booking?.attendeeId !== userId) {
      throw new ForbiddenException('You do not have access to this payment.');
    }
    return {
      paymentId: payment.id,
      checkoutRequestId: payment.checkoutRequestId,
      status: payment.status,
      amountKes: payment.amountKes,
      mpesaReceipt: payment.mpesaReceipt,
      failureReason: payment.failureReason,
      bookingStatus: payment.booking?.status ?? null,
      processedAt: payment.processedAt,
      updatedAt: payment.updatedAt,
    };
  }

  async handleStkCallback(payload: unknown, checkoutRequestId: string) {
    const envelope = isRecord(payload) ? payload : {};
    const body = isRecord(envelope.Body) ? envelope.Body : {};
    const callback = isRecord(body.stkCallback) ? body.stkCallback : {};
    const resultCode = Number(callback.ResultCode);
    const resultDesc =
      typeof callback.ResultDesc === 'string'
        ? callback.ResultDesc
        : 'Unknown M-Pesa result';
    const payment = await this.prisma.payment.findFirst({
      where: {
        checkoutRequestId,
        paymentType: PaymentType.TICKET_PAYMENT,
      },
    });
    if (!payment) {
      this.logger.warn(
        `Received an STK callback without a matching payment for checkout request ${checkoutRequestId}.`,
      );
      return {
        ResultCode: 0,
        ResultDesc: 'Accepted (untracked ticket request)',
      };
    }
    if (payment.status !== PaymentStatus.PENDING) {
      return { ResultCode: 0, ResultDesc: 'Already processed' };
    }

    const callbackJson = payload as Prisma.InputJsonValue;
    if (resultCode !== 0) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.FAILED,
            failureReason: resultDesc,
            rawCallbackPayload: callbackJson,
            processedAt: new Date(),
          },
        });
        if (updated.count) {
          if (payment.bookingId) {
            await this.bookings.failPendingBookingChange(
              payment.bookingId,
              tx,
              resultDesc,
            );
          }
          await tx.paymentEvent.create({
            data: {
              bookingId: payment.bookingId,
              paymentId: payment.id,
              eventType: 'TICKET_STK_FAILED',
              source: 'STK_CALLBACK',
              reason: resultDesc,
              metadata: { resultCode, checkoutRequestId },
            },
          });
        }
      });
      return { ResultCode: 0, ResultDesc: 'Failure recorded' };
    }

    const metadata = isRecord(callback.CallbackMetadata)
      ? callback.CallbackMetadata
      : {};
    const items = Array.isArray(metadata.Item) ? metadata.Item : [];
    const values = new Map<string, unknown>();
    for (const item of items) {
      if (isRecord(item) && typeof item.Name === 'string') {
        values.set(item.Name, item.Value);
      }
    }
    const amountKes = Number(values.get('Amount'));
    const receipt = String(values.get('MpesaReceiptNumber') ?? '')
      .trim()
      .toUpperCase();
    const phone = String(values.get('PhoneNumber') ?? payment.mpesaPhone ?? '');

    if (!receipt || !Number.isFinite(amountKes)) {
      throw new BadRequestException(
        'Successful ticket STK callback is missing payment details.',
      );
    }
    if (!payment.bookingId) {
      throw new BadRequestException(
        'Ticket payment is not associated with a booking.',
      );
    }

    const receiptOwner = await this.prisma.payment.findFirst({
      where: {
        mpesaReceipt: receipt,
        id: { not: payment.id },
      },
      select: { id: true },
    });
    if (receiptOwner) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.MISMATCHED,
            mpesaPhone: phone,
            failureReason:
              'M-Pesa receipt is already attached to another payment.',
            rawCallbackPayload: callbackJson,
            processedAt: new Date(),
          },
        });
        if (updated.count) {
          await this.bookings.failPendingBookingChange(
            payment.bookingId!,
            tx,
            'M-Pesa receipt is already attached to another payment.',
          );
          await tx.paymentEvent.create({
            data: {
              bookingId: payment.bookingId,
              paymentId: payment.id,
              eventType: 'TICKET_STK_RECEIPT_CONFLICT',
              source: 'STK_CALLBACK',
              receiptCode: receipt,
              amountKes: Math.round(amountKes),
              reason: 'M-Pesa receipt is already attached to another payment.',
            },
          });
        }
      });
      return { ResultCode: 0, ResultDesc: 'Receipt conflict recorded' };
    }

    if (Math.round(amountKes) !== payment.amountKes) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.MISMATCHED,
            mpesaReceipt: receipt,
            mpesaPhone: phone,
            failureReason: `Expected KES ${payment.amountKes}, received KES ${Math.round(amountKes)}`,
            rawCallbackPayload: callbackJson,
            processedAt: new Date(),
          },
        });
        if (updated.count) {
          await this.bookings.failPendingBookingChange(
            payment.bookingId!,
            tx,
            `Expected KES ${payment.amountKes}, received KES ${Math.round(amountKes)}`,
          );
          await tx.paymentEvent.create({
            data: {
              bookingId: payment.bookingId,
              paymentId: payment.id,
              eventType: 'TICKET_STK_AMOUNT_MISMATCH',
              source: 'STK_CALLBACK',
              receiptCode: receipt,
              amountKes: Math.round(amountKes),
              reason: `Expected KES ${payment.amountKes}, received KES ${Math.round(amountKes)}`,
            },
          });
        }
      });
      return { ResultCode: 0, ResultDesc: 'Amount mismatch logged' };
    }

    try {
      const allocationResult = await this.prisma.$transaction(async (tx) => {
        const previousLedger = await tx.mpesaLedgerTransaction.findUnique({
          where: { receiptCode: receipt },
          select: { claimedBookingId: true },
        });
        if (
          previousLedger?.claimedBookingId &&
          previousLedger.claimedBookingId !== payment.bookingId
        ) {
          await tx.payment.updateMany({
            where: { id: payment.id, status: PaymentStatus.PENDING },
            data: {
              status: PaymentStatus.MISMATCHED,
              mpesaReceipt: receipt,
              mpesaPhone: phone,
              failureReason:
                'M-Pesa receipt is already allocated to another booking.',
              rawCallbackPayload: callbackJson,
              processedAt: new Date(),
            },
          });
          await tx.paymentEvent.create({
            data: {
              bookingId: payment.bookingId,
              paymentId: payment.id,
              eventType: 'TICKET_STK_RECEIPT_CONFLICT',
              source: 'STK_CALLBACK',
              receiptCode: receipt,
              reason: 'M-Pesa receipt is already allocated to another booking.',
            },
          });
          await this.bookings.failPendingBookingChange(
            payment.bookingId!,
            tx,
            'M-Pesa receipt is already allocated to another booking.',
          );
          return 'receipt-conflict';
        }

        const claimed = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.SUCCESS,
            mpesaReceipt: receipt,
            mpesaPhone: phone,
            rawCallbackPayload: callbackJson,
            processedAt: new Date(),
          },
        });
        if (!claimed.count) return 'already-processed';

        await tx.mpesaLedgerTransaction.upsert({
          where: { receiptCode: receipt },
          update: {
            amountKes: Math.round(amountKes),
            status: MpesaLedgerStatus.ALLOCATED,
            claimedBookingId: payment.bookingId,
            accountRef: payment.billReference,
            rawPayload: callbackJson,
          },
          create: {
            receiptCode: receipt,
            amountKes: Math.round(amountKes),
            shortcode: 'STK',
            accountRef: payment.billReference,
            payerPhoneMasked: maskPhone(phone),
            transactionAt: new Date(),
            rawPayload: callbackJson,
            status: MpesaLedgerStatus.ALLOCATED,
            claimedBookingId: payment.bookingId,
          },
        });
        await tx.booking.update({
          where: { id: payment.bookingId! },
          data: {
            claimedReceiptCode: receipt,
            settlementStatus: 'UNSETTLED',
            verificationNote: 'Confirmed via central M-Pesa STK callback.',
          },
        });
        const lateChangePayment =
          await this.bookings.creditLateBookingChangePayment(
            payment.bookingId!,
            Math.round(amountKes),
            tx,
          );
        if (!lateChangePayment) {
          await this.bookings.confirmBookingPayment(payment.bookingId!, tx);
        }
        await tx.paymentEvent.create({
          data: {
            bookingId: payment.bookingId,
            paymentId: payment.id,
            eventType: 'TICKET_STK_CONFIRMED',
            source: 'STK_CALLBACK',
            receiptCode: receipt,
            amountKes: Math.round(amountKes),
            metadata: { checkoutRequestId },
          },
        });
        return lateChangePayment ? 'credited-late-transfer' : 'allocated';
      });
      if (allocationResult === 'credited-late-transfer') {
        const booking = await this.prisma.booking.findUnique({
          where: { id: payment.bookingId },
          select: { attendeeId: true },
        });
        if (booking) {
          await this.notifications.create({
            userId: booking.attendeeId,
            type: 'PAYMENT_CREDITED_TO_PROMO',
            title: 'Payment credited to promo balance',
            message: `Your event-change payment of KES ${Math.round(amountKes)} arrived after the hold expired and was added to your non-refundable promo balance.`,
            metadata: { bookingId: payment.bookingId },
          });
        }
        return {
          ResultCode: 0,
          ResultDesc: 'Late event-change payment credited to promo balance',
        };
      }
      if (allocationResult !== 'allocated') {
        return {
          ResultCode: 0,
          ResultDesc:
            allocationResult === 'receipt-conflict'
              ? 'Receipt conflict recorded'
              : 'Already processed',
        };
      }
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return { ResultCode: 0, ResultDesc: 'Duplicate receipt ignored' };
      }
      this.logger.error(
        `Ticket STK callback processing failed: ${String(error)}`,
      );
      throw error;
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: payment.bookingId },
      select: { attendeeId: true },
    });
    if (booking) {
      await this.notifications
        .create({
          userId: booking.attendeeId,
          title: 'Payment confirmed',
          message: `Your payment of KES ${Math.round(amountKes)} was confirmed. Your e-tickets are ready.`,
          type: 'PAYMENT_CONFIRMED',
          metadata: { bookingId: payment.bookingId, mpesaReceipt: receipt },
        })
        .catch((error: unknown) => {
          this.logger.warn(
            `Could not notify ticket attendee: ${String(error)}`,
          );
        });
    }

    return { ResultCode: 0, ResultDesc: 'Success' };
  }
}
