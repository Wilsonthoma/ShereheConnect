import { BookingStatus, EventStatus, UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AdminAnalyticsService } from './admin-analytics.service';

describe('AdminAnalyticsService', () => {
  const prismaMock = {
    booking: {
      aggregate: jest.fn(),
      count: jest.fn(),
      groupBy: jest.fn(),
    },
    event: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    organizerProfile: {
      count: jest.fn(),
    },
  };
  const service = new AdminAnalyticsService(
    prismaMock as unknown as PrismaService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('returns platform-wide totals and ranked event performance', async () => {
    prismaMock.booking.aggregate.mockResolvedValue({
      _sum: { totalAmountKes: 2500, quantity: 3 },
      _count: { _all: 2 },
    });
    prismaMock.booking.count.mockResolvedValue(4);
    prismaMock.event.count.mockResolvedValue(2);
    prismaMock.organizerProfile.count.mockResolvedValue(3);
    prismaMock.booking.groupBy.mockResolvedValue([
      {
        eventId: 'event-1',
        _sum: { totalAmountKes: 2500, quantity: 3 },
      },
    ]);
    prismaMock.event.findMany.mockResolvedValue([
      { id: 'event-1', title: 'Summer Festival', status: EventStatus.LIVE },
    ]);

    await expect(service.getOverview()).resolves.toEqual({
      totalRevenueKes: 2500,
      ticketsSold: 3,
      activeEvents: 2,
      activeOrganizers: 3,
      conversionRatePct: 50,
      topEvents: [
        {
          id: 'event-1',
          title: 'Summer Festival',
          status: EventStatus.LIVE,
          ticketsSold: 3,
          revenueKes: 2500,
        },
      ],
    });

    expect(prismaMock.booking.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: {
            in: [BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN],
          },
        },
      }),
    );
    expect(prismaMock.organizerProfile.count).toHaveBeenCalledWith({
      where: { user: { status: UserStatus.ACTIVE } },
    });
  });

  it('returns null conversion and no top events when there are no bookings', async () => {
    prismaMock.booking.aggregate.mockResolvedValue({
      _sum: { totalAmountKes: null, quantity: null },
      _count: { _all: 0 },
    });
    prismaMock.booking.count.mockResolvedValue(0);
    prismaMock.event.count.mockResolvedValue(0);
    prismaMock.organizerProfile.count.mockResolvedValue(0);
    prismaMock.booking.groupBy.mockResolvedValue([]);

    await expect(service.getOverview()).resolves.toMatchObject({
      totalRevenueKes: 0,
      ticketsSold: 0,
      conversionRatePct: null,
      topEvents: [],
    });
    expect(prismaMock.event.findMany).not.toHaveBeenCalled();
  });
});
