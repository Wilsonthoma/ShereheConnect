import { api } from '@/lib/api';
import { getToken } from '@/lib/auth';

export type PayoutStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'PENDING_REVIEW'
  | 'COMPLETED'
  | 'FAILED'
  | 'REVERSED'
  | 'MANUAL_REQUIRED';

export interface OrganizerPayout {
  id: string;
  organizerId: string;
  periodStart: string;
  periodEnd: string;
  grossKes: number;
  feeKes: number;
  netKes: number;
  feeRateBps: number;
  mpesaPhone: string | null;
  b2cReceipt: string | null;
  status: PayoutStatus;
  failureReason: string | null;
  processedAt: string | null;
  createdAt: string;
  _count?: { bookings?: number; ledger: number };
  organizer?: { id: string; businessName: string; payoutPhone: string | null };
}

export interface PendingSettlementSummary {
  unsettledCount: number;
  unsettledGrossKes: number;
  feeRateBps: number;
  estimatedFeeKes: number;
  estimatedNetKes: number;
  nextPayoutAt: string;
}

export interface PlatformSetting {
  key: string;
  value: string;
  updatedAt: string;
}

function token(): string | null {
  return getToken();
}

function statusQuery(status?: PayoutStatus): string {
  return status ? `?status=${encodeURIComponent(status)}` : '';
}

export const payoutsApi = {
  listMyPayouts: (filter?: { status?: PayoutStatus }) =>
    api.get<OrganizerPayout[]>(`/payouts/me${statusQuery(filter?.status)}`, token()),

  getMyPayoutSummary: () => api.get<PendingSettlementSummary>('/payouts/me/summary', token()),

  getPayoutDetail: (id: string) =>
    api.get<OrganizerPayout & { bookings: unknown[]; ledger: unknown[] }>(
      `/payouts/${encodeURIComponent(id)}`,
      token(),
    ),

  updatePayoutMethod: (paymentMethodId: string | null) =>
    api.patch('/payouts/me/payment-method', { paymentMethodId }, token()),

  listAllPayouts: (filter?: { status?: PayoutStatus }) =>
    api.get<OrganizerPayout[]>(`/admin/payouts${statusQuery(filter?.status)}`, token()),

  runPayouts: () =>
    api.post<{
      processed: number;
      skipped: number;
      failed: number;
      pendingReview?: number;
      disabled?: boolean;
      locked?: boolean;
    }>('/admin/payouts/run', {}, token()),

  retryPayout: (id: string) =>
    api.post<OrganizerPayout>(`/admin/payouts/${encodeURIComponent(id)}/retry`, {}, token()),

  markManualPaid: (id: string, reference?: string) =>
    api.post<OrganizerPayout>(
      `/admin/payouts/${encodeURIComponent(id)}/mark-manual-paid`,
      { reference },
      token(),
    ),

  confirmPayoutPaid: (id: string, reference: string) =>
    api.post<OrganizerPayout>(
      `/admin/payouts/${encodeURIComponent(id)}/confirm-paid`,
      { reference },
      token(),
    ),

  confirmPayoutNotPaid: (id: string, reference: string) =>
    api.post<OrganizerPayout>(
      `/admin/payouts/${encodeURIComponent(id)}/confirm-not-paid`,
      { reference },
      token(),
    ),

  getSettings: () => api.get<PlatformSetting[]>('/admin/settings', token()),

  setSetting: (key: string, value: string) =>
    api.post<PlatformSetting>('/admin/settings', { key, value }, token()),
};
