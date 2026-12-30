import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PaymentsModule } from '../payments/payments.module';
import { PayoutService } from './payouts.service';
import { PayoutsController } from './payouts.controller';

@Module({
  imports: [PrismaModule, NotificationsModule, PaymentsModule],
  controllers: [PayoutsController],
  providers: [PayoutService],
  exports: [PayoutService],
})
export class PayoutsModule {}
