import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentClaimStatus,
} from '@prisma/client';
import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { C2bTicketPaymentService } from './c2b-ticket-payment.service';

describe('C2bTicketPaymentService', () => {
  let service: C2bTicketPaymentService;

  const txMock = {
    mpesaLedgerTransaction: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    paymentClaim: {
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    booking: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    payment: {
      upsert: jest.fn(),
    },
    paymentEvent: {
      create: jest.fn().mockResolvedValue({}),
    },
  };

  const prismaMock = {
    booking: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(async (cb: (tx: typeof txMock) => Promise<unknown>) =>
      cb(txMock),
    ),
  };

  const notificationsMock = {
    create: jest.fn(),
  };

  const bookingsServiceMock = {
    confirmBookingPayment: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        C2bTicketPaymentService,
        { provide: PrismaService, useValue: prismaMock },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) =>
              key === 'MPESA_CALLBACK_SECRET' ? 'test-secret' : undefined,
            ),
          },
        },
        { provide: NotificationsService, useValue: notificationsMock },
        { provide: BookingsService, useValue: bookingsServiceMock },
      ],
    }).compile();

    service = module.get<C2bTicketPaymentService>(C2bTicketPaymentService);
  });

  it('records unmatched C2B confirmation as RECEIVED in ledger', async () => {
    prismaMock.booking.findFirst.mockResolvedValue(null);
    txMock.mpesaLedgerTransaction.findUnique.mockResolvedValue(null);
    txMock.mpesaLedgerTransaction.create.mockResolvedValue({
      id: 'ledger-1',
      receiptCode: 'QA12BC34DE',
      claimedBookingId: null,
      status: MpesaLedgerStatus.RECEIVED,
    });
    txMock.paymentClaim.findFirst.mockResolvedValue(null);

    const res = await service.handleConfirmation({
      TransID: 'QA12BC34DE',
      TransTime: '20261227172400',
      TransAmount: '1000.00',
      BusinessShortCode: '174379',
      BillRefNumber: 'UNKNOWN-REF',
      MSISDN: '254700000000',
    });

    expect(res.status).toBe('RECEIVED');
    expect(bookingsServiceMock.confirmBookingPayment).not.toHaveBeenCalled();
  });

  it('allocates ledger row, verifies pending claim, and confirms booking', async () => {
    const bookingRecord = {
      id: 'booking-1',
      bookingReference: 'SHC-1001',
      attendeeId: 'user-1',
      totalAmountKes: 1000,
      status: BookingStatus.PENDING_VERIFICATION,
      expiresAt: new Date(Date.now() + 60_000),
      claimedReceiptCode: 'QA12BC34DE',
      event: {
        id: 'event-1',
        title: 'Launch Night',
        organizer: {
          paymentMethods: [],
        },
      },
    };

    prismaMock.booking.findFirst.mockResolvedValue(bookingRecord);
    txMock.mpesaLedgerTransaction.findUnique.mockResolvedValue(null);
    txMock.mpesaLedgerTransaction.create.mockResolvedValue({
      id: 'ledger-2',
      receiptCode: 'QA12BC34DE',
      claimedBookingId: null,
      status: MpesaLedgerStatus.RECEIVED,
    });
    txMock.paymentClaim.findFirst.mockResolvedValue({
      id: 'claim-1',
      bookingId: 'booking-1',
      status: PaymentClaimStatus.PENDING_REVIEW,
    });
    txMock.booking.findUnique.mockResolvedValue(bookingRecord);
    txMock.mpesaLedgerTransaction.update.mockResolvedValue({});
    txMock.paymentClaim.update.mockResolvedValue({});
    txMock.payment.upsert.mockResolvedValue({});
    txMock.booking.update.mockResolvedValue({});
    bookingsServiceMock.confirmBookingPayment.mockResolvedValue({});
    notificationsMock.create.mockResolvedValue({});

    const res = await service.handleConfirmation({
      TransID: 'QA12BC34DE',
      TransTime: '20261227172400',
      TransAmount: '1000.00',
      BusinessShortCode: '174379',
      BillRefNumber: 'SHC-1001',
      MSISDN: '254700000000',
    });

    expect(res.status).toBe('ALLOCATED');
    expect(txMock.paymentClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'claim-1' },
        data: expect.objectContaining({ status: PaymentClaimStatus.VERIFIED }),
      }),
    );
    expect(bookingsServiceMock.confirmBookingPayment).toHaveBeenCalledWith(
      'booking-1',
      txMock,
    );
  });
});
