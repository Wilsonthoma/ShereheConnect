import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentType } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { PrismaService } from '../prisma/prisma.service';
import type { C2bCallbackPayload } from './c2b-inbound.service';
import { SubscriptionsPaymentService } from './subscriptions-payment.service';
import { TicketStkPaymentService } from './ticket-stk-payment.service';
import { InitiateSubscriptionDto } from './dto/initiate-subscription.dto';
import { C2bInboundService } from './c2b-inbound.service';
import { GrantSubscriptionDto } from './dto/grant-subscription.dto';

function extractCheckoutRequestId(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const body = (payload as { Body?: unknown }).Body;
  if (!body || typeof body !== 'object') return null;
  const cb = (body as { stkCallback?: unknown }).stkCallback;
  if (!cb || typeof cb !== 'object') return null;
  const id = (cb as { CheckoutRequestID?: unknown }).CheckoutRequestID;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly subscriptionsPayment: SubscriptionsPaymentService,
    private readonly ticketStkPayment: TicketStkPaymentService,
    private readonly c2bInbound: C2bInboundService,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private verifyCallbackSecret(secret: string) {
    const expected =
      this.config.get<string>('MPESA_CALLBACK_SECRET') ??
      process.env.MPESA_CALLBACK_SECRET ??
      '';
    if (!expected || secret !== expected) {
      throw new UnauthorizedException('Invalid callback secret.');
    }
  }

  private async dispatchStkCallback(payload: unknown, callbackSecret: string) {
    this.verifyCallbackSecret(callbackSecret);

    const checkoutRequestId = extractCheckoutRequestId(payload);
    if (checkoutRequestId) {
      const ticketPayment = await this.prisma.payment.findFirst({
        where: {
          checkoutRequestId,
          paymentType: PaymentType.TICKET_PAYMENT,
        },
        select: { id: true },
      });

      if (ticketPayment) {
        return this.ticketStkPayment.handleStkCallback(
          payload,
          checkoutRequestId,
        );
      }
    }

    return this.subscriptionsPayment.handleStkCallback(payload, callbackSecret);
  }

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
    return this.dispatchStkCallback(payload, callbackSecret);
  }

  @Post('mpesa/callback')
  @HttpCode(200)
  async mpesaCallbackWithQueryToken(
    @Body() payload: unknown,
    @Query('token') callbackSecret: string,
  ) {
    return this.dispatchStkCallback(payload, callbackSecret);
  }
}