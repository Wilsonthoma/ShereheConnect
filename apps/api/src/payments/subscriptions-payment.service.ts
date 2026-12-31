import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillingInterval,
  KycStatus,
  MpesaLedgerStatus,
  PaymentMethodApi,
  PaymentStatus,
  PaymentType,
  Prisma,
  SubscriptionStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertMpesaCallbackSecret } from '../common/mpesa-callback-auth';
import { NotificationsService } from '../notifications/notifications.service';
import { DarajaService } from './daraja.service';
import { InitiateSubscriptionDto } from './dto/initiate-subscription.dto';
import { TicketStkPaymentService } from './ticket-stk-payment.service';

type StkInitMeta = {
  organizerId?: string;
  planId?: string;
  userId?: string;
};

@Injectable()
export class SubscriptionsPaymentService {
  private readonly logger = new Logger(SubscriptionsPaymentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly daraja: DarajaService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
    private readonly ticketStkPayments: TicketStkPaymentService,
  ) {}

  private assertCallbackSecret(callbackSecret?: string): void {
    assertMpesaCallbackSecret(
      this.config.get<string>('MPESA_CALLBACK_SECRET'),
      callbackSecret,
    );
  }

  private extractInitMeta(raw: unknown): StkInitMeta {
    if (!raw || typeof raw !== 'object') return {};
    const record = raw as Record<string, unknown>;
    const nested =
      record.initiation && typeof record.initiation === 'object'
        ? (record.initiation as Record<string, unknown>)
        : record;
    return {
      organizerId:
        typeof nested.organizerId === 'string' ? nested.organizerId : undefined,
      planId: typeof nested.planId === 'string' ? nested.planId : undefined,
      userId: typeof nested.userId === 'string' ? nested.userId : undefined,
    };
  }

  private async getOrganizerProfileId(userId: string): Promise<string> {
    const profile = await this.prisma.organizerProfile.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (!profile) throw new NotFoundException('Organizer profile not found.');
    return profile.id;
  }

