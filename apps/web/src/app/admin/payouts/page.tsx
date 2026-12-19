'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import {
  payoutsApi,
  type OrganizerPayout,
  type PayoutStatus,
} from '@/lib/payoutsApi';
import { toast } from '@/lib/toast';

const STATUSES: Array<PayoutStatus | 'ALL'> = [
  'ALL',
  'PENDING',
  'PROCESSING',
  'PENDING_REVIEW',
  'COMPLETED',
  'FAILED',
  'REVERSED',
  'MANUAL_REQUIRED',
  'REJECTED',
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

function formatDate(value?: string | Date | null): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'COMPLETED':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'PENDING':
    case 'PROCESSING':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
    case 'PENDING_REVIEW':
    case 'MANUAL_REQUIRED':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
    case 'FAILED':
    case 'REVERSED':
    case 'REJECTED':
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export default function AdminPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [status, setStatus] = useState<PayoutStatus | 'ALL'>('ALL');
  const [loading, setLoading] = useState(true);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [manualId, setManualId] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filter = status === 'ALL' ? undefined : { status };
      const items = await payoutsApi.listAllPayouts(filter);
      setPayouts(items);
    } catch (loadError: unknown) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const approveAndSend = async (payout: OrganizerPayout) => {
    const destination =
      payout.organizer?.payoutPhone || payout.mpesaPhone || 'default number';
    if (
      !window.confirm(
        `Send M-Pesa B2C payout of KES ${payout.netKes.toLocaleString()} to ${destination}?`,
      )
    ) {
      return;
    }
    setSendingId(payout.id);
    setError(null);
    try {
      await payoutsApi.approveAndSendPayout(payout.id);
      toast.success('Payout sent', 'M-Pesa B2C transfer initiated.');
      await load();
    } catch (sendError: unknown) {
      const message = errorMessage(sendError);
      setError(message);
      toast.error('Could not send payout', message);
    } finally {
      setSendingId(null);
    }
  };

  const rejectRequest = async (payout: OrganizerPayout) => {
    const reason = window.prompt(
      'Reason for rejecting this payout request (optional):',
    );
    if (reason === null) return;
    setRejectingId(payout.id);
    setError(null);
    try {
      await payoutsApi.rejectPayout(payout.id, reason.trim() || undefined);
      toast.success('Payout request rejected');
      await load();
    } catch (rejectError: unknown) {
      const message = errorMessage(rejectError);
      setError(message);
      toast.error('Could not reject payout', message);
    } finally {
      setRejectingId(null);
    }
  };

  const markManualPaid = async (payout: OrganizerPayout) => {
    const reference = window.prompt(
      'Optional bank/M-Pesa transfer reference for this manual payout:',
    );
    if (reference === null) return;
    setManualId(payout.id);
    setError(null);
    try {
      await payoutsApi.markManualPaid(payout.id, reference.trim() || undefined);
      toast.success('Manual payout recorded');
      await load();
    } catch (manualError: unknown) {
      const message = errorMessage(manualError);
      setError(message);
      toast.error('Could not record manual payout', message);
    } finally {
      setManualId(null);
    }
  };

  const retry = async (payout: OrganizerPayout) => {
    if (
      !window.confirm(
        `Retry the payout of KES ${payout.netKes.toLocaleString()}?`,
      )
    ) {
      return;
    }
    setRetryingId(payout.id);
    setError(null);
    try {
      await payoutsApi.retryPayout(payout.id);
      toast.success('Payout retry submitted');
      await load();
    } catch (retryError: unknown) {
      const message = errorMessage(retryError);
      setError(message);
      toast.error('Could not retry payout', message);
    } finally {
      setRetryingId(null);
    }
  };

  const reconcile = async (
    payout: OrganizerPayout,
    outcome: 'paid' | 'not-paid',
  ) => {
    const reference = window.prompt(
      outcome === 'paid'
        ? 'Enter the M-Pesa/bank receipt confirming this payout was paid:'
        : 'Enter the statement/reference used to confirm no transfer was made:',
    );
    if (reference === null || !reference.trim()) return;
    const confirmed = window.confirm(
      outcome === 'paid'
        ? 'Confirm that provider records show this payout was sent?'
        : 'Confirm that provider records show this payout was NOT sent? A new payout may then be retried.',
    );
    if (!confirmed) return;

    setReconcilingId(payout.id);
    setError(null);
    try {
      if (outcome === 'paid') {
        await payoutsApi.confirmPayoutPaid(payout.id, reference.trim());
      } else {
        await payoutsApi.confirmPayoutNotPaid(payout.id, reference.trim());
      }
      toast.success('Payout reconciliation recorded');
      await load();
    } catch (reconcileError: unknown) {
      const message = errorMessage(reconcileError);
      setError(message);
      toast.error('Could not reconcile payout', message);
    } finally {
      setReconcilingId(null);
    }
  };

  const safePayouts: OrganizerPayout[] = Array.isArray(payouts) ? payouts : [];
  const pendingRequestCount = safePayouts.filter(
    (p) => p.status === 'PENDING',
  ).length;
  const reviewCount = safePayouts.filter((p) =>
    ['PENDING_REVIEW', 'MANUAL_REQUIRED', 'FAILED'].includes(p.status),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-display text-2xl text-slate-900 dark:text-white">
            Payout requests
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Review organizers who requested a payout and send M-Pesa B2C funds
            to the requested organizer.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => void load()}
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </Button>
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

      {pendingRequestCount > 0 && (
        <div
          role="status"
          className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-3 text-sm text-sky-900 dark:border-sky-900 dark:bg-sky-950/30 dark:text-sky-200"
        >
          {pendingRequestCount}{' '}
          {pendingRequestCount === 1
            ? 'organizer is'
            : 'organizers are'}{' '}
          waiting for payout disbursement.
        </div>
      )}

      {reviewCount > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          {reviewCount}{' '}
          {reviewCount === 1
            ? 'payout needs'
            : 'payouts need'}{' '}
          reconciliation, manual confirmation, or retry.
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div>
            <h2 className="font-bold text-slate-900 dark:text-white">
              Requested payouts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Showing {safePayouts.length}{' '}
              {safePayouts.length === 1 ? 'request' : 'requests'}
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-500 dark:text-slate-400">Status</span>
            <select
              value={status}
              onChange={(event) =>
                setStatus(event.target.value as PayoutStatus | 'ALL')
              }
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              {STATUSES.map((item) => (
                <option key={item} value={item}>
                  {item === 'ALL' ? 'All statuses' : item}
                </option>
              ))}
            </select>
          </label>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading payout requests...
          </div>
        ) : safePayouts.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No payout requests match this filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                <tr>
                  <th className="p-3">Organizer</th>
                  <th className="p-3">Period</th>
                  <th className="p-3">Bookings</th>
                  <th className="p-3">Gross</th>
                  <th className="p-3">Fee</th>
                  <th className="p-3">Net</th>
                  <th className="p-3">Status / receipt</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {safePayouts.map((payout) => {
                  const displayPhone =
                    payout.organizer?.payoutPhone || payout.mpesaPhone || '—';
                  return (
                    <tr
                      key={payout.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="p-3">
                        <p className="font-medium text-slate-900 dark:text-white">
                          {payout.organizer?.businessName || payout.organizerId}
                        </p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {displayPhone}
                        </p>
                      </td>
                      <td className="p-3 text-xs whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {formatDate(payout.periodStart)} –{' '}
                        {formatDate(payout.periodEnd)}
                      </td>
                      <td className="p-3 text-slate-700 dark:text-slate-300">
                        {payout._count?.ledger ??
                          payout._count?.bookings ??
                          '—'}
                      </td>
                      <td className="p-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        KES {payout.grossKes.toLocaleString()}
                      </td>
                      <td className="p-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                        KES {payout.feeKes.toLocaleString()}
                      </td>
                      <td className="p-3 whitespace-nowrap font-semibold text-slate-900 dark:text-white">
                        KES {payout.netKes.toLocaleString()}
                      </td>
                      <td className="p-3">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(
                            payout.status,
                          )}`}
                        >
                          {payout.status}
                        </span>
                        <p className="mt-1 max-w-56 text-xs text-slate-500 dark:text-slate-400">
                          {payout.b2cReceipt || payout.failureReason || '—'}
                        </p>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-2">
                          {payout.status === 'PENDING' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="primary"
                                isLoading={sendingId === payout.id}
                                disabled={
                                  sendingId === payout.id ||
                                  rejectingId === payout.id
                                }
                                onClick={() => void approveAndSend(payout)}
                              >
                                Send payout
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                isLoading={rejectingId === payout.id}
                                disabled={
                                  sendingId === payout.id ||
                                  rejectingId === payout.id
                                }
                                onClick={() => void rejectRequest(payout)}
                              >
                                Reject
                              </Button>
                            </>
                          )}
                          {payout.status === 'FAILED' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              isLoading={retryingId === payout.id}
                              disabled={retryingId === payout.id}
                              onClick={() => void retry(payout)}
                            >
                              Retry
                            </Button>
                          )}
                          {payout.status === 'MANUAL_REQUIRED' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              isLoading={manualId === payout.id}
                              disabled={manualId === payout.id}
                              onClick={() => void markManualPaid(payout)}
                            >
                              Mark paid
                            </Button>
                          )}
                          {payout.status === 'PENDING_REVIEW' && (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                isLoading={reconcilingId === payout.id}
                                disabled={reconcilingId === payout.id}
                                onClick={() => void reconcile(payout, 'paid')}
                              >
                                Confirm paid
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                isLoading={reconcilingId === payout.id}
                                disabled={reconcilingId === payout.id}
                                onClick={() =>
                                  void reconcile(payout, 'not-paid')
                                }
                              >
                                Confirm not paid
                              </Button>
                            </>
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