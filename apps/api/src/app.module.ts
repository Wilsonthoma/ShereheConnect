import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { EmailModule } from './email';
import { AuthModule } from './auth/auth.module';
import { EventsModule } from './events/events.module';
import { UploadsModule } from './uploads/uploads.module';
import { UsersModule } from './admin/users/users.module';
import { AdminOrganizersModule } from './admin/organizers/admin-organizers.module';
import { NotificationsModule } from './notifications/notifications.module';
import { OrganizerModule } from './organizer/organizer.module';
import { PaymentsModule } from './payments/payments.module';
import { BookingsModule } from './bookings/bookings.module';
import { PayoutsModule } from './payouts/payouts.module';
import { AdminAnalyticsModule } from './admin/analytics/admin-analytics.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: (config) => {
        if (
          config.NODE_ENV === 'production' &&
          !config.MPESA_CALLBACK_SECRET?.trim()
        ) {
          throw new Error(
            'MPESA_CALLBACK_SECRET is required in production.',
          );
        }
        return config;
      },
    }),
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: 60 * 1000,
        limit: 100,
      },
    ]),
    PrismaModule,
    EmailModule,
    AuthModule,
    EventsModule,
    UploadsModule,
    UsersModule,
    AdminOrganizersModule,
    NotificationsModule,
    OrganizerModule,
    PaymentsModule,
    BookingsModule,
    PayoutsModule,
    AdminAnalyticsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}