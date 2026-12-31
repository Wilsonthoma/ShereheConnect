import { BookingsService } from '../bookings/bookings.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { DarajaService } from './daraja.service';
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
  };
  const txMock = {
    payment: { updateMany: jest.fn() },
    paymentEvent: { create: jest.fn() },
    mpesaLedgerTransaction: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    booking: { update: jest.fn() },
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
      .mockResolvedValueOnce(payment)
      .mockResolvedValueOnce(null);
    txMock.payment.updateMany.mockResolvedValue({ count: 1 });
    txMock.paymentEvent.create.mockResolvedValue({});
    txMock.mpesaLedgerTransaction.findUnique.mockResolvedValue(null);
    txMock.mpesaLedgerTransaction.upsert.mockResolvedValue({});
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
    prismaMock.booking.findUnique.mockResolvedValueOnce({
      id: 'booking-1',
      attendeeId: 'user-1',
      bookingReference: 'SHC-1001',
      totalAmountKes: 1000,
      status: 'PENDING_VERIFICATION',
      expiresAt: new Date(Date.now() + 30_000),
      event: { title: 'Community Concert' },
    });
    prismaMock.payment.findFirst.mockReset().mockResolvedValueOnce(null);
    darajaMock.formatMsisdn.mockReturnValue('254712345678');
    darajaMock.initiateStkPush.mockResolvedValue({
      CheckoutRequestID: 'checkout-1',
      MerchantRequestID: 'merchant-1',
      CustomerMessage: 'Prompt sent',
    });
    prismaMock.payment.create.mockResolvedValue({ id: 'payment-1' });
    prismaMock.paymentEvent.create.mockResolvedValue({});

    await expect(
      service.initiate('user-1', 'booking-1', '0712345678'),
    ).resolves.toMatchObject({
      paymentId: 'payment-1',
      checkoutRequestId: 'checkout-1',
    });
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
