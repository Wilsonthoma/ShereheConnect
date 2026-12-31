import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { BookingStatus } from '@prisma/client';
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
    },
    bookingChange: { findMany: jest.fn() },
    paymentEvent: { create: jest.fn() },
    payment: { upsert: jest.fn() },
    eTicket: { createMany: jest.fn(), findMany: jest.fn() },
    ticketTier: { findFirst: jest.fn(), update: jest.fn() },
    event: { findUnique: jest.fn() },
    user: { findUnique: jest.fn() },
    $executeRaw: jest.fn(),
    $transaction: jest.fn(),
  };

  const notificationsMock = { create: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    prismaMock.booking.findFirst.mockResolvedValue(null);
    prismaMock.paymentEvent.create.mockResolvedValue({});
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
      event: { paymentMode: 'CENTRAL', organizer: null },
    });

    await expect(service.getBookingPaymentInfo('b-1', 'u-1')).resolves.toEqual({
      paymentMode: 'CENTRAL',
      phonePromptRequired: true,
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