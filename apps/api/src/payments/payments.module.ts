import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { BookingsModule } from '../bookings/bookings.module';
import { PaymentsController } from './payments.controller';
import { PaymentsReconciliationController } from './payments-reconciliation.controller';
import { DarajaService } from './daraja.service';
import { SubscriptionsPaymentService } from './subscriptions-payment.service';
import { C2bTicketPaymentService } from './c2b-ticket-payment.service';
import { C2bInboundService } from './c2b-inbound.service';

@Module({
  imports: [PrismaModule, NotificationsModule, BookingsModule],
  controllers: [PaymentsController, PaymentsReconciliationController],
  providers: [
    DarajaService,
    SubscriptionsPaymentService,
    C2bTicketPaymentService,
    C2bInboundService,
  ],
  exports: [SubscriptionsPaymentService, C2bTicketPaymentService, C2bInboundService, DarajaService],
})
export class PaymentsModule {}