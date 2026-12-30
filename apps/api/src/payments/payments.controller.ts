import {
  Body,
  Controller,
  Headers,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { C2bTicketPaymentService } from './c2b-ticket-payment.service';
import type { C2bCallbackPayload } from './c2b-ticket-payment.service';
import { SubscriptionsPaymentService } from './subscriptions-payment.service';
import { InitiateSubscriptionDto } from './dto/initiate-subscription.dto';
import { C2bInboundService } from './c2b-inbound.service';

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly c2bTicketPayments: C2bTicketPaymentService,
    private readonly subscriptionsPayment: SubscriptionsPaymentService,
    private readonly c2bInbound: C2bInboundService,
  ) {}

  @Post('c2b/validation')
  async c2bValidation(
    @Body() payload: C2bCallbackPayload,
    @Headers('x-mpesa-callback-secret') secretHeader?: string,
    @Query('token') queryToken?: string,
  ) {
    this.c2bInbound.verifyCallbackSecret(secretHeader, queryToken);
    return this.c2bInbound.handleValidation(payload);
  }

  @Post('c2b/confirmation')
  async c2bConfirmation(
    @Body() payload: C2bCallbackPayload,
    @Headers('x-mpesa-callback-secret') secretHeader?: string,
    @Query('token') queryToken?: string,
  ) {
    this.c2bInbound.verifyCallbackSecret(secretHeader, queryToken);
    return this.c2bInbound.handleConfirmation(payload);
  }

  @UseGuards(JwtAuthGuard)
  @Post('subscriptions/stk-push')
  async initiateSubscriptionStkPush(
    @Req() req: { user: { id: string } },
    @Body() body: InitiateSubscriptionDto,
  ) {
    return this.subscriptionsPayment.initiateUpgrade(req.user.id, body);
  }

  @Post('mpesa/callback')
  async mpesaCallback(
    @Body() payload: unknown,
    @Headers('x-mpesa-callback-secret') secretHeader?: string,
    @Query('token') queryToken?: string,
  ) {
    const callbackSecret = (secretHeader || queryToken || '').trim() || undefined;
    this.c2bTicketPayments.verifyCallbackSecret(secretHeader, queryToken);
    return this.subscriptionsPayment.handleStkCallback(payload, callbackSecret);
  }
}