import { Injectable } from '@nestjs/common';
import { BookingStatus, EventStatus, UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const PAID_BOOKING_STATUSES = [
  BookingStatus.CONFIRMED,
  BookingStatus.CHECKED_IN,
];

@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview() {
    const [confirmed, totalBookings, activeEvents, activeOrganizers, topRows] =
      await Promise.all([
        this.prisma.booking.aggregate({
          where: { status: { in: PAID_BOOKING_STATUSES } },
          _sum: { totalAmountKes: true, quantity: true },
          _count: { _all: true },
        }),
        this.prisma.booking.count(),
        this.prisma.event.count({ where: { status: EventStatus.LIVE } }),
        this.prisma.organizerProfile.count({
          where: { user: { status: UserStatus.ACTIVE } },
        }),
        this.prisma.booking.groupBy({
          by: ['eventId'],
          where: { status: { in: PAID_BOOKING_STATUSES } },
          _sum: { totalAmountKes: true, quantity: true },
          orderBy: { _sum: { totalAmountKes: 'desc' } },
          take: 5,
        }),
      ]);

    const topEventIds = topRows.map((row) => row.eventId);
    const events = topEventIds.length
      ? await this.prisma.event.findMany({
          where: { id: { in: topEventIds } },
          select: { id: true, title: true, status: true },
        })
      : [];
    const eventById = new Map(events.map((event) => [event.id, event]));
    const confirmedBookings = confirmed._count._all;

    return {
      totalRevenueKes: confirmed._sum.totalAmountKes ?? 0,
      ticketsSold: confirmed._sum.quantity ?? 0,
      activeEvents,
      activeOrganizers,
      conversionRatePct: totalBookings
        ? (confirmedBookings / totalBookings) * 100
        : null,
      topEvents: topRows.flatMap((row) => {
        const event = eventById.get(row.eventId);
        return event
          ? [
              {
                id: event.id,
                title: event.title,
                status: event.status,
                ticketsSold: row._sum.quantity ?? 0,
                revenueKes: row._sum.totalAmountKes ?? 0,
              },
            ]
          : [];
      }),
    };
  }
}
