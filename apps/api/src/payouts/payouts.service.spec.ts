jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
}));

import { ConfigService } from '@nestjs/config';
import { PayoutStatus } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { DarajaService } from '../payments/daraja.service';
import { PrismaService } from '../prisma/prisma.service';
import { PayoutService } from './payouts.service';

describe('PayoutService', () => {
  const txMock = {
    organizerPayout: {
      create: jest.fn(),
      update: jest.fn(),
    },
    payoutLedgerEntry: { createMany: jest.fn() },
    booking: { updateMany: jest.fn() },
    paymentEvent: { createMany: jest.fn() },
  };
  const prismaMock = {
    platformSetting: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
      deleteMany: jest.fn(),
    },
    booking: { findMany: jest.fn(), updateMany: jest.fn() },
    organizerProfile: { findUnique: jest.fn(), update: jest.fn() },
    organizerPayout: {
      create: jest.fn(),
      update: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    payoutLedgerEntry: { findMany: jest.fn(), createMany: jest.fn() },
    paymentMethod: { findFirst: jest.fn() },
    auditLog: { create: jest.fn() },
    $transaction: jest.fn(
      async (callback: (tx: typeof txMock) => Promise<unknown>) =>
        callback(txMock),
    ),
  };
  const notificationsMock = {
    create: jest.fn(),
    notifyAdmins: jest.fn(),
  };
  const darajaMock = {
    formatMsisdn: jest.fn((phone: string) =>
      phone.startsWith('0') ? `254${phone.slice(1)}` : phone,
    ),
    initiateB2C: jest.fn(),
  };
  const configMock = {
    get: jest.fn((key: string) =>
      key === 'MPESA_CALLBACK_SECRET' ? 'sherehe_dev_callback_secret_98765' : '',
    ),
  };
  const originalPayoutsEnabled = process.env.PAYOUTS_ENABLED;
  let service: PayoutService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PAYOUTS_ENABLED = 'true';
    prismaMock.platformSetting.findUnique.mockImplementation(
      ({ where }: { where: { key: string } }) => {
        const values: Record<string, string> = {
          ticket_commission_bps_standard: '600',
          ticket_commission_bps_subscribed: '300',
          payout_minimum_kes: '10',
          payout_maximum_kes: '250000',
        };
        return Promise.resolve(
          values[where.key] ? { value: values[where.key] } : null,
        );
      },
    );
    prismaMock.platformSetting.create.mockResolvedValue({});
    prismaMock.platformSetting.deleteMany.mockResolvedValue({ count: 1 });
    prismaMock.booking.findMany.mockResolvedValue([
      {
        id: 'booking-1',
        eventId: 'event-1',
        totalAmountKes: 1000,
        event: { id: 'event-1', title: 'Concert', organizerId: 'organizer-1' },
      },
    ]);
    prismaMock.organizerProfile.findUnique.mockResolvedValue({
      id: 'organizer-1',
      userId: 'organizer-user-1',
      businessName: 'Organizer',
      payoutPhone: null,
      payoutMethod: {
        isActive: true,
        methodType: 'POCHI',
        phoneNumber: '0712345678',
      },
      paymentMethods: [],
      user: { id: 'organizer-user-1', phone: null },
      subscriptions: [],
    });
    txMock.organizerPayout.create.mockResolvedValue({ id: 'payout-1' });
    txMock.payoutLedgerEntry.createMany.mockResolvedValue({ count: 1 });
    txMock.booking.updateMany.mockResolvedValue({ count: 1 });
    txMock.paymentEvent.createMany.mockResolvedValue({ count: 1 });
    prismaMock.organizerPayout.update.mockResolvedValue({ id: 'payout-1' });
    prismaMock.auditLog.create.mockResolvedValue({});
    darajaMock.initiateB2C.mockImplementation(
      ({ originatorConversationId }: { originatorConversationId: string }) =>
        Promise.resolve({
          ConversationID: 'conversation-1',
          OriginatorConversationID: originatorConversationId,
          ResponseCode: '0',
          ResponseDescription: 'Accepted',
        }),
    );
    configMock.get.mockImplementation(((key: string) => ({ MPESA_B2C_RESULT_URL: 'https://example.test/b2c/result', MPESA_B2C_TIMEOUT_URL: 'https://example.test/b2c/timeout', MPESA_CALLBACK_SECRET: 'sherehe_dev_callback_secret_98765' }[key] ?? '')) as never);
    service = new PayoutService(
      prismaMock as unknown as PrismaService,
      notificationsMock as unknown as NotificationsService,
      darajaMock as unknown as DarajaService,
      configMock as unknown as ConfigService,
    );
  });

  afterEach(() => {
    if (originalPayoutsEnabled === undefined) {
      delete process.env.PAYOUTS_ENABLED;
    } else {
      process.env.PAYOUTS_ENABLED = originalPayoutsEnabled;
    }
  });

  it.each([
    { subscriptions: [], feeRateBps: 600, netKes: 940 },
    {
      subscriptions: [{ id: 'subscription-1' }],
      feeRateBps: 300,
      netKes: 970,
    },
  ])(
    'uses $feeRateBps bps and sends KES $netKes',
    async ({ subscriptions, feeRateBps, netKes }) => {
      prismaMock.organizerProfile.findUnique.mockResolvedValue({
        id: 'organizer-1',
        userId: 'organizer-user-1',
        businessName: 'Organizer',
        payoutPhone: null,
        payoutMethod: {
          isActive: true,
          methodType: 'POCHI',
          phoneNumber: '0712345678',
        },
        paymentMethods: [],
        user: { id: 'organizer-user-1', phone: null },
        subscriptions,
      });

      const result = await service.runMonthlyPayout();

      expect(result).toMatchObject({ processed: 1, skipped: 0, failed: 0 });
      expect(txMock.organizerPayout.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ feeRateBps, netKes }),
        }),
      );
      expect(darajaMock.initiateB2C).toHaveBeenCalledWith(
        expect.objectContaining({
          phoneNumber: '254712345678',
          amountKes: netKes,
        }),
      );
    },
  );

  it('routes payouts above maximum KES to MANUAL_REQUIRED', async () => {
    prismaMock.booking.findMany.mockResolvedValue([
      {
        id: 'booking-big',
        eventId: 'event-1',
        totalAmountKes: 500_000,
        event: { id: 'event-1', title: 'Gala', organizerId: 'organizer-1' },
      },
    ]);

    const result = await service.runMonthlyPayout();

    expect(result).toMatchObject({ processed: 1, skipped: 0, failed: 0 });
    expect(txMock.organizerPayout.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: PayoutStatus.MANUAL_REQUIRED }),
      }),
    );
    expect(darajaMock.initiateB2C).not.toHaveBeenCalled();
    expect(notificationsMock.notifyAdmins).toHaveBeenCalled();
  });

  it('handles B2C callback idempotency and amount mismatch', async () => {
    prismaMock.organizerPayout.findFirst.mockResolvedValueOnce({
      id: 'payout-1',
      status: PayoutStatus.PROCESSING,
      netKes: 940,
    });

    const mismatch = await service.handleB2cCallback(
      {
        Result: {
          ResultCode: 0,
          ConversationID: 'conversation-1',
          TransactionID: 'RKT123',
          ResultParameters: {
            ResultParameter: [
              { Key: 'TransactionReceipt', Value: 'RKT123' },
              { Key: 'TransactionAmount', Value: 500 },
            ],
          },
        },
      },
      'sherehe_dev_callback_secret_98765',
    );
    expect(mismatch).toEqual({
      received: true,
      status: PayoutStatus.PENDING_REVIEW,
    });

    prismaMock.organizerPayout.findFirst.mockResolvedValueOnce({
      id: 'payout-1',
      status: PayoutStatus.COMPLETED,
      netKes: 940,
    });
    const dup = await service.handleB2cCallback(
      { Result: { ResultCode: 0, ConversationID: 'conversation-1' } },
      'sherehe_dev_callback_secret_98765',
    );
    expect(dup).toEqual({ received: true, idempotent: true });
  });

  it('includes payout enablement in admin settings', async () => {
    const settings = [{ key: 'payouts_enabled', value: 'true' }];
    prismaMock.platformSetting.findMany.mockResolvedValue(settings);

    await expect(service.listSettings()).resolves.toEqual(settings);
  });
});