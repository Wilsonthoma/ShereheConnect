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

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly c2bTicketPayments: C2bTicketPaymentService,
    private readonly subscriptionsPayment: SubscriptionsPaymentService,
  ) {}

  @Post('c2b/validation')
  async c2bValidation(
    @Body() payload: C2bCallbackPayload,
    @Headers('x-mpesa-callback-secret') secretHeader?: string,
    @Query('token') queryToken?: string,
  ) {
    this.c2bTicketPayments.verifyCallbackSecret(secretHeader, queryToken);
    return this.c2bTicketPayments.handleValidation(payload);
  }

  @Post('c2b/confirmation')
  async c2bConfirmation(
    @Body() payload: C2bCallbackPayload,
    @Headers('x-mpesa-callback-secret') secretHeader?: string,
    @Query('token') queryToken?: string,
  ) {
    this.c2bTicketPayments.verifyCallbackSecret(secretHeader, queryToken);
    return this.c2bTicketPayments.handleConfirmation(payload);
  }

  @UseGuards(JwtAuthGuard)
  @Post('subscriptions/stk-push')
  async initiateSubscriptionStkPush(
    @Req() req: { user: { id: string } },
    @Body() body: { planId?: string; phone?: string },
  ) {
    const service = this.subscriptionsPayment as unknown as {
      initiateStkPush?: (
        userId: string,
        body: { planId?: string; phone?: string },
      ) => Promise<unknown>;
      startSubscriptionStkPush?: (
        userId: string,
        body: { planId?: string; phone?: string },
      ) => Promise<unknown>;
    };

    if (typeof service.initiateStkPush === 'function') {
      return service.initiateStkPush(req.user.id, body);
    }
    if (typeof service.startSubscriptionStkPush === 'function') {
      return service.startSubscriptionStkPush(req.user.id, body);
    }

    return {
      status: 'UNSUPPORTED',
      message: 'Subscription STK push initiation is not implemented on this service.',
    };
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