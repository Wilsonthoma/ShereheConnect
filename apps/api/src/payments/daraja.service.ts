import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';

export interface StkPushResponse {
  MerchantRequestID: string;
  CheckoutRequestID: string;
  ResponseCode: string;
  ResponseDescription: string;
  CustomerMessage: string;
}

export class StkPushOutcomeUnknownError extends Error {
  constructor() {
    super('The M-Pesa STK initiation outcome could not be confirmed.');
    this.name = StkPushOutcomeUnknownError.name;
  }
}

export class B2cPushOutcomeUnknownError extends Error {
  constructor() {
    super('The M-Pesa B2C initiation outcome could not be confirmed.');
    this.name = B2cPushOutcomeUnknownError.name;
  }
}

export interface B2cPushResponse {
  ConversationID: string;
  OriginatorConversationID: string;
  ResponseCode: string;
  ResponseDescription: string;
}

export interface ParsedB2cResult {
  conversationId: string;
  originatorConversationId: string;
  transactionId: string;
  transactionAmount: number;
  transactionReceipt: string;
  resultCode: number;
  resultDesc: string;
  success: boolean;
  parameters: Record<string, unknown>;
  completedAt: string | null;
  receiverPublicName: string | null;
  raw: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const KENYAN_MSISDN_REGEX = /^254[17]\d{8}$/;

@Injectable()
export class DarajaService {
  private readonly logger = new Logger(DarajaService.name);
  private cachedToken: { token: string; expiresAt: number } | null = null;
  private tokenInFlight: Promise<string> | null = null;

  constructor(private readonly config: ConfigService) {}

  private get baseUrl(): string {
    return this.config.get<string>('MPESA_ENVIRONMENT', 'sandbox') ===
      'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';
  }

  /**
   * Normalize a Kenyan phone number to 2547XXXXXXXX or 2541XXXXXXXX.
   * Accepts: 07..., 01..., 7..., 1..., +2547..., 2547...
   * Throws BadRequestException for anything else.
   */
  formatMsisdn(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    let normalized: string;
    if (digits.startsWith('254') && digits.length === 12) {
      normalized = digits;
    } else if (digits.startsWith('0') && digits.length === 10) {
      normalized = `254${digits.slice(1)}`;
    } else if (digits.length === 9 && /^[17]/.test(digits)) {
      normalized = `254${digits}`;
    } else {
      throw new BadRequestException(
        'Provide a valid Kenyan M-Pesa phone number.',
      );
    }
    if (!KENYAN_MSISDN_REGEX.test(normalized)) {
      throw new BadRequestException(
        'Provide a valid Kenyan M-Pesa phone number.',
      );
    }
    return normalized;
  }

  private getTimestamp(): string {
    const eat = new Date(Date.now() + 3 * 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
      `${eat.getUTCFullYear()}` +
      `${pad(eat.getUTCMonth() + 1)}` +
      `${pad(eat.getUTCDate())}` +
      `${pad(eat.getUTCHours())}` +
      `${pad(eat.getUTCMinutes())}` +
      `${pad(eat.getUTCSeconds())}`
    );
  }

  /**
   * Builds the STK CallbackURL with the callback secret attached as `?token=`.
   * Accepts MPESA_CALLBACK_URL ending with `/payments/mpesa/callback` or `/payments/mpesa/stk-callback`.
   */
  private getStkCallbackUrl(): string {
    let callbackUrl: URL;
    try {
      callbackUrl = new URL(this.config.getOrThrow<string>('MPESA_CALLBACK_URL'));
    } catch {
      throw new InternalServerErrorException(
        'MPESA_CALLBACK_URL must be a valid callback URL.',
      );
    }

    const callbackSecret = this.config
      .getOrThrow<string>('MPESA_CALLBACK_SECRET')
      .trim();
    if (!callbackSecret) {
      throw new InternalServerErrorException(
        'MPESA_CALLBACK_SECRET is required for STK callbacks.',
      );
    }

    const allowedPaths = [
      '/payments/mpesa/callback',
      '/payments/mpesa/stk-callback',
    ];
    const matchedPath = allowedPaths.find((p) =>
      callbackUrl.pathname.endsWith(p),
    );
    if (!matchedPath) {
      throw new InternalServerErrorException(
        `MPESA_CALLBACK_URL must end with ${allowedPaths.join(' or ')}.`,
      );
    }
    callbackUrl.pathname = matchedPath;

    callbackUrl.search = '';
    callbackUrl.searchParams.set('token', callbackSecret);
    callbackUrl.hash = '';
    return callbackUrl.toString();
  }

