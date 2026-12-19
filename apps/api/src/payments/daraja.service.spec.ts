import { BadRequestException, InternalServerErrorException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DarajaService, StkPushOutcomeUnknownError } from './daraja.service';

type ConfigMock = {
  get: jest.Mock;
  getOrThrow: jest.Mock;
};

function createConfigMock(overrides: Record<string, string> = {}): ConfigMock {
  const values: Record<string, string> = {
    MPESA_ENVIRONMENT: 'sandbox',
    MPESA_CONSUMER_KEY: 'test-key',
    MPESA_CONSUMER_SECRET: 'test-secret',
    MPESA_SHORTCODE: '174379',
    MPESA_PASSKEY: 'test-passkey',
    MPESA_CALLBACK_URL: 'https://example.ngrok-free.dev/payments/mpesa/callback',
    MPESA_CALLBACK_SECRET: 'super-secret-token',
    MPESA_B2C_INITIATOR_NAME: 'testapi',
    MPESA_B2C_SECURITY_CREDENTIAL: 'encrypted-cred',
    ...overrides,
  };

  const get = jest.fn((key: string, defaultValue?: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : defaultValue,
  );

  const getOrThrow = jest.fn((key: string) => {
    if (!Object.prototype.hasOwnProperty.call(values, key)) {
      throw new Error(`Missing config key: ${key}`);
    }
    return values[key];
  });

  return { get, getOrThrow };
}

describe('DarajaService', () => {
  let configMock: ConfigMock;
  let service: DarajaService;
  let fetchSpy: jest.SpyInstance;

  beforeEach(() => {
    configMock = createConfigMock();
    service = new DarajaService(configMock as unknown as ConfigService);
    fetchSpy = jest.spyOn(global, 'fetch' as never);
  });

  afterEach(() => {
    fetchSpy.mockRestore();
    jest.restoreAllMocks();
  });

  describe('formatMsisdn', () => {
    it.each([
      ['0712345678', '254712345678'],
      ['0112345678', '254112345678'],
      ['+254712345678', '254712345678'],
      ['254712345678', '254712345678'],
      ['712345678', '254712345678'],
      ['112345678', '254112345678'],
    ])('normalizes %s to %s', (input, expected) => {
      expect(service.formatMsisdn(input)).toBe(expected);
    });

    it.each(['', '12345', '0812345678', '254612345678', 'abc'])(
      'rejects invalid MSISDN %s',
      (input) => {
        expect(() => service.formatMsisdn(input)).toThrow(BadRequestException);
      },
    );
  });

  describe('initiateStkPush', () => {
    it('fetches OAuth token, attaches callback secret query param, and returns STK response', async () => {
      configMock.getOrThrow.mockImplementation((key: string) => {
        const map: Record<string, string> = {
          MPESA_CONSUMER_KEY: 'ck',
          MPESA_CONSUMER_SECRET: 'cs',
          MPESA_SHORTCODE: '174379',
          MPESA_PASSKEY: 'pk',
          MPESA_CALLBACK_URL:
            'https://example.ngrok-free.dev/payments/mpesa/callback?token=old',
          MPESA_CALLBACK_SECRET: 'fresh-secret',
        };
        return map[key];
      });

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ access_token: 'oauth-token', expires_in: '3600' }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          text: async () =>
            JSON.stringify({
              MerchantRequestID: 'mr-1',
              CheckoutRequestID: 'ws_CO_123',
              ResponseCode: '0',
              ResponseDescription: 'Success',
              CustomerMessage: 'Success. Request accepted for processing',
            }),
        } as Response);

      const result = await service.initiateStkPush({
        phoneNumber: '0712345678',
        amountKes: 500,
        accountReference: 'SHC-BOOK-01',
        transactionDesc: 'Tickets',
      });

      expect(result.CheckoutRequestID).toBe('ws_CO_123');
      const [, stkInit] = fetchSpy.mock.calls[1] as [string, RequestInit];
      const body = JSON.parse(String(stkInit.body)) as { CallBackURL: string };
      expect(body.CallBackURL).toBe(
        'https://example.ngrok-free.dev/payments/mpesa/callback?token=fresh-secret',
      );
    });

    it('throws StkPushOutcomeUnknownError when STK fetch rejects', async () => {
      configMock.get.mockImplementation((_key: string, fallback?: string) =>
        fallback ?? 'sandbox',
      );

      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ access_token: 'oauth-token', expires_in: '3600' }),
        } as Response)
        .mockRejectedValueOnce(new Error('network timeout'));

      await expect(
        service.initiateStkPush({
          phoneNumber: '0712345678',
          amountKes: 500,
          accountReference: 'SHC-BOOK-01',
          transactionDesc: 'Tickets',
        }),
      ).rejects.toThrow(StkPushOutcomeUnknownError);
    });

    it('throws InternalServerErrorException on non-zero Daraja ResponseCode', async () => {
      fetchSpy
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({ access_token: 'oauth-token', expires_in: '3600' }),
        } as Response)
        .mockResolvedValueOnce({
          ok: true,
          text: async () =>
            JSON.stringify({
              ResponseCode: '1',
              ResponseDescription: 'Rejected',
            }),
        } as Response);

      await expect(
        service.initiateStkPush({
          phoneNumber: '0712345678',
          amountKes: 500,
          accountReference: 'SHC-BOOK-01',
          transactionDesc: 'Tickets',
        }),
      ).rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('parseB2CResult', () => {
    it('extracts receipt, amount, and success flag from Daraja B2C envelope', () => {
      const parsed = service.parseB2CResult({
        Result: {
          ConversationID: 'AG_1',
          OriginatorConversationID: 'OC_1',
          TransactionID: 'TX_1',
          ResultCode: 0,
          ResultDesc: 'The service request is processed successfully.',
          ResultParameters: {
            ResultParameter: [
              { Key: 'TransactionAmount', Value: 1200 },
              { Key: 'TransactionReceipt', Value: 'RKT12345' },
              { Key: 'ReceiverPartyPublicName', Value: '254712345678 - Jane Doe' },
            ],
          },
        },
      });

      expect(parsed.success).toBe(true);
      expect(parsed.transactionAmount).toBe(1200);
      expect(parsed.transactionReceipt).toBe('RKT12345');
      expect(parsed.receiverPublicName).toBe('254712345678 - Jane Doe');
    });
  });
});