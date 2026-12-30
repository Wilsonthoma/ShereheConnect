import { getToken, refreshAccessToken } from '@/lib/auth';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, '') || 'http://localhost:3001';

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  let token = getToken();
  const headers = new Headers(options.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  headers.set('Content-Type', 'application/json');
  let response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers, cache: 'no-store' });
  if (response.status === 401) {
    token = await refreshAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
      response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers, cache: 'no-store' });
    }
  }
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

export interface OrganizerPayout {
  id: string;
  grossKes: number;
  feeKes: number;
  netKes: number;
  mpesaPhone: string;
  b2cReceipt?: string | null;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'REVERSED';
  processedAt?: string | null;
  createdAt: string;
  _count?: { bookings: number };
}

export const payoutsApi = {
  listMyPayouts: (filter?: { status?: string }) => request<OrganizerPayout[]>(`/payouts/me${filter?.status ? `?status=${filter.status}` : ''}`),
  getMyPayoutSummary: () => request<{ unsettledCount: number; unsettledGrossKes: number; nextEligibleAt: string | null }>('/payouts/me/summary'),
  getPayoutDetail: (id: string) => request<any>(`/payouts/${encodeURIComponent(id)}`),
  updatePayoutPhone: (phone: string) => request<any>('/payouts/me/phone', { method: 'PATCH', body: JSON.stringify({ phone }) }),
  listAllPayouts: (filter?: { status?: string }) => request<OrganizerPayout[]>(`/admin/payouts${filter?.status ? `?status=${filter.status}` : ''}`),
  runPayouts: () => request<any>('/admin/payouts/run', { method: 'POST' }),
  retryPayout: (id: string) => request<any>(`/admin/payouts/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  getSettings: () => request<any[]>('/admin/settings'),
  setSetting: (key: string, value: string) => request<any>('/admin/settings', { method: 'POST', body: JSON.stringify({ key, value }) }),
};
