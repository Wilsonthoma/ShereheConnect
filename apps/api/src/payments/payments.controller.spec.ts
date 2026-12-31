jest.mock('../auth/guards/jwt-auth.guard', () => ({
  JwtAuthGuard: class JwtAuthGuardMock {},
}));
jest.mock('../auth/guards/roles.guard', () => ({
  RolesGuard: class RolesGuardMock {},
}));

import { C2bInboundService } from './c2b-inbound.service';
import { PaymentsController } from './payments.controller';
import { SubscriptionsPaymentService } from './subscriptions-payment.service';

describe('PaymentsController', () => {
  it('forwards a legacy query-token STK callback for an already-issued prompt', async () => {
    const result = { ResultCode: 0, ResultDesc: 'Success' };
    const subscriptionsPayment = {
      handleStkCallback: jest.fn().mockResolvedValue(result),
    };
    const controller = new PaymentsController(
      subscriptionsPayment as unknown as SubscriptionsPaymentService,
      {} as C2bInboundService,
    );
    const payload = { Body: { stkCallback: { CheckoutRequestID: 'checkout-1' } } };

    await expect(
      controller.mpesaCallbackWithQueryToken(payload, 'callback-secret'),
    ).resolves.toBe(result);
    expect(subscriptionsPayment.handleStkCallback).toHaveBeenCalledWith(
      payload,
      'callback-secret',
    );
  });
});
