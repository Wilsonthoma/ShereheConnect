import { getToken, refreshAccessToken } from '@/lib/auth';

export type BookingStatus =
  | 'PENDING'
  | 'PENDING_VERIFICATION'
  | 'PAYMENT_RECEIVED'
  | 'CONFIRMED'
  | 'EXPIRED'
  | 'FAILED'
  | 'CANCELLED'
  | 'CHECKED_IN';

export type TicketStatus = 'ISSUED' | 'CHECKED_IN' | 'SCANNED' | 'REVOKED';

export type VerificationAttemptStatus = 'PENDING' | 'CONFIRMED' | 'TIMED_OUT' | 'REJECTED';

/**
 * Response from POST /bookings/:id/verify-sms and
 * GET /bookings/:id/verify-payment/:attemptId.
 *
 * - PENDING     → 60s window started; poll `pollUrl`
 * - CONFIRMED   → payment matched, tickets issued, redirect
 * - TIMED_OUT   → 60s elapsed, no ledger match (retryable)
 * - REJECTED    → SMS rejected (wrong destination/amount/etc.)
 */
export interface VerificationAttemptResponse {
  attemptId: string;
  status: VerificationAttemptStatus;
  expiresAt: string;
  message: string;
  pollUrl?: string;
  retryable?: boolean;
  redirectTo?: string;
  receiptCode?: string;
  mismatchReason?: string | null;
  booking?: Partial<BookingRecord>;
}

export class BookingsApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(message: string, status: number, options?: { code?: string; details?: unknown }) {
    super(message);
    this.name = 'BookingsApiError';
    this.status = status;
    this.code = options?.code;
    this.details = options?.details;
  }
}

export interface CreateBookingPayload {
  eventId: string;
  ticketTierId: string;
  quantity: number;
}

export interface BookingFilterParams {
  status?: BookingStatus;
  eventId?: string;
  q?: string;
}

export interface CancelBookingPayload {
  reason?: string;
}

export interface CancelBookingResponse {
  id: string;
  bookingReference: string;
  status: BookingStatus;
  cancelledAt?: string | null;
  creditedBalanceKes: number;
  refundPolicy: 'NO_CASH_REFUND_BALANCE_CREDIT';
  event: { id: string; title: string };
  ticketTier: { id: string; name: string };
}

export interface CheckInTicketPayload {
  ticketCode?: string;
  qrToken?: string;
  eventId?: string;
}

export interface BookingEventSummary {
  id: string;
  title: string;
  paymentMode?: 'CENTRAL' | 'LEGACY_ORGANIZER_TILL';
  slug: string;
  venueName: string;
  address?: string | null;
  county: string;
  startsAt: string;
  endsAt: string;
  coverImageUrl?: string | null;
  organizer?: {
    businessName: string;
    paymentMethods?: Array<{
      methodType: string;
      shortcode?: string | null;
      accountNumber?: string | null;
      phoneNumber?: string | null;
      displayLabel?: string | null;
    }>;
  } | null;
}

export interface BookingTicketTierSummary {
  id: string;
  name: string;
  priceKes: number;
  isGroupSubgroup?: boolean;
  groupCategory?: string | null;
  occupantsPerUnit?: number;
  pricingMode?: 'PER_OCCUPANT' | 'BUNDLE_FIXED' | string;
}

export interface BookingETicket {
  id: string;
  bookingId: string;
  ticketIndex?: number;
  ticketCode: string;
  qrToken: string;
  guestName?: string | null;
  status: TicketStatus;
  checkedInAt?: string | null;
  scannedAt?: string | null;
  createdAt: string;
}

export interface BookingPaymentSummary {
  id: string;
  amountKes: number;
  status: string;
  mpesaReceipt?: string | null;
  checkoutRequestId?: string | null;
  failureReason?: string | null;
  method?: string;
  createdAt: string;
}

export type TicketStkStatus = 'PENDING' | 'PENDING_REVIEW' | 'SUCCESS' | 'FAILED' | 'MISMATCHED';

export interface TicketStkInitiationResponse {
  paymentId: string;
  checkoutRequestId: string | null;
  merchantRequestId: string | null;
  amountKes: number;
  customerMessage: string;
  phoneNumber: string;
  status: TicketStkStatus;
  promptWindowSeconds?: number;
  reservationExpiresAt?: string;
}

export interface TicketStkStatusResponse {
  paymentId: string;
  checkoutRequestId: string | null;
  status: TicketStkStatus;
  amountKes: number;
  mpesaReceipt: string | null;
  failureReason: string | null;
  bookingStatus?: BookingStatus | null;
  reservationExpiresAt?: string | null;
  canRetryPayment?: boolean;
  promptWindowSeconds?: number;
  processedAt: string | null;
  updatedAt: string;
}

