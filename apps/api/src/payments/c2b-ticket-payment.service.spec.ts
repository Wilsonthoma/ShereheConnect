import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentClaimStatus,
} from '@prisma/client';
import { C2bTicketPaymentService } from './c2b-ticket-payment.service';
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('C2bTicketPaymentService', () => {
  let service: C2bTicketPaymentService;

  const prismaMock = {
    booking: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    mpesaLedgerTransaction: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    payment: {
      upsert: jest.fn(),
    },
    paymentClaim: {
      updateMany: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    $transaction: jest.fn(),
  };

  const bookingsServiceMock = {
    confirmBookingPayment: jest.fn(),
  };

  const notificationsMock = {
    create: jest.fn().mockResolvedValue(undefined),
  };

  const configMock = {
    get: jest.fn().mockReturnValue(undefined),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    prismaMock.$transaction.mockImplementation(async (cb: any) =>
      cb(prismaMock),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        C2bTicketPaymentService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: BookingsService, useValue: bookingsServiceMock },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: ConfigService, useValue: configMock },
      ],
    }).compile();

    service = module.get<C2bTicketPaymentService>(C2bTicketPaymentService);
  });

  it('auto-confirms PENDING_VERIFICATION booking via claimedReceiptCode fallback and marks claim VERIFIED', async () => {
    prismaMock.booking.findFirst.mockResolvedValueOnce({
      id: 'b-1',
      bookingReference: 'SHC-1234',
      attendeeId: 'u-1',
      totalAmountKes: 1000,
      status: BookingStatus.PENDING_VERIFICATION,
      expiresAt: new Date(Date.now() - 60_000),
      claimedReceiptCode: 'QA12BC34DE',
      event: {
        id: 'e-1',
        title: 'Concert',
        organizer: { paymentMethods: [] },
      },
    });
    prismaMock.mpesaLedgerTransaction.findUnique.mockResolvedValueOnce(null);
    prismaMock.mpesaLedgerTransaction.upsert.mockResolvedValueOnce({
      id: 'l-1',
      receiptCode: 'QA12BC34DE',
      status: MpesaLedgerStatus.ALLOCATED,
    });

    const res = await service.handleC2bConfirmation({
      TransID: 'QA12BC34DE',
      TransAmount: '1000',
      BillRefNumber: '',
      BusinessShortCode: '400200',
      MSISDN: '254712345678',
    });

    expect(res).toEqual({ ResultCode: 0, ResultDesc: 'Success' });
    expect(prismaMock.paymentClaim.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          receiptCode: 'QA12BC34DE',
          bookingId: 'b-1',
          status: PaymentClaimStatus.PENDING_REVIEW,
        }),
        data: expect.objectContaining({
          ledgerTxId: 'l-1',
          status: PaymentClaimStatus.VERIFIED,
        }),
      }),
    );
    expect(bookingsServiceMock.confirmBookingPayment).toHaveBeenCalledWith(
      'b-1',
      prismaMock,
    );
  });

  it('records unknown reference into MpesaLedgerTransaction as RECEIVED', async () => {
    prismaMock.booking.findUnique.mockResolvedValueOnce(null);
    prismaMock.booking.findFirst.mockResolvedValueOnce(null);
    prismaMock.mpesaLedgerTransaction.findUnique.mockResolvedValueOnce(null);
    prismaMock.mpesaLedgerTransaction.upsert.mockResolvedValueOnce({
      id: 'l-2',
      receiptCode: 'QB99ZZ11AA',
      status: MpesaLedgerStatus.RECEIVED,
    });

    const res = await service.handleC2bConfirmation({
      TransID: 'QB99ZZ11AA',
      TransAmount: 1500,
      BillRefNumber: 'UNKNOWN-REF',
      BusinessShortCode: '400200',
    });

    expect(res).toEqual({
      ResultCode: 0,
      ResultDesc: 'Ledger recorded (unknown booking)',
    });
    expect(bookingsServiceMock.confirmBookingPayment).not.toHaveBeenCalled();
  });
});