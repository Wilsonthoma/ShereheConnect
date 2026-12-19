import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';

jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class MockJwtAuthGuard {},
}));

import { PrismaService } from '../prisma/prisma.service';
import { PaymentsController } from '../payments/payments.controller';
import { SubscriptionsPaymentService } from '../payments/subscriptions-payment.service';
import { TicketStkPaymentService } from '../payments/ticket-stk-payment.service';
import { C2bCallbackPayload, C2bInboundService } from '../payments/c2b-inbound.service';

describe('PaymentsController', () => {
  let controller: PaymentsController;
  let subscriptionsPayment: { handleStkCallback: jest.Mock };
  let ticketStkPayment: { handleStkCallback: jest.Mock };
  let c2bInbound: {
    verifyCallbackSecret: jest.Mock;
    handleValidation: jest.Mock;
    handleConfirmation: jest.Mock;
  };
  let prisma: {
    payment: { findFirst: jest.Mock };
    paymentEvent: { create: jest.Mock };
    paymentClaim: { findFirst: jest.Mock; update: jest.Mock };
  };

  beforeEach(async () => {
    subscriptionsPayment = {
      handleStkCallback: jest
        .fn()
        .mockResolvedValue({ ResultCode: 0, ResultDesc: 'Accepted' }),
    };
    ticketStkPayment = {
      handleStkCallback: jest
        .fn()
        .mockResolvedValue({ ResultCode: 0, ResultDesc: 'Accepted' }),
    };
    c2bInbound = {
      verifyCallbackSecret: jest.fn(),
      handleValidation: jest
        .fn()
        .mockResolvedValue({ ResultCode: 0, ResultDesc: 'Accepted' }),
      handleConfirmation: jest
        .fn()
        .mockResolvedValue({ ResultCode: 0, ResultDesc: 'Accepted' }),
    };
    prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      paymentEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
      paymentClaim: {
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
    };

    const configValues: Record<string, string> = {
      MPESA_CALLBACK_SECRET: 'callback-secret',
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [PaymentsController],
      providers: [
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => configValues[key]),
            getOrThrow: jest.fn((key: string) => {
              if (!(key in configValues)) {
                throw new Error(`Missing config key: ${key}`);
              }
              return configValues[key];
            }),
          },
        },
        { provide: SubscriptionsPaymentService, useValue: subscriptionsPayment },
        { provide: TicketStkPaymentService, useValue: ticketStkPayment },
        { provide: C2bInboundService, useValue: c2bInbound },
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    controller = moduleRef.get(PaymentsController);
  });

  it('rejects STK callbacks with an invalid token', async () => {
    const payload = {
      Body: { stkCallback: { CheckoutRequestID: 'ws_CO_1', ResultCode: 0 } },
    };

    await expect(
      controller.mpesaCallback(payload, 'wrong-token'),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('routes ticket STK callbacks to TicketStkPaymentService when CheckoutRequestID matches', async () => {
    prisma.payment.findFirst.mockResolvedValueOnce({
      id: 'pay-ticket-1',
      paymentType: 'TICKET_PAYMENT',
      checkoutRequestId: 'ws_CO_TICKET_1',
    });
    ticketStkPayment.handleStkCallback.mockResolvedValueOnce({
      handled: true,
      ResultCode: 0,
      ResultDesc: 'Accepted',
    });

    const payload = {
      Body: {
        stkCallback: {
          MerchantRequestID: 'mr-1',
          CheckoutRequestID: 'ws_CO_TICKET_1',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
        },
      },
    };

    const res = await controller.mpesaCallback(payload, 'callback-secret');

    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          checkoutRequestId: 'ws_CO_TICKET_1',
        }),
      }),
    );
    expect(ticketStkPayment.handleStkCallback).toHaveBeenCalledWith(payload, 'ws_CO_TICKET_1');
    expect(subscriptionsPayment.handleStkCallback).not.toHaveBeenCalled();
    expect(res).toEqual({
      handled: true,
      ResultCode: 0,
      ResultDesc: 'Accepted',
    });
  });

  it('falls back to SubscriptionsPaymentService for non-ticket STK callbacks', async () => {
    prisma.payment.findFirst.mockResolvedValueOnce(null);
    ticketStkPayment.handleStkCallback.mockResolvedValueOnce({ handled: false });

    const payload = {
      Body: {
        stkCallback: {
          MerchantRequestID: 'mr-2',
          CheckoutRequestID: 'ws_CO_SUB_1',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
        },
      },
    };

    await controller.mpesaCallback(payload, 'callback-secret');

    expect(ticketStkPayment.handleStkCallback).not.toHaveBeenCalled();
    expect(subscriptionsPayment.handleStkCallback).toHaveBeenCalledWith(payload, 'callback-secret');
  });

  it('verifies secret and forwards C2B validation and confirmation payloads', async () => {
    const payload = {
      TransactionType: 'Pay Bill',
      TransID: 'RKT_TEST_1',
      TransAmount: '1000',
      BusinessShortCode: '174379',
      BillRefNumber: 'SHC-123',
      MSISDN: '254712345678',
    } as unknown as C2bCallbackPayload;

    await controller.c2bValidation(payload, 'callback-secret');
    await controller.c2bConfirmation(payload, 'callback-secret');

    expect(c2bInbound.verifyCallbackSecret).toHaveBeenNthCalledWith(
      1,
      'callback-secret',
    );
    expect(c2bInbound.verifyCallbackSecret).toHaveBeenNthCalledWith(
      2,
      'callback-secret',
    );
    expect(c2bInbound.handleValidation).toHaveBeenCalledWith(payload);
    expect(c2bInbound.handleConfirmation).toHaveBeenCalledWith(payload);
  });
});