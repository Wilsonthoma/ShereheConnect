'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';

type DisputeStatus =
  | 'OPEN'
  | 'UNDER_REVIEW'
  | 'EVIDENCE_REQUESTED'
  | 'RESOLVED_REFUNDED'
  | 'RESOLVED_REJECTED'
  | 'CLOSED';

export interface DisputeRecord {
  id: string;
  reference: string;
  bookingId?: string | null;
  paymentId?: string | null;
  organizerId?: string | null;
  organizerName?: string | null;
  customerPhone?: string | null;
  amountKes: number;
  reason: string;
  description?: string | null;
  status: DisputeStatus | string;
  resolutionNotes?: string | null;
  createdAt: string;
  updatedAt?: string;
}

const DISPUTE_STATUSES: Array<DisputeStatus | 'ALL'> = [
  'ALL',
  'OPEN',
  'UNDER_REVIEW',
  'EVIDENCE_REQUESTED',
  'RESOLVED_REFUNDED',
  'RESOLVED_REJECTED',
  'CLOSED',
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

function formatDateTime(value?: string | Date | null): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'RESOLVED_REFUNDED':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'OPEN':
    case 'UNDER_REVIEW':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
    case 'EVIDENCE_REQUESTED':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
    case 'RESOLVED_REJECTED':
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export default function DisputesPage() {
  const [disputes, setDisputes] = useState<DisputeRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<DisputeStatus | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create/log dispute form (for reconciling payment holds / claims)
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [reference, setReference] = useState('');
  const [amountKes, setAmountKes] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [reason, setReason] = useState('M-Pesa payment unverified');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const query = new URLSearchParams();
      if (statusFilter !== 'ALL') query.set('status', statusFilter);
      if (search.trim()) query.set('q', search.trim());

      const res = await fetch(
        `/api/disputes${query.toString() ? `?${query.toString()}` : ''}`,
        { credentials: 'include' },
      );

      if (res.status === 404) {
        setDisputes([]);
        return;
      }

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || 'Could not load disputes.');
      }

      const items: DisputeRecord[] = Array.isArray(data)
        ? data
        : Array.isArray(data?.items)
          ? data.items
          : [];
      setDisputes(items);
    } catch (loadError: unknown) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateDispute = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    const numericAmount = Number(amountKes);
    if (!reference.trim() || !Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Provide a valid booking/payment reference and positive KES amount.');
      return;
    }

    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/disputes', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: reference.trim(),
          amountKes: numericAmount,
          customerPhone: customerPhone.trim() || undefined,
          reason: reason.trim(),
          description: description.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || 'Could not log dispute.');
      }

      setReference('');
      setAmountKes('');
      setCustomerPhone('');
      setDescription('');
      setShowCreateForm(false);
      setNotice('Dispute logged for review.');
      await load();
    } catch (createError: unknown) {
      setError(errorMessage(createError));
    } finally {
      setCreating(false);
    }
  };

  const handleAction = async (
    dispute: DisputeRecord,
    action: 'review' | 'request-evidence' | 'refund' | 'reject' | 'close',
  ) => {
    let notes: string | undefined;
    if (action === 'refund' || action === 'reject' || action === 'request-evidence') {
      const promptText =
        action === 'refund'
          ? 'Enter M-Pesa receipt or resolution notes for approving this refund:'
          : action === 'reject'
            ? 'Enter reason for rejecting this dispute:'
            : 'Enter what evidence or receipt is required:';
      const input = window.prompt(promptText, dispute.resolutionNotes ?? '');
      if (input === null) return;
      notes = input.trim() || undefined;
    }

    setBusyId(dispute.id);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/disputes/${encodeURIComponent(dispute.id)}/${action}`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notes }),
        },
      );
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.message || `Could not complete ${action}.`);
      }
      setNotice(`Dispute ${dispute.reference} updated.`);
      await load();
    } catch (actionError: unknown) {
      setError(errorMessage(actionError));
    } finally {
      setBusyId(null);
    }
  };

  const openCount = disputes.filter((d) =>
    ['OPEN', 'UNDER_REVIEW', 'EVIDENCE_REQUESTED'].includes(d.status),
  ).length;
  const totalAtRiskKes = disputes
    .filter((d) => ['OPEN', 'UNDER_REVIEW', 'EVIDENCE_REQUESTED'].includes(d.status))
    .reduce((sum, d) => sum + (d.amountKes || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-display text-2xl md:text-3xl text-slate-900 dark:text-white">
            Disputes
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Track unverified M-Pesa payment claims, chargebacks, and refund
            reviews without holding up unrelated payouts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => setShowCreateForm((prev) => !prev)}
          >
            {showCreateForm ? 'Cancel' : 'Log dispute'}
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/30 dark:text-red-200"
        >
          <span className="font-semibold">Error: </span>
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          {notice}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Open / in review
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
            {openCount}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Amount under dispute
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
            KES {totalAtRiskKes.toLocaleString()}
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total records
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
            {disputes.length}
          </p>
        </div>
      </div>

      {showCreateForm && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h2 className="font-bold text-slate-900 dark:text-white">
            Log payment or booking dispute
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Use a booking reference (for example, an unverified hold) and the
            M-Pesa receipt in notes so ops can reconcile it.
          </p>
          <form
            onSubmit={(event) => void handleCreateDispute(event)}
            className="mt-4 grid gap-3 sm:grid-cols-3"
          >
            <div>
              <label
                htmlFor="dispute-reference"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Booking / payment reference
              </label>
              <input
                id="dispute-reference"
                required
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="e.g. SHC-..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="dispute-amount"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Amount (KES)
              </label>
              <input
                id="dispute-amount"
                type="number"
                min="1"
                required
                value={amountKes}
                onChange={(e) => setAmountKes(e.target.value)}
                placeholder="2"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="dispute-phone"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Customer phone (optional)
              </label>
              <input
                id="dispute-phone"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="2547..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div>
              <label
                htmlFor="dispute-reason"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Reason
              </label>
              <input
                id="dispute-reason"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="sm:col-span-2">
              <label
                htmlFor="dispute-description"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Notes / M-Pesa receipt
              </label>
              <input
                id="dispute-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Callback missed, PIN entered, receipt code..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
            <div className="sm:col-span-3 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={creating}
                onClick={() => setShowCreateForm(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" isLoading={creating}>
                {creating ? 'Saving...' : 'Submit dispute'}
              </Button>
            </div>
          </form>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search reference, organizer, or phone..."
            aria-label="Search disputes"
            className="w-full sm:w-72 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-500 dark:text-slate-400">Status</span>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as DisputeStatus | 'ALL')
              }
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {DISPUTE_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item === 'ALL' ? 'All statuses' : item}
                </option>
              ))}
            </select>
          </label>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading disputes...
          </div>
        ) : disputes.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No disputes found. Use <span className="font-medium">Log dispute</span>{' '}
            above to record an unverified payment claim or wire{' '}
            <code className="font-mono text-xs">/api/disputes</code> in NestJS.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                <tr>
                  <th className="p-3">Reference</th>
                  <th className="p-3">Organizer / Phone</th>
                  <th className="p-3">Reason</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Updated</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {disputes.map((dispute) => {
                  const isBusy = busyId === dispute.id;
                  const isTerminal = [
                    'RESOLVED_REFUNDED',
                    'RESOLVED_REJECTED',
                    'CLOSED',
                  ].includes(dispute.status);

                  return (
                    <tr
                      key={dispute.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="p-3 font-mono text-xs font-semibold text-slate-900 dark:text-white">
                        {dispute.reference}
                      </td>
                      <td className="p-3 text-xs text-slate-700 dark:text-slate-300">
                        <p className="font-medium text-slate-900 dark:text-white">
                          {dispute.organizerName || dispute.organizerId || '—'}
                        </p>
                        <p className="font-mono text-slate-500 dark:text-slate-400">
                          {dispute.customerPhone || '—'}
                        </p>
                      </td>
                      <td className="p-3 text-xs text-slate-700 dark:text-slate-300">
                        <p className="font-medium">{dispute.reason}</p>
                        {(dispute.resolutionNotes || dispute.description) && (
                          <p className="mt-0.5 max-w-64 text-slate-500 dark:text-slate-400">
                            {dispute.resolutionNotes || dispute.description}
                          </p>
                        )}
                      </td>
                      <td className="p-3 whitespace-nowrap font-semibold text-slate-900 dark:text-white">
                        KES {(dispute.amountKes || 0).toLocaleString()}
                      </td>
                      <td className="p-3">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(
                            dispute.status,
                          )}`}
                        >
                          {dispute.status}
                        </span>
                      </td>
                      <td className="p-3 whitespace-nowrap text-xs text-slate-500 dark:text-slate-400">
                        {formatDateTime(dispute.updatedAt || dispute.createdAt)}
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-1.5">
                          {dispute.status === 'OPEN' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              isLoading={isBusy}
                              disabled={isBusy}
                              onClick={() => void handleAction(dispute, 'review')}
                            >
                              Review
                            </Button>
                          )}
                          {!isTerminal && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                isLoading={isBusy}
                                disabled={isBusy}
                                onClick={() =>
                                  void handleAction(dispute, 'request-evidence')
                                }
                              >
                                Evidence
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                isLoading={isBusy}
                                disabled={isBusy}
                                onClick={() => void handleAction(dispute, 'refund')}
                              >
                                Refund
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                isLoading={isBusy}
                                disabled={isBusy}
                                onClick={() => void handleAction(dispute, 'reject')}
                              >
                                Reject
                              </Button>
                            </>
                          )}
                          {dispute.status !== 'CLOSED' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              isLoading={isBusy}
                              disabled={isBusy}
                              onClick={() => void handleAction(dispute, 'close')}
                            >
                              Close
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}