export interface BookingPaymentInfo {
  paymentMode: 'CENTRAL';
  phonePromptRequired: true;
  reservationExpiresAt?: string;
  canRetryPayment?: boolean;
  stkPromptWindowSeconds?: number;
}

export interface BookingAttendeeSummary {
  id: string;
  fullName: string;
  email: string;
  phone?: string | null;
}

export interface BookingRecord {
  id: string;
  bookingReference: string;
  attendeeId: string;
  eventId: string;
  ticketTierId: string;
  quantity: number;
  occupantsCount?: number | null;
  unitPriceKes: number;
  totalAmountKes: number;
  amountDueKes: number;
  promoAppliedKes: number;
  status: BookingStatus;
  claimedReceiptCode?: string | null;
  verificationNote?: string | null;
  expiresAt: string;
  confirmedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  canRetryPayment?: boolean;
  stkPromptWindowSeconds?: number;
  createdAt: string;
  updatedAt: string;
  event: BookingEventSummary;
  ticketTier: BookingTicketTierSummary;
  eTicket?: BookingETicket | null;
  eTickets?: BookingETicket[];
  payments?: BookingPaymentSummary[];
  attendee?: BookingAttendeeSummary;
  sourceChanges?: Array<{ id: string }>;
}

export interface BookingChangeQuote {
  sourceEventTitle: string;
  destinationEventTitle: string;
  occupantsCount: number;
  quantity: number;
  sourceValueKes: number;
  targetValueKes: number;
  promoBalanceKes: number;
  promoAppliedKes: number;
  amountDueKes: number;
  promoCreditKes: number;
  stkPromptWindowSeconds?: number;
}

export interface BookingChangeResponse {
  changeId: string;
  status: 'PENDING_PAYMENT' | 'COMPLETED';
  amountDueKes: number;
  promoCreditKes: number;
  stkPromptWindowSeconds?: number;
  booking: Partial<BookingRecord> & { id: string };
}

export interface EventBookingsSummary {
  totalBookings: number;
  totalOccupants: number;
  confirmedBookings: number;
  confirmedOccupants: number;
  pendingBookings: number;
  pendingOccupants: number;
  checkedInTickets: number;
  grossRevenueKes: number;
}

export interface EventBookingsResponse {
  eventId: string;
  eventTitle: string;
  summary: EventBookingsSummary;
  items: BookingRecord[];
}

export interface CheckInTicketResponse {
  alreadyCheckedIn: boolean;
  ticket: BookingETicket & {
    booking?: {
      id: string;
      bookingReference: string;
      occupantsCount?: number | null;
      attendee?: { id: string; fullName: string; phone?: string | null };
      ticketTier?: {
        id: string;
        name: string;
        groupCategory?: string | null;
      };
    };
  };
}

/**
 * Payment event log entry.
 * Returned by GET /bookings/:id/events.
 */
export interface PaymentEventRecord {
  id: string;
  bookingId?: string | null;
  paymentId?: string | null;
  claimId?: string | null;
  ledgerId?: string | null;
  eventType: string;
  actorId?: string | null;
  actorRole?: string | null;
  source: string;
  receiptCode?: string | null;
  amountKes?: number | null;
  reason?: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  claim?: { id: string; status: string; mismatchReason?: string | null } | null;
  ledger?: { id: string; receiptCode: string; status: string } | null;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') || 'http://localhost:3001';

async function request<T>(path: string, init: RequestInit = {}, retryOn401 = true): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers);

  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
  });

  const isAuthEndpoint = path.startsWith('/auth/');

  if (response.status === 401 && retryOn401 && !isAuthEndpoint) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      const retryHeaders = new Headers(init.headers);
      if (!retryHeaders.has('Content-Type') && init.body) {
        retryHeaders.set('Content-Type', 'application/json');
      }
      retryHeaders.set('Authorization', `Bearer ${newToken}`);
      return request<T>(path, { ...init, headers: retryHeaders }, false);
    }
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    const parsed =
      data && typeof data === 'object'
        ? (data as {
            message?: string | string[];
            code?: string;
            error?: string;
          })
        : null;
    const message =
      (parsed && (Array.isArray(parsed.message) ? parsed.message.join(', ') : parsed.message)) ||
      parsed?.error ||
      `Request failed (${response.status})`;
    throw new BookingsApiError(message, response.status, {
      code: parsed?.code,
      details: data,
    });
  }

  return data as T;
}

