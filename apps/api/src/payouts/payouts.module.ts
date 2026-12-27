import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PayoutsController } from './payouts.controller';
import { PayoutService } from './payouts.service';

@Module({
  imports: [PrismaModule, NotificationsModule, PaymentsModule],
  controllers: [PayoutsController],
  providers: [PayoutService],
  exports: [PayoutService],
})
export class PayoutsModule {}