  private async fetchAccessToken(): Promise<string> {
    const consumerKey = this.config.getOrThrow<string>('MPESA_CONSUMER_KEY');
    const consumerSecret = this.config.getOrThrow<string>(
      'MPESA_CONSUMER_SECRET',
    );
    const auth = Buffer.from(`${consumerKey}:${consumerSecret}`).toString(
      'base64',
    );

    const res = await fetch(
      `${this.baseUrl}/oauth/v1/generate?grant_type=client_credentials`,
      {
        method: 'GET',
        headers: { Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(10_000),
      },
    );

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      this.logger.error(`Daraja OAuth failed: ${res.status} ${text}`);
      throw new InternalServerErrorException(
        'Failed to authenticate with M-Pesa gateway.',
      );
    }

    const data = (await res.json()) as {
      access_token: string;
      expires_in: string;
    };
    const expiresInSec = Number.parseInt(data.expires_in || '3599', 10) || 3599;

    this.cachedToken = {
      token: data.access_token,
      expiresAt: Date.now() + Math.max(30, expiresInSec - 60) * 1000,
    };

    return data.access_token;
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt) {
      return this.cachedToken.token;
    }
    if (!this.tokenInFlight) {
      this.tokenInFlight = this.fetchAccessToken().finally(() => {
        this.tokenInFlight = null;
      });
    }
    return this.tokenInFlight;
  }

  async initiateStkPush(params: {
    phoneNumber: string;
    amountKes: number;
    accountReference: string;
    transactionDesc: string;
  }): Promise<StkPushResponse> {
    const token = await this.getAccessToken();
    const shortCode = this.config.getOrThrow<string>('MPESA_SHORTCODE');
    const passkey = this.config.getOrThrow<string>('MPESA_PASSKEY');
    const callbackUrl = this.getStkCallbackUrl();

    const timestamp = this.getTimestamp();
    const password = Buffer.from(`${shortCode}${passkey}${timestamp}`).toString(
      'base64',
    );
    const msisdn = this.formatMsisdn(params.phoneNumber);

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/mpesa/stkpush/v1/processrequest`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          BusinessShortCode: shortCode,
          Password: password,
          Timestamp: timestamp,
          TransactionType: 'CustomerPayBillOnline',
          Amount: Math.round(params.amountKes),
          PartyA: msisdn,
          PartyB: shortCode,
          PhoneNumber: msisdn,
          CallBackURL: callbackUrl,
          AccountReference: params.accountReference.slice(0, 12),
          TransactionDesc: params.transactionDesc.slice(0, 13),
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new StkPushOutcomeUnknownError();
    }

    let rawText: string;
    try {
      rawText = await res.text();
    } catch {
      throw new StkPushOutcomeUnknownError();
    }
    let data: Record<string, any> = {};
    try {
      data = rawText ? (JSON.parse(rawText) as Record<string, any>) : {};
    } catch {
      this.logger.error(`Non-JSON STK response (${res.status}).`);
      throw new StkPushOutcomeUnknownError();
    }

    if (!res.ok || data.ResponseCode !== '0') {
      this.logger.error(`STK Push rejected: ${JSON.stringify(data)}`);
      throw new InternalServerErrorException(
        data.errorMessage ||
          data.ResponseDescription ||
          'M-Pesa STK Push initiation failed.',
      );
    }

    if (
      typeof data.CheckoutRequestID !== 'string' ||
      typeof data.MerchantRequestID !== 'string' ||
      typeof data.CustomerMessage !== 'string'
    ) {
      throw new StkPushOutcomeUnknownError();
    }

    return data as StkPushResponse;
  }

  async initiateB2C(params: {
    phoneNumber: string;
    amountKes: number;
    remarks: string;
    occasion?: string;
    resultUrl: string;
    timeoutUrl: string;
    originatorConversationId?: string;
  }): Promise<B2cPushResponse> {
    const token = await this.getAccessToken();
    const originatorConversationId =
      params.originatorConversationId ?? randomUUID();
    const requestBody: Record<string, string | number> = {
      OriginatorConversationID: originatorConversationId,
      InitiatorName: this.config.getOrThrow<string>('MPESA_B2C_INITIATOR_NAME'),
      SecurityCredential: this.config.getOrThrow<string>(
        'MPESA_B2C_SECURITY_CREDENTIAL',
      ),
      CommandID: 'BusinessPayment',
      Amount: Math.round(params.amountKes),
      PartyA: this.config.getOrThrow<string>('MPESA_SHORTCODE'),
      PartyB: this.formatMsisdn(params.phoneNumber),
      Remarks: params.remarks.slice(0, 100),
      QueueTimeOutURL: params.timeoutUrl,
      ResultURL: params.resultUrl,
    };
    if (params.occasion) {
      requestBody.Occasion = params.occasion.slice(0, 100);
    }
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/mpesa/b2c/v3/paymentrequest`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new B2cPushOutcomeUnknownError();
    }