  async initiateUpgrade(userId: string, dto: InitiateSubscriptionDto) {
    const profile = await this.prisma.organizerProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        kycStatus: true,
        subscriptions: {
          where: { status: SubscriptionStatus.ACTIVE },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: {
            currentPeriodEnd: true,
            plan: { select: { code: true, name: true } },
          },
        },
      },
    });

    if (!profile) throw new NotFoundException('Organizer profile not found.');
    if (profile.kycStatus !== KycStatus.VERIFIED) {
      throw new ForbiddenException(
        'Your KYC must be verified before upgrading your subscription.',
      );
    }

    const targetPlan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: dto.planCode },
    });
    if (!targetPlan || !targetPlan.isActive) {
      throw new NotFoundException(
        `Subscription plan ${dto.planCode} is unavailable.`,
      );
    }
    if (targetPlan.priceKes <= 0) {
      throw new BadRequestException(
        'Selected plan does not require M-Pesa payment.',
      );
    }

    const currentSub = profile.subscriptions[0];
    if (
      currentSub &&
      currentSub.plan.code === targetPlan.code &&
      currentSub.currentPeriodEnd > new Date()
    ) {
      throw new BadRequestException(
        `You already have an active ${targetPlan.name} subscription.`,
      );
    }

    const formattedPhone = this.daraja.formatMsisdn(dto.phoneNumber);
    const billReference = `SUB-${targetPlan.code}-${profile.id.slice(0, 6).toUpperCase()}`;

    const stkResponse = await this.daraja.initiateStkPush({
      phoneNumber: formattedPhone,
      amountKes: targetPlan.priceKes,
      accountReference: billReference,
      transactionDesc: `${targetPlan.code} Plan`,
    });

    const payment = await this.prisma.payment.create({
      data: {
        paymentType: PaymentType.SUBSCRIPTION_PAYMENT,
        method: PaymentMethodApi.MPESA_STK,
        amountKes: targetPlan.priceKes,
        mpesaPhone: formattedPhone,
        billReference,
        checkoutRequestId: stkResponse.CheckoutRequestID,
        merchantRequestId: stkResponse.MerchantRequestID,
        status: PaymentStatus.PENDING,
        rawCallbackPayload: {
          initiation: {
            organizerId: profile.id,
            userId,
            planId: targetPlan.id,
            planCode: targetPlan.code,
            initiatedAt: new Date().toISOString(),
          },
        },
      },
      select: { id: true },
    });

    // ── Fix 8 — log STK push initiation ──
    await this.prisma.paymentEvent
      .create({
        data: {
          paymentId: payment.id,
          eventType: 'STK_INITIATED',
          source: 'STK_CALLBACK',
          amountKes: targetPlan.priceKes,
          metadata: {
            planCode: targetPlan.code,
            planId: targetPlan.id,
            checkoutRequestId: stkResponse.CheckoutRequestID,
          },
        },
      })
      .catch(() => undefined);

    return {
      paymentId: payment.id,
      checkoutRequestId: stkResponse.CheckoutRequestID,
      merchantRequestId: stkResponse.MerchantRequestID,
      customerMessage: stkResponse.CustomerMessage,
      amountKes: targetPlan.priceKes,
      plan: { code: targetPlan.code, name: targetPlan.name },
    };
  }

  async handleStkCallback(payload: unknown, callbackSecret?: string) {
    this.assertCallbackSecret(callbackSecret);

    const stkCallback = (payload as any)?.Body?.stkCallback;
    const checkoutRequestId: string | undefined =
      stkCallback?.CheckoutRequestID;
    if (!checkoutRequestId) {
      throw new BadRequestException('Invalid STK callback structure.');
    }

    const resultCode = Number(stkCallback.ResultCode);
    const resultDesc: string = stkCallback.ResultDesc || 'Unknown result';
    const now = new Date();

    let payment = await this.prisma.payment.findFirst({
      where: { checkoutRequestId },
    });
    for (let attempt = 0; !payment && attempt < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
      payment = await this.prisma.payment.findFirst({
        where: { checkoutRequestId },
      });
    }
    if (!payment) {
      return { ResultCode: 0, ResultDesc: 'Accepted (untracked request)' };
    }
    if (payment.paymentType === PaymentType.TICKET_PAYMENT) {
      return this.ticketStkPayments.handleStkCallback(
        payload,
        checkoutRequestId,
      );
    }
    if (payment.paymentType !== PaymentType.SUBSCRIPTION_PAYMENT) {
      return {
        ResultCode: 0,
        ResultDesc: 'Accepted (unsupported payment type)',
      };
    }
    if (
      payment.status === PaymentStatus.SUCCESS ||
      payment.status === PaymentStatus.FAILED ||
      payment.status === PaymentStatus.MISMATCHED
    ) {
      return { ResultCode: 0, ResultDesc: 'Already processed' };
    }

    const callbackJson = payload as Prisma.InputJsonValue;

    // ── Fix 8 — log STK callback receipt ──
    await this.prisma.paymentEvent
      .create({
        data: {
          paymentId: payment.id,
          eventType: 'STK_CALLBACK_RECEIVED',
          source: 'STK_CALLBACK',
          reason: resultCode === 0 ? 'success' : resultDesc,
          metadata: { resultCode, checkoutRequestId },
        },
      })
      .catch(() => undefined);

    if (resultCode !== 0) {
      await this.prisma.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: {
          status: PaymentStatus.FAILED,
          failureReason: resultDesc,
          rawCallbackPayload: callbackJson,
          processedAt: now,
        },
      });
      // ── Fix 8 — log STK failure ──
      await this.prisma.paymentEvent
        .create({
          data: {
            paymentId: payment.id,
            eventType: 'STK_FAILED',
            source: 'STK_CALLBACK',
            reason: resultDesc,
            metadata: { resultCode },
          },
        })
        .catch(() => undefined);
      return { ResultCode: 0, ResultDesc: 'Failure recorded' };
    }

    const items: Array<{ Name?: string; Value?: string | number }> =
      stkCallback.CallbackMetadata?.Item ?? [];
    const getMeta = (name: string) => items.find((i) => i.Name === name)?.Value;

    const paidAmount = Number(getMeta('Amount') ?? 0);
    const mpesaReceipt = String(getMeta('MpesaReceiptNumber') ?? '')
      .trim()
      .toUpperCase();
    const phoneUsed = String(
      getMeta('PhoneNumber') ?? payment.mpesaPhone ?? '',
    );

    if (!mpesaReceipt) {
      throw new BadRequestException('Missing M-Pesa receipt number.');
    }

    const { organizerId, planId, userId } = this.extractInitMeta(
      payment.rawCallbackPayload,
    );
    if (!organizerId || !planId) {
      throw new BadRequestException('Corrupted payment initiation metadata.');
    }

    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: planId },
    });
    if (!plan) {
      throw new NotFoundException('Target subscription plan not found.');
    }

    if (Math.round(paidAmount) < payment.amountKes) {
      await this.prisma.payment.updateMany({
        where: { id: payment.id, status: PaymentStatus.PENDING },
        data: {
          status: PaymentStatus.MISMATCHED,
          mpesaReceipt,
          mpesaPhone: phoneUsed,
          failureReason: `Expected KES ${payment.amountKes}, received KES ${paidAmount}`,
          rawCallbackPayload: callbackJson,
          processedAt: now,
        },
      });
      // ── Fix 8 — log amount mismatch ──
      await this.prisma.paymentEvent
        .create({
          data: {
            paymentId: payment.id,
            eventType: 'STK_AMOUNT_MISMATCH',
            source: 'STK_CALLBACK',
            receiptCode: mpesaReceipt,
            amountKes: Math.round(paidAmount),
            reason: `Expected KES ${payment.amountKes}, received KES ${paidAmount}`,
          },
        })
        .catch(() => undefined);
      return { ResultCode: 0, ResultDesc: 'Amount mismatch logged' };
    }

    const periodEnd = this.calculatePeriodEnd(now, plan.billingInterval);
    const maskedPhone =
      phoneUsed.length >= 7
        ? `${phoneUsed.slice(0, 5)}***${phoneUsed.slice(-3)}`
        : phoneUsed || null;

    try {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.payment.updateMany({
          where: { id: payment.id, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.SUCCESS,
            mpesaReceipt,
            mpesaPhone: phoneUsed,
            rawCallbackPayload: callbackJson,
            processedAt: now,
          },
        });
        if (claimed.count === 0) {
          throw new ConflictException('ALREADY_PROCESSED');
        }

        await tx.mpesaLedgerTransaction.upsert({
          where: { receiptCode: mpesaReceipt },
          update: {
            amountKes: Math.round(paidAmount),
            accountRef: payment.billReference ?? undefined,
            rawPayload: callbackJson,
          },
          create: {
            receiptCode: mpesaReceipt,
            amountKes: Math.round(paidAmount),
            shortcode: this.config.get<string>('MPESA_SHORTCODE') ?? 'STK',
            accountRef: payment.billReference ?? null,
            payerPhoneMasked: maskedPhone,
            transactionAt: now,
            rawPayload: callbackJson,
            status: MpesaLedgerStatus.ALLOCATED,
          },
        });

        await tx.subscription.updateMany({
          where: { organizerId, status: SubscriptionStatus.ACTIVE },
          data: { status: SubscriptionStatus.CANCELLED, cancelledAt: now },
        });

        const newSubscription = await tx.subscription.create({
          data: {
            organizerId,
            planId: plan.id,
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            gracePeriodEnd: new Date(
              periodEnd.getTime() + 3 * 24 * 60 * 60 * 1000,
            ),
            retryCount: 0,
          },
        });

        await tx.payment.update({
          where: { id: payment.id },
          data: { subscriptionId: newSubscription.id },
        });

        // ── Fix 8 — log subscription activation ──
        await tx.paymentEvent
          .create({
            data: {
              paymentId: payment.id,
              eventType: 'SUBSCRIPTION_ACTIVATED',
              source: 'STK_CALLBACK',
              receiptCode: mpesaReceipt,
              amountKes: Math.round(paidAmount),
              metadata: {
                planCode: plan.code,
                subscriptionId: newSubscription.id,
              },
            },
          })
          .catch(() => undefined);

        await tx.auditLog.create({
          data: {
            userId: userId ?? null,
            action: 'SUBSCRIPTION_UPGRADED',
            entityType: 'Subscription',
            entityId: newSubscription.id,
            changes: {
              planCode: plan.code,
              amountKes: paidAmount,
              mpesaReceipt,
              checkoutRequestId,
            },
          },
        });
      });
    } catch (err: unknown) {
      if (
        err instanceof ConflictException &&
        err.message === 'ALREADY_PROCESSED'
      ) {
        return { ResultCode: 0, ResultDesc: 'Already processed' };
      }
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return { ResultCode: 0, ResultDesc: 'Duplicate receipt ignored' };
      }
      throw err;
    }

    if (userId) {
      await this.notifications
        .create({
          userId,
          title: 'Subscription Activated',
          message: `Your ${plan.name} subscription is now active (Receipt: ${mpesaReceipt}).`,
          type: 'SUBSCRIPTION_ACTIVATED',
          metadata: { planCode: plan.code, mpesaReceipt },
        })
        .catch(() => undefined);
    }

    return { ResultCode: 0, ResultDesc: 'Success' };
  }

  async getPaymentStatus(userId: string, checkoutRequestId: string) {
    const profileId = await this.getOrganizerProfileId(userId);
    const payment = await this.prisma.payment.findFirst({
      where: {
        checkoutRequestId,
        paymentType: PaymentType.SUBSCRIPTION_PAYMENT,
      },
      include: { subscription: { include: { plan: true } } },
    });
    if (!payment) throw new NotFoundException('Payment request not found.');

    const meta = this.extractInitMeta(payment.rawCallbackPayload);
    if (meta.organizerId && meta.organizerId !== profileId) {
      throw new ForbiddenException('Access denied to this payment record.');
    }

    return {
      id: payment.id,
      checkoutRequestId: payment.checkoutRequestId,
      status: payment.status,
      amountKes: payment.amountKes,
      mpesaReceipt: payment.mpesaReceipt,
      failureReason: payment.failureReason,
      processedAt: payment.processedAt,
      updatedAt: payment.updatedAt,
      subscription: payment.subscription ?? null,
    };
  }

  async listSubscriptionPayments(userId: string) {
    const profileId = await this.getOrganizerProfileId(userId);
    return this.prisma.payment.findMany({
      where: {
        paymentType: PaymentType.SUBSCRIPTION_PAYMENT,
        subscription: { organizerId: profileId },
      },
      orderBy: { createdAt: 'desc' },
      include: {
        subscription: {
          include: { plan: { select: { code: true, name: true } } },
        },
      },
    });
  }

  async grantSubscription(
    adminUserId: string,
    organizerUserId: string,
    planCode: string,
    months: number,
  ) {
    if (!Number.isInteger(months) || months < 1 || months > 36) {
      throw new BadRequestException(
        'Subscription duration must be 1–36 months.',
      );
    }
    const organizer = await this.prisma.organizerProfile.findUnique({
      where: { userId: organizerUserId },
      select: { id: true, businessName: true },
    });
    if (!organizer) throw new NotFoundException('Organizer profile not found.');
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: planCode },
    });
    if (!plan || !plan.isActive) {
      throw new NotFoundException('Subscription plan not found.');
    }

    const now = new Date();
    const periodEnd = new Date(now);
    periodEnd.setMonth(periodEnd.getMonth() + months);
    return this.prisma.$transaction(async (tx) => {
      await tx.subscription.updateMany({
        where: {
          organizerId: organizer.id,
          status: SubscriptionStatus.ACTIVE,
        },
        data: {
          status: SubscriptionStatus.CANCELLED,
          cancelledAt: now,
        },
      });
      const subscription = await tx.subscription.create({
        data: {
          organizerId: organizer.id,
          planId: plan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          gracePeriodEnd: new Date(
            periodEnd.getTime() + 3 * 24 * 60 * 60 * 1000,
          ),
        },
        include: { plan: true },
      });
      await tx.auditLog.create({
        data: {
          userId: adminUserId,
          action: 'SUBSCRIPTION_GRANTED',
          entityType: 'Subscription',
          entityId: subscription.id,
          changes: {
            organizerUserId,
            organizerName: organizer.businessName,
            planCode: plan.code,
            months,
          },
        },
      });
      await tx.paymentEvent.create({
        data: {
          eventType: 'SUBSCRIPTION_GRANTED',
          actorId: adminUserId,
          actorRole: 'ADMIN',
          source: 'ADMIN',
          metadata: {
            subscriptionId: subscription.id,
            organizerId: organizer.id,
            planCode: plan.code,
            months,
          },
        },
      });
      return subscription;
    });
  }

  private calculatePeriodEnd(start: Date, interval: BillingInterval): Date {
    const end = new Date(start);
    if (interval === BillingInterval.ANNUAL)
      end.setFullYear(end.getFullYear() + 1);
    else if (interval === BillingInterval.QUARTERLY)
      end.setMonth(end.getMonth() + 3);
    else end.setMonth(end.getMonth() + 1);
    return end;
  }
}
