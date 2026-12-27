import { Injectable, Logger } from '@nestjs/common';
import { BookingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BookingsExpiryService {
  private readonly logger = new Logger(BookingsExpiryService.name);

  constructor(private readonly prisma: PrismaService) {}

  async expireStaleHolds(now: Date = new Date()): Promise<number> {
    const result = await this.prisma.booking.updateMany({
      where: {
        status: BookingStatus.PENDING,
        expiresAt: { lte: now },
      },
      data: {
        status: BookingStatus.EXPIRED,
        cancellationReason: 'Hold expired before payment confirmation',
      },
    });

    if (result.count > 0) {
      this.logger.log(`Expired ${result.count} stale PENDING booking holds.`);
    }

    return result.count;
  }
}