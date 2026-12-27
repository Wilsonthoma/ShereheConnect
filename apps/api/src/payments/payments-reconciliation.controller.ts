import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { MpesaLedgerStatus, PaymentClaimStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

@Controller('payments/reconciliation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class PaymentsReconciliationController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookingsService: BookingsService,
  ) {}

  @Get('disputes')
  listDisputes() {
    return this.prisma.mpesaLedgerTransaction.findMany({
      where: { status: MpesaLedgerStatus.DISPUTED },
      orderBy: { createdAt: 'desc' },
      include: { claims: true, claimedBooking: true },
    });
  }

  @Post('ledger/:receiptCode/approve/:bookingId')
  async approveLedgerForBooking(
    @Param('receiptCode') receiptCode: string,
    @Param('bookingId') bookingId: string,
    @Body('note') note?: string,
  ) {
    const normalizedReceipt = receiptCode.trim().toUpperCase();

    return this.prisma.$transaction(async (tx) => {
      const ledger = await tx.mpesaLedgerTransaction.update({
        where: { receiptCode: normalizedReceipt },
        data: {
          claimedBookingId: bookingId,
          status: MpesaLedgerStatus.ALLOCATED,
        },
      });

      await tx.paymentClaim.updateMany({
        where: { bookingId, receiptCode: normalizedReceipt },
        data: {
          ledgerTxId: ledger.id,
          status: PaymentClaimStatus.VERIFIED,
          mismatchReason: null,
        },
      });

      await tx.booking.update({
        where: { id: bookingId },
        data: {
          claimedReceiptCode: normalizedReceipt,
          verificationNote:
            note ?? 'Manually approved by admin reconciliation.',
        },
      });

      return this.bookingsService.confirmBookingPayment(bookingId, tx);
    });
  }
}