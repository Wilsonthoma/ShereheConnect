import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BookingsController } from './bookings.controller';
import { BookingsExpiryService } from './bookings.expiry.service';
import { BookingsService } from './bookings.service';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [BookingsController],
  providers: [BookingsService, BookingsExpiryService],
  exports: [BookingsService, BookingsExpiryService],
})
export class BookingsModule {}