import { getToken, refreshAccessToken } from '@/lib/auth';

export type PayoutStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PENDING_REVIEW'
  | 'COMPLETED'
  | 'FAILED'
  | 'REVERSED'
  | 'MANUAL_REQUIRED'
  | 'REJECTED';

export interface OrganizerPayout {
  id: string;
  organizerId: string;
  periodStart: string;
  periodEnd: string;
  grossKes: number;
  feeKes: number;
  netKes: number;
  feeRateBps: number;
  mpesaPhone?: string | null;
  b2cConversationId?: string | null;
  b2cOriginatorId?: string | null;
  b2cReceipt?: string | null;
  status: PayoutStatus;
  failureReason?: string | null;
  processedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  organizer?: {
    id: string;
    businessName: string;
    payoutPhone?: string | null;
  };
  _count?: {
    ledger?: number;
    bookings?: number;
  };
}

export interface PendingSettlementSummary {
  organizerId: string;
  periodKey?: string;
  nextPayoutAt?: string;
  /** Number of unsettled confirmed bookings the organizer currently has */
  bookingsCount: number;
  /** Sum of totalAmountKes for those unsettled bookings */
  grossKes: number;
  feeRateBps: number;
  estimatedFeeKes: number;
  estimatedNetKes: number;
  /** Optional aliases used by summary cards */
  unsettledGrossKes?: number;
  unsettledCount?: number;
}

export interface PlatformSetting {
  key: string;
  value: string;
  updatedAt: string;
}

export interface PayoutFilterParams {
  status?: PayoutStatus;
  organizerId?: string;
  skip?: number;
  take?: number;
}

export interface PayoutActionResult {
  id: string;
  status: PayoutStatus;
  b2cConversationId?: string | null;
  failureReason?: string | null;
}

export class PayoutsApiError extends Error {
  readonly status: number;
  readonly details?: unknown;

  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'PayoutsApiError';
    this.status = status;
    this.details = details;
  }
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') ||
  'http://localhost:3001';

async function request<T>(
  path: string,
  init: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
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
        ? (data as { message?: string | string[]; error?: string })
        : null;
    const message =
      (parsed &&
        (Array.isArray(parsed.message)
          ? parsed.message.join(', ')
          : parsed.message)) ||
      parsed?.error ||
      `Request failed (${response.status})`;
    throw new PayoutsApiError(message, response.status, data);
  }

  return data as T;
}

/**
 * Backend list endpoints return paginated envelopes `{ items, total, skip, take }`.
 * Frontend callers want plain arrays. Unwrap defensively so both shapes work.
 */
function toArray<T>(input: unknown): T[] {
  if (Array.isArray(input)) return input as T[];
  if (
    input &&
    typeof input === 'object' &&
    Array.isArray((input as { items?: unknown }).items)
  ) {
    return (input as { items: T[] }).items;
  }
  if (
    input &&
    typeof input === 'object' &&
    Array.isArray((input as { data?: unknown }).data)
  ) {
    return (input as { data: T[] }).data;
  }
  return [];
}

export const payoutsApi = {
  // ─────────────── Organizer ───────────────

  async listMyPayouts(filter?: PayoutFilterParams): Promise<OrganizerPayout[]> {
    const params = new URLSearchParams();
    if (filter?.status) params.set('status', filter.status);
    if (filter?.skip != null) params.set('skip', String(filter.skip));
    if (filter?.take != null) params.set('take', String(filter.take));
    const query = params.toString();
    const raw = await request<unknown>(
      `/payouts/me${query ? `?${query}` : ''}`,
    );
    return toArray<OrganizerPayout>(raw);
  },

  getMyPayoutSummary(): Promise<PendingSettlementSummary> {
    return request<PendingSettlementSummary>('/payouts/me/summary');
  },

  requestPayout(notes?: string): Promise<OrganizerPayout> {
    return request<OrganizerPayout>('/payouts/requests', {
      method: 'POST',
      body: JSON.stringify(notes ? { notes } : {}),
    });
  },

  getPayoutDetail(id: string): Promise<OrganizerPayout> {
    return request<OrganizerPayout>(`/payouts/${encodeURIComponent(id)}`);
  },

  updatePayoutMethod(
    paymentMethodId: string | null,
  ): Promise<{ organizerId: string; payoutMethodId: string | null; updated: boolean }> {
    return request('/payouts/me/payment-method', {
      method: 'PATCH',
      body: JSON.stringify({ paymentMethodId }),
    });
  },

  // ─────────────── Admin ───────────────

  async listAllPayouts(filter?: PayoutFilterParams): Promise<OrganizerPayout[]> {
    const params = new URLSearchParams();
    if (filter?.status) params.set('status', filter.status);
    if (filter?.organizerId) params.set('organizerId', filter.organizerId);
    if (filter?.skip != null) params.set('skip', String(filter.skip));
    if (filter?.take != null) params.set('take', String(filter.take));
    const query = params.toString();
    const raw = await request<unknown>(
      `/admin/payouts${query ? `?${query}` : ''}`,
    );
    return toArray<OrganizerPayout>(raw);
  },

  approveAndSendPayout(id: string): Promise<PayoutActionResult> {
    return request<PayoutActionResult>(
      `/payouts/${encodeURIComponent(id)}/approve-and-send`,
      { method: 'POST' },
    );
  },

  rejectPayout(id: string, reason?: string): Promise<PayoutActionResult> {
    return request<PayoutActionResult>(
      `/payouts/${encodeURIComponent(id)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: reason?.trim() || undefined }),
      },
    );
  },

  retryPayout(id: string): Promise<{ id: string; status: PayoutStatus }> {
    return request(`/admin/payouts/${encodeURIComponent(id)}/retry`, {
      method: 'POST',
    });
  },

  markManualPaid(
    id: string,
    reference?: string,
  ): Promise<{ id: string; status: PayoutStatus; reference?: string }> {
    return request(`/admin/payouts/${encodeURIComponent(id)}/mark-manual-paid`, {
      method: 'POST',
      body: JSON.stringify({ reference }),
    });
  },

  confirmPayoutPaid(
    id: string,
    reference: string,
  ): Promise<{ id: string; status: PayoutStatus; reference: string }> {
    return request(`/admin/payouts/${encodeURIComponent(id)}/confirm-paid`, {
      method: 'POST',
      body: JSON.stringify({ reference }),
    });
  },

  confirmPayoutNotPaid(
    id: string,
    reference: string,
  ): Promise<{ id: string; status: PayoutStatus }> {
    return request(
      `/admin/payouts/${encodeURIComponent(id)}/confirm-not-paid`,
      {
        method: 'POST',
        body: JSON.stringify({ reference }),
      },
    );
  },

  // ─────────────── Settings ───────────────

  async getSettings(): Promise<PlatformSetting[]> {
    const raw = await request<unknown>('/admin/settings');
    return toArray<PlatformSetting>(raw);
  },

  setSetting(key: string, value: string): Promise<PlatformSetting> {
    return request<PlatformSetting>('/admin/settings', {
      method: 'POST',
      body: JSON.stringify({ key, value }),
    });
  },
};

export default payoutsApi;