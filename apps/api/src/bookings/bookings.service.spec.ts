import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BookingStatus,
  MpesaLedgerStatus,
  PaymentClaimStatus,
} from '@prisma/client';
import { BookingsService } from './bookings.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('BookingsService', () => {
  let service: BookingsService;
  const originalLegacySmsSetting = process.env.ALLOW_LEGACY_SMS_VERIFY;

  const prismaMock = {
    booking: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    bookingChange: {
      findMany: jest.fn(),
    },
    paymentClaim: {
      create: jest.fn(),
      findFirst: jest.fn(),
    },
    mpesaLedgerTransaction: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    payment: {
      upsert: jest.fn(),
    },
    paymentEvent: {
      create: jest.fn(),
    },
    paymentVerificationAttempt: {
      create: jest.fn(),
      findUnique: jest.fn(),
    },
    eTicket: {
      createMany: jest.fn(),
      findMany: jest.fn(),
    },
    ticketTier: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    event: {
      findUnique: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  const notificationsMock = {
    create: jest.fn(),
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    process.env.ALLOW_LEGACY_SMS_VERIFY = 'true';
    prismaMock.booking.findFirst.mockResolvedValue(null);
    prismaMock.paymentEvent.create.mockResolvedValue({});
    prismaMock.paymentVerificationAttempt.create.mockResolvedValue({
      id: 'attempt-1',
      expiresAt: new Date(Date.now() + 60_000),
    });
    prismaMock.paymentVerificationAttempt.findUnique.mockResolvedValue(null);

    prismaMock.$transaction.mockImplementation(async (cb: any) =>
      cb(prismaMock),
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
      ],
    }).compile();

    service = module.get<BookingsService>(BookingsService);
  });

  afterAll(() => {
    if (originalLegacySmsSetting === undefined) {
      delete process.env.ALLOW_LEGACY_SMS_VERIFY;
    } else {
      process.env.ALLOW_LEGACY_SMS_VERIFY = originalLegacySmsSetting;
    }
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('returns central prompt payment info for legacy-mode events too', async () => {
    prismaMock.booking.findUnique.mockResolvedValueOnce({
      id: 'b-1',
      attendeeId: 'u-1',
      bookingReference: 'SHC-1234',
      event: { paymentMode: 'LEGACY_ORGANIZER_TILL', organizer: null },
    });

    await expect(service.getBookingPaymentInfo('b-1', 'u-1')).resolves.toEqual({
      paymentMode: 'CENTRAL',
      phonePromptRequired: true,
    });
  });

  it('rejects wrong Paybill/Till destination and records a REJECTED PaymentClaim', async () => {
    prismaMock.booking.findUnique.mockResolvedValueOnce({
      id: 'b-1',
      attendeeId: 'u-1',
      bookingReference: 'SHC-1234',
      totalAmountKes: 1000,
      status: BookingStatus.PENDING,
      claimedReceiptCode: null,
      event: {
        organizer: {
          paymentMethods: [
            {
              methodType: 'PAYBILL',
              shortcode: '400200',
              accountNumber: 'SHC-1234',
              phoneNumber: null,
            },
          ],
        },
      },
    });

    await expect(
      service.verifyPaymentBySms(
        'b-1',
        'u-1',
        'QA12BC34DE Confirmed. Ksh1,000.00 paid to Paybill 999888. Account SHC-1234.',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(prismaMock.paymentClaim.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          bookingId: 'b-1',
          userId: 'u-1',
          receiptCode: 'QA12BC34DE',
          status: PaymentClaimStatus.REJECTED,
        }),
      }),
    );
  });

  it('falls back to PENDING_VERIFICATION when no ledger row exists yet', async () => {
    const baseBooking = {
      id: 'b-1',
      attendeeId: 'u-1',
      bookingReference: 'SHC-1234',
      totalAmountKes: 1000,
      status: BookingStatus.PENDING,
      claimedReceiptCode: null,
      event: {
        organizer: {
          paymentMethods: [
            {
              methodType: 'PAYBILL',
              shortcode: '400200',
              accountNumber: 'SHC-1234',
              phoneNumber: null,
            },
          ],
        },
      },
    };

    prismaMock.booking.findUnique
      .mockResolvedValueOnce(baseBooking)
      .mockResolvedValueOnce({
        ...baseBooking,
        status: BookingStatus.PENDING_VERIFICATION,
        claimedReceiptCode: 'QA12BC34DE',
        eventId: 'e-1',
        ticketTierId: 't-1',
        quantity: 1,
        occupantsCount: 1,
        unitPriceKes: 1000,
        expiresAt: new Date(),
        confirmedAt: null,
        cancelledAt: null,
        cancellationReason: null,
        createdAt: new Date(),
        attendee: {
          id: 'u-1',
          fullName: 'Test',
          email: 't@example.com',
          phone: null,
        },
        event: {
          id: 'e-1',
          title: 'Test Event',
          slug: 'test',
          venueName: 'Venue',
          county: 'Nairobi',
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 86400000),
          coverImageUrl: null,
          address: null,
          organizer: {
            id: 'o-1',
            userId: 'u-2',
            businessName: 'Org',
            paymentMethods: [],
          },
        },
        ticketTier: {
          id: 't-1',
          name: 'Regular',
          priceKes: 1000,
          isGroupSubgroup: false,
          groupCategory: null,
          occupantsPerUnit: 1,
          pricingMode: 'PER_PERSON',
        },
        payments: [],
        eTickets: [],
      });

    prismaMock.paymentClaim.findFirst.mockResolvedValueOnce(null);
    prismaMock.mpesaLedgerTransaction.findUnique.mockResolvedValueOnce(null);

    const res = await service.verifyPaymentBySms(
      'b-1',
      'u-1',
      'QA12BC34DE Confirmed. Ksh1,000.00 paid to Paybill 400200. Account SHC-1234.',
    );

    expect(res.status).toBe('PENDING');
    expect(prismaMock.booking.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: BookingStatus.PENDING_VERIFICATION,
        }),
      }),
    );
  });

  it('rejects reuse when ledger receipt is already claimed by another booking', async () => {
    prismaMock.booking.findUnique
      .mockResolvedValueOnce({
        id: 'b-2',
        attendeeId: 'u-2',
        bookingReference: 'SHC-9999',
        totalAmountKes: 1000,
        status: BookingStatus.PENDING,
        claimedReceiptCode: null,
        event: { organizer: { paymentMethods: [] } },
      })
      .mockResolvedValueOnce({
        id: 'b-2',
        bookingReference: 'SHC-9999',
        totalAmountKes: 1000,
        status: BookingStatus.PENDING,
        claimedReceiptCode: null,
        event: { organizer: { paymentMethods: [] } },
      });
    prismaMock.paymentClaim.findFirst.mockResolvedValueOnce(null);
    prismaMock.mpesaLedgerTransaction.findUnique.mockResolvedValueOnce({
      id: 'l-1',
      receiptCode: 'QA12BC34DE',
      amountKes: 1000,
      shortcode: '400200',
      accountRef: 'SHC-1234',
      payerPhoneMasked: null,
      transactionAt: new Date(),
      status: MpesaLedgerStatus.ALLOCATED,
      claimedBookingId: 'b-1',
    });

    await expect(
      service.verifyPaymentBySms(
        'b-2',
        'u-2',
        'QA12BC34DE Confirmed. Ksh1,000.00.',
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('only releases ticket holds for bookings that actually expire', async () => {
    prismaMock.booking.findMany.mockResolvedValueOnce([
      {
        id: 'b-1',
        ticketTierId: 'tier-1',
        quantity: 1,
        occupantsCount: 1,
      },
      {
        id: 'b-2',
        ticketTierId: 'tier-2',
        quantity: 1,
        occupantsCount: 1,
      },
    ]);
    prismaMock.booking.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    prismaMock.bookingChange.findMany.mockResolvedValueOnce([]);

    await expect(
      service.expireStaleBookings({ force: true, now: new Date() }),
    ).resolves.toBe(1);

    expect(prismaMock.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it('quotes only the remaining difference for a cheaper-to-pricier event change', async () => {
    prismaMock.booking.findFirst.mockResolvedValueOnce({
      id: 'source-booking',
      attendeeId: 'u-1',
      eventId: 'source-event',
      ticketTierId: 'source-tier',
      bookingReference: 'SHC-1234',
      quantity: 1,
      occupantsCount: 1,
      totalAmountKes: 600,
      promoAppliedKes: 100,
      status: BookingStatus.CONFIRMED,
      event: {
        title: 'Current event',
        endsAt: new Date(Date.now() + 60_000),
      },
      eTickets: [{ status: 'ISSUED' }],
      payments: [{ amountKes: 500 }],
      claimedLedgerRow: null,
      sourceChanges: [],
    });
    prismaMock.event.findUnique.mockResolvedValueOnce({
      id: 'target-event',
      title: 'New event',
      status: 'LIVE',
      startsAt: new Date(Date.now() + 86_400_000),
      endsAt: new Date(Date.now() + 172_800_000),
      maxAttendees: null,
      totalTicketsAvailable: null,
      allowGroupBookings: true,
    });
    prismaMock.ticketTier.findFirst.mockResolvedValueOnce({
      id: 'target-tier',
      name: 'General',
      priceKes: 850,
      quantityTotal: 100,
      quantitySold: 0,
      quantityReserved: 0,
      isGroupSubgroup: false,
      occupantsPerUnit: 1,
      pricingMode: 'PER_OCCUPANT',
      salesStartAt: null,
      salesEndAt: null,
      isActive: true,
    });
    prismaMock.user.findUnique.mockResolvedValueOnce({ promoBalanceKes: 100 });

    await expect(
      service.previewBookingChange('u-1', 'source-booking', {
        eventId: 'target-event',
        ticketTierId: 'target-tier',
      }),
    ).resolves.toMatchObject({
      sourceValueKes: 600,
      targetValueKes: 850,
      promoAppliedKes: 100,
      amountDueKes: 150,
    });
  });

  it('rejects changing a booking after its original event has ended', async () => {
    prismaMock.booking.findFirst.mockResolvedValueOnce({
      id: 'source-booking',
      attendeeId: 'u-1',
      eventId: 'source-event',
      status: BookingStatus.CONFIRMED,
      event: { title: 'Ended event', endsAt: new Date(Date.now() - 1000) },
    });

    await expect(
      service.previewBookingChange('u-1', 'source-booking', {
        eventId: 'target-event',
        ticketTierId: 'target-tier',
      }),
    ).rejects.toThrow('A booking cannot be changed after its event has ended.');
    expect(prismaMock.event.findUnique).not.toHaveBeenCalled();
  });
});