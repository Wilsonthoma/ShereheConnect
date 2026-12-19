'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui';
import { organizerApi, type OrganizerPaymentMethod } from '@/lib/organizerApi';
import {
  payoutsApi,
  type OrganizerPayout,
  type PendingSettlementSummary,
} from '@/lib/payoutsApi';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

function formatCommissionPercent(feeRateBps?: number | null): string {
  const pct = (feeRateBps ?? 0) / 100;
  return `${pct.toFixed(2).replace(/\.?0+$/, '')}%`;
}

function formatDateTime(value?: string | Date | null): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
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
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
}

export default function OrganizerPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [summary, setSummary] = useState<PendingSettlementSummary | null>(null);
  const [defaultMethod, setDefaultMethod] =
    useState<OrganizerPaymentMethod | null>(null);
  const [fallbackPhone, setFallbackPhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [requestNotice, setRequestNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [items, pending, profile] = await Promise.all([
        payoutsApi.listMyPayouts(),
        payoutsApi.getMyPayoutSummary(),
        organizerApi.getProfile(),
      ]);
      setError(null);
      setPayouts(items);
      setSummary(pending);

      const eligibleMethods = (profile?.paymentMethods ?? []).filter(
        (method) =>
          method.isActive &&
          Boolean(method.phoneNumber) &&
          ['POCHI', 'SEND_MONEY'].includes(method.methodType),
      );

      const resolvedDefault =
        (profile?.payoutMethodId
          ? eligibleMethods.find(
              (method) => method.id === profile.payoutMethodId,
            )
          : undefined) ??
        eligibleMethods.find((method) => method.isDefault) ??
        eligibleMethods[0] ??
        null;

      setDefaultMethod(resolvedDefault);
      setFallbackPhone(
        resolvedDefault?.phoneNumber ?? profile?.payoutPhone ?? null,
      );
    } catch (loadError: unknown) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const latestCompleted = payouts.find(
    (payout) => payout.status === 'COMPLETED',
  );
  const attentionCount = payouts.filter((payout) =>
    ['PENDING_REVIEW', 'MANUAL_REQUIRED', 'FAILED'].includes(payout.status),
  ).length;
  const hasActiveRequest = payouts.some((payout) =>
    ['PENDING', 'PROCESSING', 'PENDING_REVIEW', 'MANUAL_REQUIRED'].includes(
      payout.status,
    ),
  );
  const destinationPhone = defaultMethod?.phoneNumber || fallbackPhone || null;
  const canRequestPayout =
    !loading &&
    !requesting &&
    !hasActiveRequest &&
    Boolean(destinationPhone) &&
    (summary?.estimatedNetKes ?? 0) > 0;

  const handleRequestPayout = async () => {
    if (!canRequestPayout) return;
    setRequesting(true);
    setRequestNotice(null);
    setError(null);

    try {
      const api = payoutsApi as typeof payoutsApi & {
        requestPayout?: () => Promise<OrganizerPayout>;
      };
      if (typeof api.requestPayout === 'function') {
        await api.requestPayout();
      } else {
        const res = await fetch('/api/payouts/requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as {
            message?: string;
          } | null;
          throw new Error(
            data?.message || 'Failed to submit payout request.',
          );
        }
      }
      setRequestNotice(
        'Payout request submitted. An administrator will review and send it.',
      );
      await load();
    } catch (reqError: unknown) {
      setError(errorMessage(reqError));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="heading-display text-2xl text-slate-900 dark:text-white">
            Payouts
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Request ticket settlements on demand and track admin approval and
            M-Pesa B2C disbursement.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={loading || requesting}
            onClick={() => void load()}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </Button>
          <Button
            type="button"
            disabled={!canRequestPayout}
            onClick={() => void handleRequestPayout()}
          >
            {requesting ? 'Requesting...' : 'Request payout'}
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

      {requestNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200"
        >
          {requestNotice}
        </div>
      )}

      {attentionCount > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          {attentionCount}{' '}
          {attentionCount === 1 ? 'payout has' : 'payouts have'} status notes or
          review requirements in your payout history below.
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-slate-500 dark:text-slate-400">
              Available for payout request
            </h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              {formatCommissionPercent(summary?.feeRateBps)} commission
            </span>
          </div>

          {loading ? (
            <div className="mt-4 space-y-2">
              <div className="h-8 w-40 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
              <div className="h-4 w-56 animate-pulse rounded bg-slate-100 dark:bg-slate-800" />
            </div>
          ) : (
            <>
              <p className="mt-2 text-2xl font-bold text-slate-900 dark:text-white">
                KES {(summary?.estimatedNetKes ?? 0).toLocaleString()}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Estimated net after KES{' '}
                {(summary?.estimatedFeeKes ?? 0).toLocaleString()} fee
              </p>
              <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    Unsettled gross
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200">
                    KES {(summary?.grossKes ?? 0).toLocaleString()}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">
                    Confirmed bookings
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200">
                    {summary?.bookingsCount ?? 0}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                {hasActiveRequest
                  ? 'A payout request is already awaiting review or disbursement.'
                  : !destinationPhone
                    ? 'Assign a default payout phone before requesting.'
                    : (summary?.estimatedNetKes ?? 0) <= 0
                      ? 'No eligible balance available to request yet.'
                      : 'Payouts are manual: submit a request for admin approval and B2C transfer.'}
              </p>
            </>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900 dark:text-white">
              Payout destination
            </h2>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
              Default
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Locked to the number configured during onboarding.
          </p>

          {loading ? (
            <div className="mt-4 h-16 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
          ) : destinationPhone ? (
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/50">
              <p className="font-mono text-base font-semibold text-slate-900 dark:text-white">
                {destinationPhone}
              </p>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {defaultMethod
                  ? `${defaultMethod.displayLabel || defaultMethod.methodType} · Default onboarding method`
                  : 'Default onboarding payout number'}
              </p>
            </div>
          ) : (
            <div className="mt-4 rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-300">
              No default payout number is on file yet. Contact an administrator
              to assign your onboarding payout number.
            </div>
          )}

          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            Changes to your payout number are handled by an administrator upon
            request. Commission: 3% for active subscribers, 6% for standard
            accounts.
          </p>
        </section>
      </div>

      {latestCompleted && (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900 dark:bg-emerald-950/20">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
              Last completed payout
            </h2>
            <span className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
              {latestCompleted.b2cReceipt
                ? `Receipt: ${latestCompleted.b2cReceipt}`
                : 'Completed'}
            </span>
          </div>
          <p className="mt-1 text-xl font-bold text-emerald-950 dark:text-emerald-100">
            KES {latestCompleted.netKes.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-emerald-800 dark:text-emerald-300">
            Processed on{' '}
            {formatDateTime(
              latestCompleted.processedAt ?? latestCompleted.createdAt,
            )}
          </p>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 p-5 dark:border-slate-800">
          <h2 className="font-bold text-slate-900 dark:text-white">
            Payout history
          </h2>
          {!loading && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {payouts.length} {payouts.length === 1 ? 'record' : 'records'}
            </span>
          )}
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Loading payouts...
          </div>
        ) : payouts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No payouts yet. Once eligible bookings settle, click Request payout
            above to submit a request.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Bookings</th>
                  <th className="px-4 py-3">Gross</th>
                  <th className="px-4 py-3">Fee</th>
                  <th className="px-4 py-3">Net</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {payouts.map((payout) => {
                  const bookingCount =
                    payout._count?.ledger ?? payout._count?.bookings ?? '—';
                  return (
                    <tr
                      key={payout.id}
                      className="transition-colors hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        {formatDate(payout.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">
                        {bookingCount}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                        KES {payout.grossKes.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-slate-400">
                        KES {payout.feeKes.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-semibold text-slate-900 dark:text-white">
                        KES {payout.netKes.toLocaleString()}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadgeClass(
                            payout.status,
                          )}`}
                        >
                          {payout.status}
                        </span>
                        {payout.failureReason && (
                          <p className="mt-1 max-w-56 text-xs text-amber-800 dark:text-amber-300">
                            {payout.failureReason}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap font-mono text-xs text-slate-600 dark:text-slate-300">
                        {payout.b2cReceipt || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && (
          <div className="border-t border-slate-100 px-5 py-3.5 text-right dark:border-slate-800">
            <Link
              href="/organizer/payments"
              className="text-sm font-medium text-[#1A8CC4] hover:underline"
            >
              View ticket payment records
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}