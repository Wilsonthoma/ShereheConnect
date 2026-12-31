import { ConfigService } from '@nestjs/config';
import { DarajaService } from './daraja.service';

describe('DarajaService', () => {
  const config = {
    get: jest.fn(),
    getOrThrow: jest.fn(),
  } as unknown as ConfigService;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('parses B2C result fields from the response and parameter list', () => {
    const service = new DarajaService(config);
    const raw = {
      Result: {
        ConversationID: 'conversation-1',
        OriginatorConversationID: 'originator-1',
        TransactionID: 'transaction-1',
        ResultCode: 0,
        ResultDesc: 'Completed',
        ResultParameters: {
          ResultParameter: [
            { Key: 'TransactionReceipt', Value: 'ABC123XYZ9' },
            { Key: 'TransactionAmount', Value: 940 },
            { Key: 'TransactionCompletedDateTime', Value: '20261230121500' },
            { Key: 'ReceiverPartyPublicName', Value: 'Jane Doe' },
          ],
        },
      },
    };

    expect(service.parseB2CResult(raw)).toMatchObject({
      conversationId: 'conversation-1',
      originatorConversationId: 'originator-1',
      transactionId: 'transaction-1',
      transactionAmount: 940,
      transactionReceipt: 'ABC123XYZ9',
      resultCode: 0,
      success: true,
      completedAt: '20261230121500',
      receiverPublicName: 'Jane Doe',
      raw,
    });
  });

  it('omits Occasion and uses the 20-second B2C request timeout when absent', async () => {
    config.get.mockImplementation((key: string) =>
      key === 'MPESA_ENVIRONMENT' ? 'sandbox' : undefined,
    );
    config.getOrThrow.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        MPESA_CONSUMER_KEY: 'key',
        MPESA_CONSUMER_SECRET: 'secret',
        MPESA_B2C_INITIATOR_NAME: 'initiator',
        MPESA_B2C_SECURITY_CREDENTIAL: 'credential',
        MPESA_SHORTCODE: '123456',
      };
      return values[key];
    });
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'token', expires_in: '3599' }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ConversationID: 'conversation-1',
            OriginatorConversationID: 'originator-1',
            ResponseCode: '0',
            ResponseDescription: 'Accepted',
          }),
          { status: 200 },
        ),
      );
    const timeoutSpy = jest.spyOn(AbortSignal, 'timeout');

    try {
      const service = new DarajaService(config);
      await service.initiateB2C({
        phoneNumber: '254712345678',
        amountKes: 940,
        remarks: 'Monthly payout',
        resultUrl: 'https://example.test/result',
        timeoutUrl: 'https://example.test/timeout',
      });

      const request = fetchMock.mock.calls[1][1];
      expect(JSON.parse(String(request?.body))).not.toHaveProperty('Occasion');
      expect(timeoutSpy).toHaveBeenLastCalledWith(20_000);
    } finally {
      fetchMock.mockRestore();
      timeoutSpy.mockRestore();
    }
  });

  it('sends the STK callback as a query token URL', async () => {
    config.get.mockImplementation((key: string) =>
      key === 'MPESA_ENVIRONMENT' ? 'sandbox' : undefined,
    );
    config.getOrThrow.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        MPESA_CONSUMER_KEY: 'key',
        MPESA_CONSUMER_SECRET: 'secret',
        MPESA_SHORTCODE: '123456',
        MPESA_PASSKEY: 'passkey',
        MPESA_CALLBACK_SECRET: 'test-callback-secret',
        MPESA_CALLBACK_URL:
          'https://example.ngrok-free.dev/payments/mpesa/callback?token=old-value',
      };
      return values[key];
    });
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: 'token', expires_in: '3599' }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ResponseCode: '0',
            ResponseDescription: 'Accepted',
            MerchantRequestID: 'merchant-1',
            CheckoutRequestID: 'checkout-1',
            CustomerMessage: 'Prompt sent',
          }),
          { status: 200 },
        ),
      );

    try {
      const service = new DarajaService(config);
      await service.initiateStkPush({
        phoneNumber: '254712345678',
        amountKes: 1000,
        accountReference: 'SHC-1001',
        transactionDesc: 'Ticket payment',
      });

      const requestBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
      expect(requestBody.CallBackURL).toBe(
        'https://example.ngrok-free.dev/payments/mpesa/callback?token=test-callback-secret',
      );
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('rejects an invalid phone number format', () => {
    const service = new DarajaService(config);
    expect(() => service.formatMsisdn('12345')).toThrow(
      'Provide a valid Kenyan M-Pesa phone number.',
    );
    expect(() => service.formatMsisdn('254712')).toThrow(
      'Provide a valid Kenyan M-Pesa phone number.',
    );
  });

  it('normalizes valid Kenyan phone formats to 254XXXXXXXXX', () => {
    const service = new DarajaService(config);
    expect(service.formatMsisdn('0712345678')).toBe('254712345678');
    expect(service.formatMsisdn('254712345678')).toBe('254712345678');
    expect(service.formatMsisdn('+254712345678')).toBe('254712345678');
    expect(service.formatMsisdn('712345678')).toBe('254712345678');
    expect(service.formatMsisdn('0112345678')).toBe('254112345678');
    expect(service.formatMsisdn('254112345678')).toBe('254112345678');
  });
});