export const bookingsApi = {
  createBooking(payload: CreateBookingPayload): Promise<BookingRecord> {
    return request<BookingRecord>('/bookings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getPromoBalance(): Promise<{ promoBalanceKes: number }> {
    return request<{ promoBalanceKes: number }>('/bookings/promo-balance');
  },

  previewBookingChange(
    id: string,
    payload: { eventId: string; ticketTierId: string },
  ): Promise<BookingChangeQuote> {
    return request<BookingChangeQuote>(
      `/bookings/${encodeURIComponent(id)}/change-event/preview`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  changeBookingEvent(
    id: string,
    payload: { eventId: string; ticketTierId: string },
  ): Promise<BookingChangeResponse> {
    return request<BookingChangeResponse>(
      `/bookings/${encodeURIComponent(id)}/change-event`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  listMyBookings(filter?: BookingFilterParams): Promise<BookingRecord[]> {
    const params = new URLSearchParams();
    if (filter?.status) params.set('status', filter.status);
    if (filter?.eventId) params.set('eventId', filter.eventId);
    if (filter?.q) params.set('q', filter.q);
    const query = params.toString();
    return request<BookingRecord[]>(`/bookings/my${query ? `?${query}` : ''}`);
  },

  getBookingById(id: string): Promise<BookingRecord> {
    return request<BookingRecord>(`/bookings/${encodeURIComponent(id)}`);
  },

  getBookingPaymentInfo(id: string): Promise<BookingPaymentInfo> {
    return request<BookingPaymentInfo>(`/bookings/${encodeURIComponent(id)}/payment-info`);
  },

  initiateTicketStkPush(id: string, phoneNumber: string): Promise<TicketStkInitiationResponse> {
    return request<TicketStkInitiationResponse>(`/bookings/${encodeURIComponent(id)}/stk-push`, {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
    });
  },

  getTicketStkStatus(id: string, checkoutRequestId: string): Promise<TicketStkStatusResponse> {
    const query = new URLSearchParams({ checkoutRequestId });
    return request<TicketStkStatusResponse>(
      `/bookings/${encodeURIComponent(id)}/stk-status?${query.toString()}`,
      { cache: 'no-store' },
    );
  },

  refreshBookingStatus(id: string): Promise<BookingRecord> {
    return request<BookingRecord>(`/bookings/${encodeURIComponent(id)}?sync=1`, {
      cache: 'no-store',
    });
  },

  cancelBooking(
    id: string,
    payload?: CancelBookingPayload,
  ): Promise<CancelBookingResponse> {
    return request<CancelBookingResponse>(
      `/bookings/${encodeURIComponent(id)}/cancel`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload ?? {}),
      },
    );
  },

  listEventBookings(eventId: string, filter?: BookingFilterParams): Promise<EventBookingsResponse> {
    const params = new URLSearchParams();
    if (filter?.status) params.set('status', filter.status);
    if (filter?.q) params.set('q', filter.q);
    const query = params.toString();
    return request<EventBookingsResponse>(
      `/bookings/event/${encodeURIComponent(eventId)}${query ? `?${query}` : ''}`,
    );
  },

  checkInTicket(payload: CheckInTicketPayload): Promise<CheckInTicketResponse> {
    return request<CheckInTicketResponse>('/bookings/tickets/check-in', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /**
   * Submit the M-Pesa SMS for verification.
   *
   * Returns immediately:
   *   - CONFIRMED  → payment matched, tickets issued, `redirectTo` set
   *   - PENDING    → 60s window started, poll `pollUrl`
   *   - TIMED_OUT  → window elapsed, retryable
   *   - REJECTED   → SMS rejected (specific message in `message`)
   *
   * Validation errors (wrong destination, short amount, receipt already
   * claimed) throw BookingsApiError with 400/409 and a specific message.
   */
  verifyMpesaSms(bookingId: string, smsText: string): Promise<VerificationAttemptResponse> {
    return request<VerificationAttemptResponse>(
      `/bookings/${encodeURIComponent(bookingId)}/verify-sms`,
      {
        method: 'POST',
        body: JSON.stringify({ smsText }),
      },
    );
  },

  /**
   * Poll a verification attempt started by `verifyMpesaSms`.
   * Frontend polls this every ~3s for up to 60s.
   */
  getVerificationAttempt(
    bookingId: string,
    attemptId: string,
  ): Promise<VerificationAttemptResponse> {
    return request<VerificationAttemptResponse>(
      `/bookings/${encodeURIComponent(bookingId)}/verify-payment/${encodeURIComponent(attemptId)}`,
      { cache: 'no-store' },
    );
  },

  getPaymentEvents(bookingId: string): Promise<PaymentEventRecord[]> {
    return request<PaymentEventRecord[]>(`/bookings/${encodeURIComponent(bookingId)}/events`);
  },
};

export default bookingsApi;
