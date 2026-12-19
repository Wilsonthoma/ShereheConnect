import {
  BadRequestException,
  ConflictException,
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
import {
  DarajaService,
  StkPushOutcomeUnknownError,
  type StkPushResponse,
} from './daraja.service';

const STK_PROMPT_WINDOW_SECONDS = 60;
const STK_TIMEOUT_REASON_PREFIX = 'M-Pesa STK prompt window';
const UNCONFIRMED_PROMPT_MESSAGE =
  'M-Pesa has not confirmed this payment request. Do not send another prompt or pay again until its status is verified.';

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

  async findPaymentByCheckoutRequestId(checkoutRequestId: string) {
    return this.prisma.payment.findFirst({
      where: {
        checkoutRequestId,
        paymentType: PaymentType.TICKET_PAYMENT,
      },
      select: { id: true, bookingId: true, status: true },
    });
  }

  private isPromptWindowExpired(createdAt: Date, now: Date): boolean {
    return now.getTime() - createdAt.getTime() >= STK_PROMPT_WINDOW_SECONDS * 1000;
  }

  private async expireStalePromptIfDue(
    payment: {
      id: string;
      bookingId: string | null;
      status: PaymentStatus;
      createdAt: Date;
      failureReason?: string | null;
    },
    now: Date,
    tx?: Prisma.TransactionClient,
  ): Promise<PaymentStatus> {
    const legacyTimedOutFailure =
      payment.status === PaymentStatus.FAILED &&
      payment.failureReason?.startsWith(STK_TIMEOUT_REASON_PREFIX);
    const promptExpired =
      payment.status === PaymentStatus.PENDING &&
      this.isPromptWindowExpired(payment.createdAt, now);
    if (!legacyTimedOutFailure && !promptExpired) {
      return payment.status;
    }

    const reason = `${STK_TIMEOUT_REASON_PREFIX} (${STK_PROMPT_WINDOW_SECONDS}s) expired; awaiting provider confirmation`;
    const transition = async (client: Prisma.TransactionClient) => {
      const updated = await client.payment.updateMany({
        where: {
          id: payment.id,
          OR: [
            { status: PaymentStatus.PENDING },
            {
              status: PaymentStatus.FAILED,
              failureReason: { startsWith: STK_TIMEOUT_REASON_PREFIX },
            },
          ],
        },
        data: {
          status: PaymentStatus.PENDING_REVIEW,
          failureReason: reason,
          processedAt: null,
        },
      });
      if (updated.count) {
        await client.paymentEvent.create({
          data: {
            bookingId: payment.bookingId,
            paymentId: payment.id,
            eventType: 'TICKET_STK_PENDING_REVIEW',
            source: 'STK_CALLBACK',
            reason,
            metadata: { promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS },
          },
        });
        return PaymentStatus.PENDING_REVIEW;
      }

      const latest = await client.payment.findUnique({
        where: { id: payment.id },
        select: { status: true },
      });
      return latest?.status ?? payment.status;
    };
    return tx ? transition(tx) : this.prisma.$transaction(transition);
  }

  async initiate(userId: string, bookingId: string, phoneNumber: string) {
    const now = new Date();
    const formattedPhone = this.daraja.formatMsisdn(phoneNumber);
    const reservation = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        WITH booking_lock AS MATERIALIZED (
          SELECT pg_advisory_xact_lock(hashtextextended(${bookingId}, 0))
        )
        SELECT 1::int AS locked FROM booking_lock
      `;
      const booking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: {
          id: true,
          attendeeId: true,
          bookingReference: true,
          amountDueKes: true,
          status: true,
          expiresAt: true,
        },
      });
      if (!booking) throw new NotFoundException('Booking not found.');
      if (booking.attendeeId !== userId) {
        throw new ForbiddenException('You do not have access to this booking.');
      }
      if (
        (booking.status !== BookingStatus.PENDING &&
          booking.status !== BookingStatus.PENDING_VERIFICATION) ||
        booking.expiresAt <= now
      ) {
        throw new BadRequestException(
          'This 5-minute booking reservation has expired or is no longer payable.',
        );
      }
      if (booking.amountDueKes <= 0) {
        throw new BadRequestException(
          'This booking has no remaining payment due.',
        );
      }

      const unresolved = await tx.payment.findFirst({
        where: {
          bookingId,
          paymentType: PaymentType.TICKET_PAYMENT,
          method: PaymentMethodApi.MPESA_STK,
          OR: [
            {
              status: {
                in: [PaymentStatus.PENDING, PaymentStatus.PENDING_REVIEW],
              },
            },
            {
              status: PaymentStatus.FAILED,
              failureReason: { startsWith: STK_TIMEOUT_REASON_PREFIX },
            },
          ],
        },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          bookingId: true,
          status: true,
          createdAt: true,
          failureReason: true,
          checkoutRequestId: true,
          merchantRequestId: true,
          amountKes: true,
          mpesaPhone: true,
        },
      });
      if (unresolved) {
        const currentStatus = await this.expireStalePromptIfDue(
          unresolved,
          now,
          tx,
        );
        if (
          currentStatus === PaymentStatus.PENDING ||
          currentStatus === PaymentStatus.PENDING_REVIEW
        ) {
          if (
            currentStatus === PaymentStatus.PENDING &&
            !unresolved.checkoutRequestId
          ) {
            throw new ConflictException(
              'An M-Pesa prompt is being created. Wait for its status; do not request another prompt.',
            );
          }
          return {
            kind: 'existing' as const,
            response: {
              paymentId: unresolved.id,
              checkoutRequestId: unresolved.checkoutRequestId,
              merchantRequestId: unresolved.merchantRequestId,
              amountKes: unresolved.amountKes,
              customerMessage:
                currentStatus === PaymentStatus.PENDING_REVIEW
                  ? UNCONFIRMED_PROMPT_MESSAGE
                  : 'A payment request is already in progress.',
              phoneNumber: unresolved.mpesaPhone,
              status: currentStatus,
              promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
              reservationExpiresAt: booking.expiresAt,
            },
          };
        }
      }

      const settled = await tx.payment.findFirst({
        where: {
          bookingId,
          paymentType: PaymentType.TICKET_PAYMENT,
          method: PaymentMethodApi.MPESA_STK,
          status: { in: [PaymentStatus.SUCCESS, PaymentStatus.MISMATCHED] },
        },
        orderBy: { createdAt: 'desc' },
        select: { status: true },
      });
      if (settled?.status === PaymentStatus.MISMATCHED) {
        throw new ConflictException(
          'A previous M-Pesa payment needs manual verification. Do not pay again.',
        );
      }
      if (settled?.status === PaymentStatus.SUCCESS) {
        throw new ConflictException(
          'A payment has already been recorded for this booking. Refresh its status before paying again.',
        );
      }

      const payment = await tx.payment.create({
        data: {
          bookingId,
          paymentType: PaymentType.TICKET_PAYMENT,
          method: PaymentMethodApi.MPESA_STK,
          amountKes: booking.amountDueKes,
          mpesaPhone: formattedPhone,
          billReference: booking.bookingReference,
          status: PaymentStatus.PENDING,
          rawCallbackPayload: {
            initiation: {
              bookingId,
              attendeeId: userId,
              initiatedAt: now.toISOString(),
              promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
              reservationExpiresAt: booking.expiresAt.toISOString(),
            },
          },
        },
        select: { id: true },
      });

      await tx.paymentEvent.create({
        data: {
          bookingId,
          paymentId: payment.id,
          eventType: 'TICKET_STK_INITIATING',
          source: 'STK_CALLBACK',
          amountKes: booking.amountDueKes,
          metadata: { promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS },
        },
      });

      return {
        kind: 'reserved' as const,
        paymentId: payment.id,
        amountKes: booking.amountDueKes,
        bookingReference: booking.bookingReference,
        reservationExpiresAt: booking.expiresAt,
      };
    });

    if (reservation.kind === 'existing') return reservation.response;

    let stkResponse: StkPushResponse;
    try {
      stkResponse = await this.daraja.initiateStkPush({
        phoneNumber: formattedPhone,
        amountKes: reservation.amountKes,
        accountReference: reservation.bookingReference,
        transactionDesc: `Tickets ${reservation.bookingReference}`.slice(
          0,
          100,
        ),
      });
    } catch (error) {
      if (error instanceof StkPushOutcomeUnknownError) {
        this.logger.error(
          `Could not confirm ticket STK initiation for booking ${bookingId}: ${String(error)}`,
        );
        await this.prisma.$transaction(async (tx) => {
          const updated = await tx.payment.updateMany({
            where: {
              id: reservation.paymentId,
              status: PaymentStatus.PENDING,
              checkoutRequestId: null,
            },
            data: {
              status: PaymentStatus.PENDING_REVIEW,
              failureReason: UNCONFIRMED_PROMPT_MESSAGE,
              processedAt: null,
            },
          });
          if (updated.count) {
            await tx.paymentEvent.create({
              data: {
                bookingId,
                paymentId: reservation.paymentId,
                eventType: 'TICKET_STK_INITIATION_UNCONFIRMED',
                source: 'STK_CALLBACK',
                amountKes: reservation.amountKes,
                reason: UNCONFIRMED_PROMPT_MESSAGE,
              },
            });
          }
        });
        return {
          paymentId: reservation.paymentId,
          checkoutRequestId: null,
          merchantRequestId: null,
          amountKes: reservation.amountKes,
          customerMessage: UNCONFIRMED_PROMPT_MESSAGE,
          phoneNumber: formattedPhone,
          status: PaymentStatus.PENDING_REVIEW,
          promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
          reservationExpiresAt: reservation.reservationExpiresAt,
        };
      }

      await this.prisma.$transaction(async (tx) => {
        const rejected = await tx.payment.updateMany({
          where: {
            id: reservation.paymentId,
            status: {
              in: [PaymentStatus.PENDING, PaymentStatus.PENDING_REVIEW],
            },
            checkoutRequestId: null,
          },
          data: {
            status: PaymentStatus.FAILED,
            failureReason:
              error instanceof Error ? error.message : String(error),
            processedAt: new Date(),
          },
        });
        if (rejected.count) {
          await tx.paymentEvent.create({
            data: {
              bookingId,
              paymentId: reservation.paymentId,
              eventType: 'TICKET_STK_INITIATION_REJECTED',
              source: 'STK_CALLBACK',
              amountKes: reservation.amountKes,
              reason: error instanceof Error ? error.message : String(error),
            },
          });
        }
      });
      throw error;
    }

    const linkedPayment = await this.prisma.$transaction(async (tx) => {
      const linked = await tx.payment.updateMany({
        where: {
          id: reservation.paymentId,
          status: { in: [PaymentStatus.PENDING, PaymentStatus.PENDING_REVIEW] },
          checkoutRequestId: null,
        },
        data: {
          checkoutRequestId: stkResponse.CheckoutRequestID,
          merchantRequestId: stkResponse.MerchantRequestID,
        },
      });
      if (!linked.count) {
        throw new ConflictException(
          'The M-Pesa prompt could not be linked to its payment attempt. Contact support before paying again.',
        );
      }
      await tx.paymentEvent.create({
        data: {
          bookingId,
          paymentId: reservation.paymentId,
          eventType: 'TICKET_STK_INITIATED',
          source: 'STK_CALLBACK',
          amountKes: reservation.amountKes,
          metadata: {
            checkoutRequestId: stkResponse.CheckoutRequestID,
            promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
          },
        },
      });
      return tx.payment.findUnique({
        where: { id: reservation.paymentId },
        select: { status: true },
      });
    });

    if (!linkedPayment) {
      throw new NotFoundException(
        'Payment attempt not found after initiation.',
      );
    }
    return {
      paymentId: reservation.paymentId,
      checkoutRequestId: stkResponse.CheckoutRequestID,
      merchantRequestId: stkResponse.MerchantRequestID,
      amountKes: reservation.amountKes,
      customerMessage:
        linkedPayment.status === PaymentStatus.PENDING_REVIEW
          ? UNCONFIRMED_PROMPT_MESSAGE
          : stkResponse.CustomerMessage,
      phoneNumber: formattedPhone,
      status: linkedPayment.status,
      promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
      reservationExpiresAt: reservation.reservationExpiresAt,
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
      include: {
        booking: {
          select: {
            attendeeId: true,
            status: true,
            amountDueKes: true,
            expiresAt: true,
          },
        },
      },
    });
    if (!payment) throw new NotFoundException('Payment request not found.');
    if (payment.booking?.attendeeId !== userId) {
      throw new ForbiddenException('You do not have access to this payment.');
    }

    const now = new Date();
    const effectiveStatus = await this.expireStalePromptIfDue(payment, now);
    const failureReason =
      effectiveStatus === PaymentStatus.PENDING_REVIEW
        ? null
        : effectiveStatus === PaymentStatus.FAILED && !payment.failureReason
          ? 'M-Pesa STK prompt failed'
          : payment.failureReason;

    const canRetryPayment = Boolean(
      payment.booking &&
      payment.booking.status === BookingStatus.PENDING &&
      payment.booking.amountDueKes > 0 &&
      payment.booking.expiresAt > now &&
      effectiveStatus === PaymentStatus.FAILED,
    );

    return {
      paymentId: payment.id,
      checkoutRequestId: payment.checkoutRequestId,
      status: effectiveStatus,
      amountKes: payment.amountKes,
      mpesaReceipt: payment.mpesaReceipt,
      failureReason,
      bookingStatus: payment.booking?.status ?? null,
      reservationExpiresAt: payment.booking?.expiresAt ?? null,
      canRetryPayment,
      promptWindowSeconds: STK_PROMPT_WINDOW_SECONDS,
      processedAt: payment.processedAt,
      updatedAt: payment.updatedAt,
    };
  }

  async handleStkCallback(payload: unknown, checkoutRequestId: string) {
    const envelope = isRecord(payload) ? payload : {};
    const body = isRecord(envelope.Body) ? envelope.Body : {};
    const callback = isRecord(body.stkCallback) ? body.stkCallback : {};
    if (
      typeof callback.CheckoutRequestID !== 'string' ||
      callback.CheckoutRequestID !== checkoutRequestId
    ) {
      throw new BadRequestException(
        'STK callback checkout request does not match the payment.',
      );
    }

    const resultCode = Number(callback.ResultCode);
    const resultDesc =
      typeof callback.ResultDesc === 'string'
        ? callback.ResultDesc
        : 'Unknown M-Pesa result';

    this.logger.log(
      `Received ticket STK callback for ${checkoutRequestId} (ResultCode=${resultCode}, ResultDesc=${resultDesc})`,
    );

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

    const legacyTimedOutFailure =
      payment.status === PaymentStatus.FAILED &&
      payment.failureReason?.startsWith(STK_TIMEOUT_REASON_PREFIX);
    if (
      payment.status !== PaymentStatus.PENDING &&
      payment.status !== PaymentStatus.PENDING_REVIEW &&
      !legacyTimedOutFailure
    ) {
      return { ResultCode: 0, ResultDesc: 'Already processed' };
    }

    const callbackPaymentStatusWhere = {
      id: payment.id,
      OR: [
        {
          status: {
            in: [PaymentStatus.PENDING, PaymentStatus.PENDING_REVIEW],
          },
        },
        {
          status: PaymentStatus.FAILED,
          failureReason: { startsWith: STK_TIMEOUT_REASON_PREFIX },
        },
      ],
    };
    const callbackJson = payload as Prisma.InputJsonValue;

    if (resultCode !== 0) {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.payment.updateMany({
          where: callbackPaymentStatusWhere,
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

    if (!payment.bookingId) {
      throw new BadRequestException(
        'Ticket payment is not associated with a booking.',
      );
    }

    if (!receipt || !Number.isFinite(amountKes)) {
      await this.prisma.$transaction(async (tx) => {
        await tx.payment.updateMany({
          where: callbackPaymentStatusWhere,
          data: {
            status: PaymentStatus.MISMATCHED,
            mpesaPhone: phone || null,
            failureReason:
              'Successful STK callback was missing MpesaReceiptNumber or Amount.',
            rawCallbackPayload: callbackJson,
            processedAt: new Date(),
          },
        });
        await tx.paymentEvent.create({
          data: {
            bookingId: payment.bookingId,
            paymentId: payment.id,
            eventType: 'TICKET_STK_CALLBACK_INCOMPLETE',
            source: 'STK_CALLBACK',
            reason:
              'Successful STK callback was missing MpesaReceiptNumber or Amount.',
            metadata: { checkoutRequestId },
          },
        });
      });
      return { ResultCode: 0, ResultDesc: 'Incomplete metadata recorded' };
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
          where: callbackPaymentStatusWhere,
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
          where: callbackPaymentStatusWhere,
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
            where: callbackPaymentStatusWhere,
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
          where: callbackPaymentStatusWhere,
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
        void this.prisma.booking
          .findUnique({
            where: { id: payment.bookingId },
            select: { attendeeId: true },
          })
          .then((booking) =>
            booking
              ? this.notifications.create({
                  userId: booking.attendeeId,
                  type: 'PAYMENT_CREDITED_TO_PROMO',
                  title: 'Payment credited to promo balance',
                  message: `Your event-change payment of KES ${Math.round(amountKes)} arrived after the hold expired and was added to your non-refundable promo balance.`,
                  metadata: { bookingId: payment.bookingId },
                })
              : undefined,
          )
          .catch((error: unknown) => {
            this.logger.warn(
              `Could not notify late ticket payment attendee: ${String(error)}`,
            );
          });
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

    void this.prisma.booking
      .findUnique({
        where: { id: payment.bookingId },
        select: { attendeeId: true },
      })
      .then((booking) =>
        booking
          ? this.notifications.create({
              userId: booking.attendeeId,
              title: 'Payment confirmed',
              message: `Your payment of KES ${Math.round(amountKes)} was confirmed. Your e-tickets are ready.`,
              type: 'PAYMENT_CONFIRMED',
              metadata: { bookingId: payment.bookingId, mpesaReceipt: receipt },
            })
          : undefined,
      )
      .catch((error: unknown) => {
        this.logger.warn(`Could not notify ticket attendee: ${String(error)}`);
      });

    return { ResultCode: 0, ResultDesc: 'Success' };
  }
}