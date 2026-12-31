import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import type { C2bCallbackPayload } from './c2b-inbound.service';
import { SubscriptionsPaymentService } from './subscriptions-payment.service';
import { InitiateSubscriptionDto } from './dto/initiate-subscription.dto';
import { C2bInboundService } from './c2b-inbound.service';
import { GrantSubscriptionDto } from './dto/grant-subscription.dto';

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly subscriptionsPayment: SubscriptionsPaymentService,
    private readonly c2bInbound: C2bInboundService,
  ) {}

  @Post('c2b/validation/:callbackSecret')
  async c2bValidation(
    @Body() payload: C2bCallbackPayload,
    @Param('callbackSecret') callbackSecret: string,
  ) {
    this.c2bInbound.verifyCallbackSecret(callbackSecret);
    return this.c2bInbound.handleValidation(payload);
  }

  @Post('c2b/confirmation/:callbackSecret')
  async c2bConfirmation(
    @Body() payload: C2bCallbackPayload,
    @Param('callbackSecret') callbackSecret: string,
  ) {
    this.c2bInbound.verifyCallbackSecret(callbackSecret);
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

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('ADMIN')
  @Post('subscriptions/admin/grant')
  grantSubscription(
    @Req() req: { user: { id: string } },
    @Body() body: GrantSubscriptionDto,
  ) {
    return this.subscriptionsPayment.grantSubscription(
      req.user.id,
      body.organizerUserId,
      body.planCode,
      body.months,
    );
  }

  @Post('mpesa/callback/:callbackSecret')
  @HttpCode(200)
  async mpesaCallback(
    @Body() payload: unknown,
    @Param('callbackSecret') callbackSecret: string,
  ) {
    return this.subscriptionsPayment.handleStkCallback(payload, callbackSecret);
  }

  @Post('mpesa/callback')
  @HttpCode(200)
  async mpesaCallbackWithQueryToken(
    @Body() payload: unknown,
    @Query('token') callbackSecret: string,
  ) {
    return this.subscriptionsPayment.handleStkCallback(payload, callbackSecret);
  }
}
