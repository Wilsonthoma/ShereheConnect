import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { BookingsService } from './bookings.service';

@Injectable()
export class BookingsExpiryService {
  private readonly logger = new Logger(BookingsExpiryService.name);
  private sweeping = false;

  constructor(private readonly bookings: BookingsService) {}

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
    const count = await this.bookings.expireStaleBookings({
      force: true,
      now,
    });
    if (count > 0) {
      this.logger.log(`Expired ${count} stale PENDING booking holds.`);
    }
    return count;
  }
}
