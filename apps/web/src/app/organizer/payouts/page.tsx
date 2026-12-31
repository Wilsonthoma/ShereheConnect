'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Loader2, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui';
import { organizerApi, type OrganizerPaymentMethod } from '@/lib/organizerApi';
import { payoutsApi, type OrganizerPayout, type PendingSettlementSummary } from '@/lib/payoutsApi';
import { toast } from '@/lib/toast';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export default function OrganizerPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [summary, setSummary] = useState<PendingSettlementSummary | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<OrganizerPaymentMethod[]>([]);
  const [paymentMethodId, setPaymentMethodId] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingMethod, setSavingMethod] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [items, pending, profile] = await Promise.all([
        payoutsApi.listMyPayouts(),
        payoutsApi.getMyPayoutSummary(),
        organizerApi.getProfile(),
      ]);
      setPayouts(items);
      setSummary(pending);
      const eligibleMethods = (profile?.paymentMethods ?? []).filter(
        (method) =>
          method.isActive &&
          Boolean(method.phoneNumber) &&
          ['POCHI', 'SEND_MONEY'].includes(method.methodType),
      );
      setPaymentMethods(eligibleMethods);
      setPaymentMethodId(
        profile?.payoutMethodId ??
          eligibleMethods.find((method) => method.isDefault)?.id ??
          eligibleMethods[0]?.id ??
          '',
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

  const savePaymentMethod = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!paymentMethodId) {
      setError('Choose an active M-Pesa phone method before saving.');
      return;
    }

    setSavingMethod(true);
    setError(null);
    try {
      await payoutsApi.updatePayoutMethod(paymentMethodId);
      toast.success('Payout method saved');
    } catch (saveError: unknown) {
      const message = errorMessage(saveError);
      setError(message);
      toast.error('Could not save payout method', message);
    } finally {
      setSavingMethod(false);
    }
  };

  const latestCompleted = payouts.find((payout) => payout.status === 'COMPLETED');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="heading-display text-2xl text-slate-900 dark:text-white">Payouts</h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Track monthly ticket settlements and choose an M-Pesa payout method.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Estimated next payout</p>
          {loading ? (
            <Loader2 className="mt-3 h-5 w-5 animate-spin text-[#29ABE2]" />
          ) : (
            <>
              <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                KES {(summary?.unsettledGrossKes ?? 0).toLocaleString()}
              </p>
              <p className="text-sm text-slate-500">
                {summary?.unsettledCount ?? 0} confirmed bookings ·{' '}
                {((summary?.feeRateBps ?? 0) / 100).toFixed(0)}% commission
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Estimated net: KES {(summary?.estimatedNetKes ?? 0).toLocaleString()}
                {' · '}Fee: KES {(summary?.estimatedFeeKes ?? 0).toLocaleString()}
              </p>
              {summary?.nextPayoutAt && (
                <p className="mt-3 text-xs text-slate-500">
                  Monthly payout: {new Date(summary.nextPayoutAt).toLocaleString()}
                </p>
              )}
            </>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-[#1A8CC4]" />
            <h2 className="font-semibold text-slate-900 dark:text-white">Payout destination</h2>
          </div>
          {paymentMethods.length > 0 ? (
            <form onSubmit={savePaymentMethod} className="mt-3 space-y-3">
              <select
                aria-label="M-Pesa payout method"
                value={paymentMethodId}
                onChange={(event) => setPaymentMethodId(event.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
              >
                {paymentMethods.map((method) => (
                  <option key={method.id} value={method.id}>
                    {method.displayLabel || method.methodType} · {method.phoneNumber}
                    {method.isDefault ? ' · Default' : ''}
                  </option>
                ))}
              </select>
              <Button type="submit" variant="primary" isLoading={savingMethod}>
                Save payout method
              </Button>
            </form>
          ) : (
            <p className="mt-3 text-sm text-slate-500">
              Add an active M-Pesa Pochi or Send Money method with a phone number to enable
              automated payouts.
            </p>
          )}
          <p className="mt-2 text-xs text-slate-500">
            Payouts run monthly. Active subscribers pay 3% commission; standard accounts pay 6%.
          </p>
        </section>
      </div>

      {latestCompleted && (
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900 dark:bg-emerald-950/20">
          <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
            Last completed payout
          </p>
          <p className="mt-1 text-lg font-bold text-emerald-900 dark:text-emerald-100">
            KES {latestCompleted.netKes.toLocaleString()}
          </p>
          <p className="text-sm text-emerald-800 dark:text-emerald-300">
            {latestCompleted.processedAt
              ? new Date(latestCompleted.processedAt).toLocaleString()
              : new Date(latestCompleted.createdAt).toLocaleString()}
            {latestCompleted.b2cReceipt ? ` · Receipt ${latestCompleted.b2cReceipt}` : ''}
          </p>
        </section>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 p-5 dark:border-slate-800">
          <h2 className="font-bold text-slate-900 dark:text-white">Payout history</h2>
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading payouts…</div>
        ) : payouts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No payouts yet. Eligible confirmed bookings will appear here after the event and
            settlement period.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800">
                <tr>
                  <th className="p-3">Date</th>
                  <th className="p-3">Bookings</th>
                  <th className="p-3">Gross</th>
                  <th className="p-3">Fee</th>
                  <th className="p-3">Net</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Receipt</th>
                </tr>
              </thead>
              <tbody>
                {payouts.map((payout) => (
                  <tr key={payout.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-3">{new Date(payout.createdAt).toLocaleDateString()}</td>
                    <td className="p-3">{payout._count?.ledger ?? payout._count?.bookings ?? '—'}</td>
                    <td className="p-3">KES {payout.grossKes.toLocaleString()}</td>
                    <td className="p-3">KES {payout.feeKes.toLocaleString()}</td>
                    <td className="p-3 font-semibold">KES {payout.netKes.toLocaleString()}</td>
                    <td className="p-3">
                      <span className="inline-flex items-center gap-1">
                        {['PENDING', 'PROCESSING'].includes(payout.status) && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        {payout.status}
                      </span>
                      {payout.status === 'PENDING_REVIEW' && payout.failureReason && (
                        <p className="mt-1 max-w-48 text-xs text-amber-700 dark:text-amber-300">
                          {payout.failureReason}
                        </p>
                      )}
                    </td>
                    <td className="p-3">{payout.b2cReceipt || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loading && (
          <div className="border-t border-slate-100 p-4 text-right dark:border-slate-800">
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
