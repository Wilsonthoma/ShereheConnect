import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentClaimStatus,
  PaymentMethodApi,
  PaymentStatus,
  PaymentType,
  Prisma,
} from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { C2bInboundService } from './c2b-inbound.service';

interface AllocateLedgerDto {
  bookingId?: string;
  bookingReference?: string;
  note?: string;
}

interface DisputeLedgerDto {
  reason?: string;
}

interface AuthenticatedRequest {
  user: {
    id: string;
    role?: string;
  };
}

@UseGuards(JwtAuthGuard)
@Controller('payments/reconciliation')
export class PaymentsReconciliationController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingsService: BookingsService,
    private readonly notifications: NotificationsService,
    private readonly c2bInbound: C2bInboundService,
  ) {}

  private assertStaffOrAdmin(req: AuthenticatedRequest): void {
    const role = (req.user?.role ?? '').toUpperCase();
    if (!['ADMIN', 'SUPER_ADMIN', 'FINANCE_ADMIN', 'STAFF'].includes(role)) {
      throw new ConflictException(
        'Insufficient privileges for payment reconciliation operations',
      );
    }
  }

  @Get('ledger')
  async listLedger(
    @Req() req: AuthenticatedRequest,
    @Query('status') status?: string,
    @Query('q') query?: string,
    @Query('limit') limitRaw?: string,
  ) {
    this.assertStaffOrAdmin(req);

    const parsedLimit = Number.parseInt(limitRaw ?? '50', 10);
    const take = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 200)
      : 50;

    const normalizedStatus = status?.trim().toUpperCase();
    const validStatus =
      normalizedStatus &&
      Object.values(MpesaLedgerStatus).includes(
        normalizedStatus as MpesaLedgerStatus,
      )
        ? (normalizedStatus as MpesaLedgerStatus)
        : undefined;

    const trimmedQuery = query?.trim();
    const where: Prisma.MpesaLedgerTransactionWhereInput = {
      ...(validStatus ? { status: validStatus } : {}),
      ...(trimmedQuery
        ? {
            OR: [
              { receiptCode: { contains: trimmedQuery, mode: 'insensitive' } },
              { accountRef: { contains: trimmedQuery, mode: 'insensitive' } },
              { shortcode: { contains: trimmedQuery, mode: 'insensitive' } },
              {
                payerPhoneMasked: {
                  contains: trimmedQuery,
                  mode: 'insensitive',
                },
              },
            ],
          }
        : {}),
    };

    const items = await this.prisma.mpesaLedgerTransaction.findMany({
      where,
      orderBy: { transactionAt: 'desc' },
      take,
      include: {
        claimedBooking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            totalAmountKes: true,
            amountDueKes: true,
            event: { select: { id: true, title: true } },
          },
        },
        claims: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            bookingId: true,
            receiptCode: true,
            status: true,
            mismatchReason: true,
            createdAt: true,
          },
        },
      },
    });

    return { count: items.length, items };
  }

  @Get('claims')
  async listClaims(
    @Req() req: AuthenticatedRequest,
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
  ) {
    this.assertStaffOrAdmin(req);

    const parsedLimit = Number.parseInt(limitRaw ?? '50', 10);
    const take = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 200)
      : 50;

    const normalizedStatus = status?.trim().toUpperCase();
    const validStatus =
      normalizedStatus &&
      Object.values(PaymentClaimStatus).includes(
        normalizedStatus as PaymentClaimStatus,
      )
        ? (normalizedStatus as PaymentClaimStatus)
        : undefined;

    const items = await this.prisma.paymentClaim.findMany({
      where: validStatus ? { status: validStatus } : undefined,
      orderBy: { createdAt: 'desc' },
      take,
      include: {
        booking: {
          select: {
            id: true,
            bookingReference: true,
            status: true,
            totalAmountKes: true,
            amountDueKes: true,
            claimedReceiptCode: true,
          },
        },
        ledgerTx: {
          select: {
            id: true,
            receiptCode: true,
            amountKes: true,
            status: true,
            transactionAt: true,
          },
        },
      },
    });

    return { count: items.length, items };
  }

  @Post('ledger/:id/allocate')
  async allocateLedgerTransaction(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) ledgerId: string,
    @Body() body: AllocateLedgerDto,
  ) {
    this.assertStaffOrAdmin(req);

    const bookingIdInput = body.bookingId?.trim();
    const bookingRefInput = body.bookingReference?.trim().toUpperCase();

    if (!bookingIdInput && !bookingRefInput) {
      throw new BadRequestException(
        'Provide either bookingId or bookingReference to allocate this ledger transaction',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const ledgerTx = await tx.mpesaLedgerTransaction.findUnique({
        where: { id: ledgerId },
      });

      if (!ledgerTx) {
        throw new NotFoundException('M-Pesa ledger transaction not found');
      }

      if (
        ledgerTx.claimedBookingId &&
        bookingIdInput &&
        ledgerTx.claimedBookingId !== bookingIdInput
      ) {
        throw new ConflictException(
          `Receipt ${ledgerTx.receiptCode} is already allocated to another booking`,
        );
      }

      const booking = await tx.booking.findFirst({
        where: bookingIdInput
          ? { id: bookingIdInput }
          : {
              bookingReference: {
                equals: bookingRefInput,
                mode: 'insensitive',
              },
            },
        select: {
          id: true,
          bookingReference: true,
          attendeeId: true,
          totalAmountKes: true,
          amountDueKes: true,
          status: true,
          event: { select: { id: true, title: true } },
        },
      });

      if (!booking) {
        throw new NotFoundException('Target booking not found');
      }

      if (
        booking.status === BookingStatus.CANCELLED ||
        booking.status === BookingStatus.EXPIRED
      ) {
        throw new ConflictException(
          `Cannot allocate payment to ${booking.status} booking ${booking.bookingReference}`,
        );
      }

      const amountKes =
        ledgerTx.amountKes > 0 ? ledgerTx.amountKes : booking.amountDueKes;
      const now = new Date();

      await tx.mpesaLedgerTransaction.update({
        where: { id: ledgerTx.id },
        data: {
          claimedBookingId: booking.id,
          status: MpesaLedgerStatus.ALLOCATED,
        },
      });

      const existingClaim = await tx.paymentClaim.findFirst({
        where: {
          OR: [
            { ledgerTxId: ledgerTx.id },
            { bookingId: booking.id, receiptCode: ledgerTx.receiptCode },
          ],
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existingClaim) {
        await tx.paymentClaim.update({
          where: { id: existingClaim.id },
          data: {
            bookingId: booking.id,
            ledgerTxId: ledgerTx.id,
            receiptCode: ledgerTx.receiptCode,
            status: PaymentClaimStatus.VERIFIED,
            mismatchReason: null,
          },
        });
      } else {
        await tx.paymentClaim.create({
          data: {
            bookingId: booking.id,
            userId: booking.attendeeId,
            ledgerTxId: ledgerTx.id,
            receiptCode: ledgerTx.receiptCode,
            smsSha256: `manual:${ledgerTx.receiptCode}:${ledgerTx.id}`,
            status: PaymentClaimStatus.VERIFIED,
          },
        });
      }

      await tx.payment.upsert({
        where: { mpesaReceipt: ledgerTx.receiptCode },
        update: {
          booking: { connect: { id: booking.id } },
          amountKes,
          status: PaymentStatus.SUCCESS,
          processedAt: now,
        },
        create: {
          bookingId: booking.id,
          paymentType: PaymentType.TICKET_PAYMENT,
          method: PaymentMethodApi.MPESA_C2B,
          amountKes,
          mpesaReceipt: ledgerTx.receiptCode,
          mpesaPhone: ledgerTx.payerPhoneMasked,
          billReference: ledgerTx.accountRef ?? booking.bookingReference,
          status: PaymentStatus.SUCCESS,
          processedAt: now,
        },
      });

      await tx.booking.update({
        where: { id: booking.id },
        data: {
          claimedReceiptCode: ledgerTx.receiptCode,
          verificationNote:
            body.note?.trim() ||
            `Manually reconciled by ${req.user.id} from ledger ${ledgerTx.receiptCode}.`,
        },
      });

      await this.bookingsService.confirmBookingPayment(booking.id, tx);

      return {
        ledgerTxId: ledgerTx.id,
        receiptCode: ledgerTx.receiptCode,
        bookingId: booking.id,
        bookingReference: booking.bookingReference,
        attendeeId: booking.attendeeId,
        eventTitle: booking.event.title,
      };
    });

    try {
      await this.notifications.create({
        userId: result.attendeeId,
        type: 'PAYMENT_CONFIRMED',
        title: 'M-Pesa Payment Confirmed',
        message: `Your payment for ${result.eventTitle} (${result.bookingReference}) has been reconciled (Receipt: ${result.receiptCode}).`,
        metadata: {
          bookingId: result.bookingId,
          bookingReference: result.bookingReference,
          receiptCode: result.receiptCode,
        },
      });
    } catch {
      // Non-blocking notification failure
    }

    return {
      status: 'ALLOCATED',
      ...result,
    };
  }

  @Post('ledger/:id/dispute')
  async disputeLedgerTransaction(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) ledgerId: string,
    @Body() body: DisputeLedgerDto,
  ) {
    this.assertStaffOrAdmin(req);

    const reason =
      body.reason?.trim() || 'Marked disputed during manual reconciliation';

    const updated = await this.prisma.$transaction(async (tx) => {
      const ledgerTx = await tx.mpesaLedgerTransaction.findUnique({
        where: { id: ledgerId },
      });
      if (!ledgerTx) {
        throw new NotFoundException('M-Pesa ledger transaction not found');
      }

      const txRecord = await tx.mpesaLedgerTransaction.update({
        where: { id: ledgerId },
        data: { status: MpesaLedgerStatus.DISPUTED },
      });

      await tx.paymentClaim.updateMany({
        where: {
          ledgerTxId: ledgerId,
          status: {
            in: [
              PaymentClaimStatus.PENDING_REVIEW,
              PaymentClaimStatus.VERIFIED,
            ],
          },
        },
        data: {
          status: PaymentClaimStatus.REJECTED,
          mismatchReason: reason,
        },
      });

      return txRecord;
    });

    return {
      status: 'DISPUTED',
      ledgerTxId: updated.id,
      receiptCode: updated.receiptCode,
      reason,
    };
  }

  @Post('claims/:id/reprocess')
  async reprocessClaim(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) claimId: string,
  ) {
    this.assertStaffOrAdmin(req);

    const claim = await this.prisma.paymentClaim.findUnique({
      where: { id: claimId },
      include: {
        ledgerTx: true,
        booking: { select: { bookingReference: true } },
      },
    });

    if (!claim) {
      throw new NotFoundException('Payment claim not found');
    }

    const receiptCode = claim.ledgerTx?.receiptCode ?? claim.receiptCode;
    const billRef =
      claim.ledgerTx?.accountRef ??
      claim.booking?.bookingReference ??
      undefined;
    const amountKes = claim.ledgerTx?.amountKes ?? undefined;
    const shortcode = claim.ledgerTx?.shortcode ?? undefined;

    return this.c2bInbound.handleConfirmation({
      TransID: receiptCode,
      BillRefNumber: billRef,
      TransAmount: amountKes,
      BusinessShortCode: shortcode,
    });
  }
}
