import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { DarajaService, StkPushOutcomeUnknownError } from './daraja.service';
import { TicketStkPaymentService } from './ticket-stk-payment.service';

describe('TicketStkPaymentService', () => {
  const payment = {
    id: 'payment-1',
    bookingId: 'booking-1',
    amountKes: 1000,
    mpesaPhone: '254712345678',
    billReference: 'SHC-1001',
    checkoutRequestId: 'checkout-1',
    status: 'PENDING',
    createdAt: new Date(),
  };
  const txMock = {
    payment: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    paymentEvent: { create: jest.fn() },
    mpesaLedgerTransaction: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    booking: { findUnique: jest.fn(), update: jest.fn() },
    $queryRaw: jest.fn(),
  };
  const prismaMock = {
    payment: { findFirst: jest.fn(), create: jest.fn() },
    booking: { findUnique: jest.fn() },
    paymentEvent: { create: jest.fn() },
    $transaction: jest.fn(
      async (callback: (tx: typeof txMock) => Promise<unknown>) =>
        callback(txMock),
    ),
  };
  const darajaMock = {
    formatMsisdn: jest.fn(),
    initiateStkPush: jest.fn(),
  };
  const bookingsMock = {
    confirmBookingPayment: jest.fn(),
    failPendingBookingChange: jest.fn(),
    creditLateBookingChangePayment: jest.fn(),
  };
  const notificationsMock = { create: jest.fn() };
  let service: TicketStkPaymentService;

  const successPayload = {
    Body: {
      stkCallback: {
        CheckoutRequestID: 'checkout-1',
        ResultCode: 0,
        ResultDesc: 'Success',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: 1000 },
            { Name: 'MpesaReceiptNumber', Value: 'ABC123XYZ9' },
            { Name: 'PhoneNumber', Value: 254712345678 },
          ],
        },
      },
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    prismaMock.payment.findFirst
      .mockResolvedValueOnce({ ...payment, createdAt: new Date() })
      .mockResolvedValueOnce(null);
    txMock.payment.updateMany.mockResolvedValue({ count: 1 });
    txMock.payment.findUnique.mockResolvedValue({ status: 'PENDING' });
    txMock.paymentEvent.create.mockResolvedValue({});
    txMock.payment.create.mockResolvedValue({ id: 'payment-1' });
    txMock.payment.findFirst.mockResolvedValue(null);
    txMock.$queryRaw.mockResolvedValue([]);
    txMock.mpesaLedgerTransaction.findUnique.mockResolvedValue(null);
    txMock.mpesaLedgerTransaction.upsert.mockResolvedValue({});
    txMock.booking.findUnique.mockResolvedValue({
      id: 'booking-1',
      attendeeId: 'user-1',
      bookingReference: 'SHC-1001',
      amountDueKes: 1000,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 30_000),
    });
    txMock.booking.update.mockResolvedValue({});
    prismaMock.booking.findUnique.mockResolvedValue({ attendeeId: 'user-1' });
    bookingsMock.confirmBookingPayment.mockResolvedValue({});
    bookingsMock.failPendingBookingChange.mockResolvedValue(undefined);
    bookingsMock.creditLateBookingChangePayment.mockResolvedValue(null);
    notificationsMock.create.mockResolvedValue({});
    service = new TicketStkPaymentService(
      prismaMock as unknown as PrismaService,
      darajaMock as unknown as DarajaService,
      bookingsMock as unknown as BookingsService,
      notificationsMock as unknown as NotificationsService,
    );
  });

  it('starts central STK for an in-hold booking in the legacy verification state', async () => {
    txMock.booking.findUnique.mockResolvedValueOnce({
      id: 'booking-1',
      attendeeId: 'user-1',
      bookingReference: 'SHC-1001',
      amountDueKes: 1000,
      status: 'PENDING_VERIFICATION',
      expiresAt: new Date(Date.now() + 30_000),
    });
    txMock.payment.findFirst
      .mockReset()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    darajaMock.formatMsisdn.mockReturnValue('254712345678');
    darajaMock.initiateStkPush.mockResolvedValue({
      CheckoutRequestID: 'checkout-1',
      MerchantRequestID: 'merchant-1',
      CustomerMessage: 'Prompt sent',
    });
    txMock.payment.create.mockResolvedValue({ id: 'payment-1' });

    await expect(
      service.initiate('user-1', 'booking-1', '0712345678'),
    ).resolves.toMatchObject({
      paymentId: 'payment-1',
      checkoutRequestId: 'checkout-1',
      status: 'PENDING',
      promptWindowSeconds: 60,
    });
  });

  it('reuses an active M-Pesa prompt instead of issuing a duplicate', async () => {
    txMock.payment.findFirst.mockReset().mockResolvedValueOnce({
      ...payment,
      createdAt: new Date(),
      failureReason: null,
      merchantRequestId: 'merchant-existing',
    });

    await expect(
      service.initiate('user-1', 'booking-1', '0712345678'),
    ).resolves.toMatchObject({
      paymentId: 'payment-1',
      checkoutRequestId: 'checkout-1',
      merchantRequestId: 'merchant-existing',
      status: 'PENDING',
    });

    expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(darajaMock.initiateStkPush).not.toHaveBeenCalled();
    expect(txMock.payment.create).not.toHaveBeenCalled();
  });

  it('keeps a stale prompt under review instead of starting a second prompt', async () => {
    const reservationExpiresAt = new Date(Date.now() + 3 * 60_000);
    txMock.booking.findUnique.mockResolvedValueOnce({
      id: 'booking-1',
      attendeeId: 'user-1',
      bookingReference: 'SHC-1001',
      amountDueKes: 1000,
      status: 'PENDING',
      expiresAt: reservationExpiresAt,
    });
    txMock.payment.findFirst.mockReset().mockResolvedValueOnce({
      id: 'payment-old',
      bookingId: 'booking-1',
      status: 'PENDING',
      createdAt: new Date(Date.now() - 65_000),
      failureReason: null,
      checkoutRequestId: 'checkout-old',
      merchantRequestId: 'merchant-old',
      amountKes: 1000,
      mpesaPhone: '254712345678',
    });

    await expect(
      service.initiate('user-1', 'booking-1', '0712345678'),
    ).resolves.toMatchObject({
      paymentId: 'payment-old',
      checkoutRequestId: 'checkout-old',
      status: 'PENDING_REVIEW',
      customerMessage: expect.stringContaining('Do not send another prompt'),
    });

    expect(txMock.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'payment-old',
          OR: expect.arrayContaining([
            { status: 'PENDING' },
            expect.objectContaining({ status: 'FAILED' }),
          ]),
        },
        data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
      }),
    );
    expect(bookingsMock.failPendingBookingChange).not.toHaveBeenCalled();
    expect(darajaMock.initiateStkPush).not.toHaveBeenCalled();
    expect(txMock.payment.create).not.toHaveBeenCalled();
  });

  it('records an unknown initiation result as review and never offers another prompt', async () => {
    darajaMock.formatMsisdn.mockReturnValue('254712345678');
    darajaMock.initiateStkPush.mockRejectedValue(
      new StkPushOutcomeUnknownError(),
    );

    await expect(
      service.initiate('user-1', 'booking-1', '0712345678'),
    ).resolves.toMatchObject({
      paymentId: 'payment-1',
      checkoutRequestId: null,
      status: 'PENDING_REVIEW',
      customerMessage: expect.stringContaining('Do not send another prompt'),
    });

    expect(txMock.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PENDING' }),
      }),
    );
    expect(txMock.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
      }),
    );
  });

  it('marks an expired 60-second prompt as pending review and does not allow retry', async () => {
    prismaMock.payment.findFirst.mockReset().mockResolvedValueOnce({
      id: 'payment-old',
      bookingId: 'booking-1',
      checkoutRequestId: 'checkout-old',
      status: 'PENDING',
      amountKes: 1000,
      mpesaReceipt: null,
      failureReason: null,
      processedAt: null,
      updatedAt: new Date(Date.now() - 65_000),
      createdAt: new Date(Date.now() - 65_000),
      booking: {
        attendeeId: 'user-1',
        status: 'PENDING',
        amountDueKes: 1000,
        expiresAt: new Date(Date.now() + 2 * 60_000),
      },
    });

    await expect(
      service.getStatus('user-1', 'booking-1', 'checkout-old'),
    ).resolves.toMatchObject({
      paymentId: 'payment-old',
      checkoutRequestId: 'checkout-old',
      status: 'PENDING_REVIEW',
      bookingStatus: 'PENDING',
      canRetryPayment: false,
      promptWindowSeconds: 60,
    });
    expect(txMock.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'payment-old',
          OR: expect.arrayContaining([
            { status: 'PENDING' },
            expect.objectContaining({ status: 'FAILED' }),
          ]),
        },
        data: expect.objectContaining({ status: 'PENDING_REVIEW' }),
      }),
    );
  });

  it('allocates successful STK receipts and confirms the booking atomically', async () => {
    const result = await service.handleStkCallback(
      successPayload,
      'checkout-1',
    );

    expect(result).toEqual({ ResultCode: 0, ResultDesc: 'Success' });
    expect(txMock.mpesaLedgerTransaction.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          receiptCode: 'ABC123XYZ9',
          amountKes: 1000,
          claimedBookingId: 'booking-1',
        }),
      }),
    );
    expect(txMock.booking.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          claimedReceiptCode: 'ABC123XYZ9',
          settlementStatus: 'UNSETTLED',
        }),
      }),
    );
    expect(bookingsMock.confirmBookingPayment).toHaveBeenCalledWith(
      'booking-1',
      txMock,
    );
  });

  it('processes a delayed success callback for a prompt already under review', async () => {
    prismaMock.payment.findFirst
      .mockReset()
      .mockResolvedValueOnce({
        ...payment,
        status: 'PENDING_REVIEW',
        createdAt: new Date(Date.now() - 65_000),
      })
      .mockResolvedValueOnce(null);

    await expect(
      service.handleStkCallback(successPayload, 'checkout-1'),
    ).resolves.toEqual({ ResultCode: 0, ResultDesc: 'Success' });

    expect(txMock.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'payment-1',
          OR: expect.arrayContaining([
            expect.objectContaining({
              status: { in: ['PENDING', 'PENDING_REVIEW'] },
            }),
          ]),
        }),
        data: expect.objectContaining({ status: 'SUCCESS' }),
      }),
    );
    expect(bookingsMock.confirmBookingPayment).toHaveBeenCalledWith(
      'booking-1',
      txMock,
    );
  });

  it('accepts a late success callback for a timeout previously marked failed', async () => {
    prismaMock.payment.findFirst
      .mockReset()
      .mockResolvedValueOnce({
        ...payment,
        status: 'FAILED',
        failureReason: 'M-Pesa STK prompt window (60s) expired',
      })
      .mockResolvedValueOnce(null);

    await expect(
      service.handleStkCallback(successPayload, 'checkout-1'),
    ).resolves.toEqual({ ResultCode: 0, ResultDesc: 'Success' });

    expect(txMock.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'payment-1',
          OR: expect.arrayContaining([
            expect.objectContaining({
              status: 'FAILED',
              failureReason: {
                startsWith: 'M-Pesa STK prompt window',
              },
            }),
          ]),
        }),
        data: expect.objectContaining({ status: 'SUCCESS' }),
      }),
    );
  });

  it('rejects callbacks whose checkout id does not match the payment being handled', async () => {
    await expect(
      service.handleStkCallback(
        {
          Body: {
            stkCallback: {
              ...successPayload.Body.stkCallback,
              CheckoutRequestID: 'another-checkout',
            },
          },
        },
        'checkout-1',
      ),
    ).rejects.toThrow('does not match the payment');
    expect(prismaMock.payment.findFirst).not.toHaveBeenCalled();
  });

  it('records an amount mismatch without issuing tickets', async () => {
    const payload = {
      Body: {
        stkCallback: {
          CheckoutRequestID: 'checkout-1',
          ResultCode: 0,
          ResultDesc: 'Success',
          CallbackMetadata: {
            Item: [
              { Name: 'Amount', Value: 900 },
              { Name: 'MpesaReceiptNumber', Value: 'ABC123XYZ9' },
            ],
          },
        },
      },
    };

    const result = await service.handleStkCallback(payload, 'checkout-1');

    expect(result).toEqual({
      ResultCode: 0,
      ResultDesc: 'Amount mismatch logged',
    });
    expect(txMock.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'MISMATCHED' }),
      }),
    );
    expect(bookingsMock.confirmBookingPayment).not.toHaveBeenCalled();
  });
});
