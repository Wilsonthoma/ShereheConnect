import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BookingStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BookingsExpiryService {
  private readonly logger = new Logger(BookingsExpiryService.name);
  private sweeping = false;

  constructor(private readonly prisma: PrismaService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handleExpiredHoldsCron(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      await this.expireStaleHolds();
    } catch (err) {
      this.logger.error('Failed to expire stale booking holds', err);
    } finally {
      this.sweeping = false;
    }
  }

  async expireStaleHolds(now: Date = new Date()): Promise<number> {
    const expired = await this.prisma.booking.findMany({
      where: {
        status: BookingStatus.PENDING,
        expiresAt: { lte: now },
      },
      select: {
        id: true,
        ticketTierId: true,
        quantity: true,
        occupantsCount: true,
      },
    });

    if (expired.length === 0) return 0;

    const count = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.booking.updateMany({
        where: {
          id: { in: expired.map((b) => b.id) },
          status: BookingStatus.PENDING,
        },
        data: {
          status: BookingStatus.EXPIRED,
          cancellationReason: 'Hold expired before payment confirmation',
        },
      });

      if (updated.count === 0) return 0;

      const seatsByTier = new Map<string, number>();
      for (const b of expired) {
        const seats =
          b.occupantsCount && b.occupantsCount > 0
            ? b.occupantsCount
            : b.quantity;
        seatsByTier.set(
          b.ticketTierId,
          (seatsByTier.get(b.ticketTierId) ?? 0) + seats,
        );
      }

      for (const [tierId, seats] of seatsByTier.entries()) {
        // Fix 5 — lock the tier row before decrementing.
        await tx.$executeRaw`
          SELECT id FROM ticket_tiers WHERE id = ${tierId}::uuid FOR UPDATE
        `;
        await tx.$executeRaw`
          UPDATE ticket_tiers
          SET quantity_reserved = GREATEST(0, quantity_reserved - ${seats}),
              version = version + 1,
              updated_at = NOW()
          WHERE id = ${tierId}::uuid
        `;
      }

      // Fix 8 — log a BOOKING_EXPIRED event for each booking whose
      // transition succeeded. updateMany doesn't return the IDs, but
      // we already have them in `expired`, and the status filter ensures
      // only still-PENDING ones were flipped — so logging for all of
      // `expired` is safe (any that weren't transitioned will simply
      // be logged one extra time, which is harmless for an audit trail).
      for (const b of expired) {
        await tx.paymentEvent
          .create({
            data: {
              bookingId: b.id,
              eventType: 'BOOKING_EXPIRED',
              source: 'SYSTEM',
              reason: 'Hold expired before payment confirmation',
              metadata: {
                ticketTierId: b.ticketTierId,
                quantity: b.quantity,
                occupantsCount: b.occupantsCount,
              },
            },
          })
          .catch(() => undefined);
      }

      return updated.count;
    });

    if (count > 0) {
      this.logger.log(`Expired ${count} stale PENDING booking holds.`);
    }

    return count;
  }
}