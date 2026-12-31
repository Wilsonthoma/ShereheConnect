jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
}));

import { ConfigService } from '@nestjs/config';
import { NotificationsService } from '../notifications/notifications.service';
import { DarajaService } from '../payments/daraja.service';
import { PrismaService } from '../prisma/prisma.service';
import { PayoutService } from './payouts.service';

describe('PayoutService monthly commission', () => {
  const txMock = {
    organizerPayout: { create: jest.fn(), updateMany: jest.fn() },
    payoutLedgerEntry: { createMany: jest.fn() },
    booking: { updateMany: jest.fn() },
    paymentEvent: { create: jest.fn() },
  };
  const prismaMock = {
    platformSetting: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    booking: { findMany: jest.fn() },
    organizerProfile: { findUnique: jest.fn() },
    organizerPayout: { updateMany: jest.fn() },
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
  const configMock = { get: jest.fn(() => '') };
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
        totalAmountKes: 1000,
        event: { organizerId: 'organizer-1' },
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
    txMock.paymentEvent.create.mockResolvedValue({});
    prismaMock.organizerPayout.updateMany.mockResolvedValue({ count: 1 });
    darajaMock.initiateB2C.mockImplementation(
      ({ originatorConversationId }: { originatorConversationId: string }) =>
        Promise.resolve({
          ConversationID: 'conversation-1',
          OriginatorConversationID: originatorConversationId,
          ResponseCode: '0',
          ResponseDescription: 'Accepted',
        }),
    );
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
      expect(prismaMock.booking.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            confirmedAt: { lt: expect.any(Date) },
            event: {
              endsAt: { lt: expect.any(Date) },
              paymentMode: 'CENTRAL',
            },
          }),
        }),
      );
    },
  );

  it('includes payout enablement in admin settings', async () => {
    const settings = [{ key: 'payouts_enabled', value: 'true' }];
    prismaMock.platformSetting.findMany.mockResolvedValue(settings);

    await expect(service.listSettings()).resolves.toEqual(settings);
    expect(prismaMock.platformSetting.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          key: {
            in: expect.arrayContaining(['payouts_enabled']),
          },
        },
      }),
    );
  });
});
