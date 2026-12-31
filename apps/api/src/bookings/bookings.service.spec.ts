import { Test, TestingModule } from '@nestjs/testing';
import { BookingStatus, TicketStatus } from '@prisma/client';
import { BookingsService } from './bookings.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

describe('BookingsService', () => {
  let service: BookingsService;

  const prismaMock = {
    booking: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    bookingChange: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    promoBalanceTransaction: { create: jest.fn() },
    paymentEvent: { create: jest.fn() },
    payment: { upsert: jest.fn() },
    eTicket: {
      createMany: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    ticketTier: {
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      aggregate: jest.fn(),
    },
    event: { findUnique: jest.fn() },
    user: { findUnique: jest.fn(), update: jest.fn() },
    $executeRaw: jest.fn(),
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  const notificationsMock = { create: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    prismaMock.booking.findFirst.mockResolvedValue(null);
    prismaMock.bookingChange.findUnique.mockResolvedValue(null);
    prismaMock.bookingChange.findMany.mockResolvedValue([]);
    prismaMock.paymentEvent.create.mockResolvedValue({});
    prismaMock.promoBalanceTransaction.create.mockResolvedValue({});
    prismaMock.$executeRaw.mockResolvedValue(1);
    prismaMock.$transaction.mockImplementation(async (cb: any) => cb(prismaMock));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BookingsService,
        { provide: PrismaService, useValue: prismaMock },
        { provide: NotificationsService, useValue: notificationsMock },
      ],
    }).compile();

    service = module.get<BookingsService>(BookingsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('returns central prompt payment info', async () => {
    prismaMock.booking.findUnique.mockResolvedValueOnce({
      id: 'b-1',
      attendeeId: 'u-1',
      bookingReference: 'SHC-1234',
      amountDueKes: 500,
      status: BookingStatus.PENDING,
      expiresAt: new Date(Date.now() + 3 * 60_000),
      event: { title: 'Concert', paymentMode: 'CENTRAL', organizer: null },
    });

    await expect(service.getBookingPaymentInfo('b-1', 'u-1')).resolves.toMatchObject({
      paymentMode: 'CENTRAL',
      phonePromptRequired: true,
      canRetryPayment: true,
      stkPromptWindowSeconds: 60,
    });
  });

  it('only releases ticket holds for bookings that actually expire', async () => {
    prismaMock.booking.findMany.mockResolvedValueOnce([
      { id: 'b-1', ticketTierId: 'tier-1', quantity: 1, occupantsCount: 1 },
      { id: 'b-2', ticketTierId: 'tier-2', quantity: 1, occupantsCount: 1 },
    ]);
    prismaMock.booking.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    prismaMock.bookingChange.findMany.mockResolvedValueOnce([]);

    await expect(service.expireStaleBookings({ force: true, now: new Date() })).resolves.toBe(1);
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
      event: { title: 'Current event', endsAt: new Date(Date.now() + 60_000) },
      eTickets: [{ status: TicketStatus.ISSUED }],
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
      promoCreditKes: 0,
    });
  });

  it('credits balance and completes immediately when changing to a lower-priced event', async () => {
    prismaMock.booking.findFirst.mockResolvedValueOnce({
      id: 'source-booking',
      attendeeId: 'u-1',
      eventId: 'source-event',
      ticketTierId: 'source-tier',
      bookingReference: 'SHC-1234',
      quantity: 1,
      occupantsCount: 1,
      totalAmountKes: 1000,
      amountDueKes: 0,
      promoAppliedKes: 0,
      status: BookingStatus.CONFIRMED,
      event: { title: 'Pricey event', endsAt: new Date(Date.now() + 86_400_000) },
      eTickets: [{ status: TicketStatus.ISSUED }],
      payments: [{ amountKes: 1000 }],
      claimedLedgerRow: null,
      sourceChanges: [],
    });
    prismaMock.event.findUnique.mockResolvedValueOnce({
      id: 'target-event',
      title: 'Budget event',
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
      priceKes: 700,
      quantityTotal: 50,
      quantitySold: 0,
      quantityReserved: 0,
      isGroupSubgroup: false,
      occupantsPerUnit: 1,
      pricingMode: 'PER_OCCUPANT',
      salesStartAt: null,
      salesEndAt: null,
      isActive: true,
    });
    prismaMock.user.findUnique.mockResolvedValueOnce({ promoBalanceKes: 0 });
    prismaMock.$queryRaw
      .mockResolvedValueOnce([{ promo_balance_kes: 0 }])
      .mockResolvedValueOnce([
        {
          id: 'target-tier',
          quantity_total: 50,
          quantity_sold: 0,
          quantity_reserved: 0,
          version: 1,
        },
      ]);
    prismaMock.ticketTier.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.booking.create.mockResolvedValueOnce({
      id: 'target-booking',
      bookingReference: 'SHC-9999',
      attendeeId: 'u-1',
      eventId: 'target-event',
      ticketTierId: 'target-tier',
      quantity: 1,
      occupantsCount: 1,
      totalAmountKes: 700,
      amountDueKes: 0,
      promoAppliedKes: 0,
      status: BookingStatus.PENDING,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });
    prismaMock.bookingChange.create.mockResolvedValueOnce({ id: 'change-1' });
    prismaMock.bookingChange.findUnique.mockResolvedValueOnce({
      id: 'change-1',
      status: 'PENDING_PAYMENT',
      sourceValueKes: 1000,
      targetValueKes: 700,
      promoAppliedKes: 0,
      promoCreditKes: 300,
      sourceBooking: {
        id: 'source-booking',
        attendeeId: 'u-1',
        bookingReference: 'SHC-1234',
        ticketTierId: 'source-tier',
        quantity: 1,
        occupantsCount: 1,
        status: BookingStatus.CONFIRMED,
        eTickets: [{ id: 't-old', status: TicketStatus.ISSUED }],
      },
      targetBooking: {
        id: 'target-booking',
        bookingReference: 'SHC-9999',
        attendeeId: 'u-1',
        eventId: 'target-event',
      },
    });
    prismaMock.bookingChange.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.booking.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    prismaMock.eTicket.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.booking.findUnique.mockResolvedValueOnce({
      id: 'target-booking',
      bookingReference: 'SHC-9999',
      attendeeId: 'u-1',
      eventId: 'target-event',
      ticketTierId: 'target-tier',
      quantity: 1,
      occupantsCount: 1,
      totalAmountKes: 700,
      amountDueKes: 0,
      promoAppliedKes: 0,
      status: BookingStatus.PENDING,
      confirmedAt: null,
      eTickets: [],
    });
    prismaMock.eTicket.createMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.eTicket.findMany.mockResolvedValueOnce([
      {
        id: 't-new',
        ticketIndex: 1,
        ticketCode: 'TKT-0001',
        qrToken: 'qr-1',
        guestName: null,
        guestPhone: null,
        status: TicketStatus.ISSUED,
        scannedAt: null,
      },
    ]);
    prismaMock.user.update.mockResolvedValueOnce({});

    await expect(
      service.changeBookingEvent('u-1', 'source-booking', {
        eventId: 'target-event',
        ticketTierId: 'target-tier',
      }),
    ).resolves.toMatchObject({
      changeId: 'change-1',
      status: 'COMPLETED',
      amountDueKes: 0,
      promoCreditKes: 300,
    });
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u-1' },
        data: { promoBalanceKes: { increment: 300 } },
      }),
    );
  });

  it('cancels a confirmed booking and credits paid funds to promoBalanceKes with no cash refund', async () => {
    prismaMock.booking.findUnique
      .mockResolvedValueOnce(null) // expireSingleBookingIfDue
      .mockResolvedValueOnce({
        id: 'b-confirmed',
        attendeeId: 'u-1',
        ticketTierId: 'tier-1',
        quantity: 1,
        occupantsCount: 1,
        totalAmountKes: 1200,
        promoAppliedKes: 200,
        status: BookingStatus.CONFIRMED,
        eTickets: [{ id: 't-1', status: TicketStatus.ISSUED }],
        payments: [{ amountKes: 1000 }],
        claimedLedgerRow: null,
        sourceChanges: [],
      })
      .mockResolvedValueOnce({
        id: 'b-confirmed',
        bookingReference: 'SHC-5555',
        status: BookingStatus.CANCELLED,
        cancelledAt: new Date(),
        event: { id: 'ev-1', title: 'Tech Summit' },
        ticketTier: { id: 'tier-1', name: 'VIP' },
      });
    prismaMock.booking.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.eTicket.updateMany.mockResolvedValueOnce({ count: 1 });
    prismaMock.user.update.mockResolvedValueOnce({});

    await expect(
      service.cancelBooking('b-confirmed', 'u-1', { reason: 'Schedule conflict' }),
    ).resolves.toMatchObject({
      id: 'b-confirmed',
      status: BookingStatus.CANCELLED,
      creditedBalanceKes: 1200,
      refundPolicy: 'NO_CASH_REFUND_BALANCE_CREDIT',
    });
    expect(prismaMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'u-1' },
        data: { promoBalanceKes: { increment: 1200 } },
      }),
    );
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