    let rawText: string;
    try {
      rawText = await res.text();
    } catch {
      throw new B2cPushOutcomeUnknownError();
    }
    let data: Record<string, unknown>;
    try {
      const parsed: unknown = rawText ? JSON.parse(rawText) : {};
      data = isRecord(parsed) ? parsed : {};
    } catch {
      this.logger.error(`Non-JSON B2C response (${res.status}): ${rawText}`);
      throw new B2cPushOutcomeUnknownError();
    }

    if (!res.ok) {
      throw new B2cPushOutcomeUnknownError();
    }
    if (String(data.ResponseCode) !== '0') {
      const errorMessage =
        typeof data.errorMessage === 'string' ? data.errorMessage : undefined;
      const responseDescription =
        typeof data.ResponseDescription === 'string'
          ? data.ResponseDescription
          : undefined;
      throw new InternalServerErrorException(
        errorMessage || responseDescription || 'M-Pesa B2C initiation failed.',
      );
    }
    if (
      typeof data.ConversationID !== 'string' ||
      typeof data.OriginatorConversationID !== 'string' ||
      typeof data.ResponseCode !== 'string' ||
      typeof data.ResponseDescription !== 'string'
    ) {
      throw new B2cPushOutcomeUnknownError();
    }
    return {
      ConversationID: data.ConversationID,
      OriginatorConversationID: data.OriginatorConversationID,
      ResponseCode: data.ResponseCode,
      ResponseDescription: data.ResponseDescription,
    };
  }

  parseB2CResult(payload: unknown): ParsedB2cResult {
    const envelope = isRecord(payload) ? payload : {};
    const root = isRecord(envelope.Result) ? envelope.Result : {};
    const resultParameters = isRecord(root.ResultParameters)
      ? root.ResultParameters
      : {};
    const rawParameters = resultParameters.ResultParameter;
    const parameters: Record<string, unknown> = {};
    const parameterItems = Array.isArray(rawParameters)
      ? rawParameters
      : isRecord(rawParameters)
        ? [rawParameters]
        : [];
    for (const item of parameterItems) {
      if (isRecord(item) && item.Key != null) {
        parameters[String(item.Key)] = item.Value;
      }
    }
    const resultCode = Number(root.ResultCode ?? 1);
    return {
      conversationId: String(root.ConversationID ?? ''),
      originatorConversationId: String(root.OriginatorConversationID ?? ''),
      transactionId: String(
        root.TransactionID ?? parameters.TransactionID ?? '',
      ),
      transactionAmount: Number(parameters.TransactionAmount ?? 0) || 0,
      transactionReceipt: String(parameters.TransactionReceipt ?? ''),
      resultCode,
      resultDesc: String(root.ResultDesc ?? ''),
      success: resultCode === 0,
      parameters,
      completedAt:
        parameters.TransactionCompletedDateTime == null
          ? null
          : String(parameters.TransactionCompletedDateTime),
      receiverPublicName:
        parameters.ReceiverPartyPublicName == null
          ? null
          : String(parameters.ReceiverPartyPublicName),
      raw: payload,
    };
  }
}