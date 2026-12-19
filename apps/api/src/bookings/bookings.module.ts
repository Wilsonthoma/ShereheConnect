import { forwardRef, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { BookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { BookingsExpiryService } from './bookings-expiry.service';

@Module({
  imports: [
    PrismaModule,
    NotificationsModule,
    forwardRef(() => PaymentsModule),
  ],
  controllers: [BookingsController],
  providers: [BookingsService, BookingsExpiryService],
  exports: [BookingsService],
})
export class BookingsModule {}