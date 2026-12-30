'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Loader2, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui';
import {
  isValidKenyanMpesaPhone,
  normalizeKenyanPhone,
  organizerApi,
} from '@/lib/organizerApi';
import { payoutsApi, type OrganizerPayout, type PendingSettlementSummary } from '@/lib/payoutsApi';
import { toast } from '@/lib/toast';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export default function OrganizerPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [summary, setSummary] = useState<PendingSettlementSummary | null>(null);
  const [phone, setPhone] = useState('');
  const [loading, setLoading] = useState(true);
  const [savingPhone, setSavingPhone] = useState(false);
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
      setPhone(profile?.payoutPhone ?? '');
    } catch (loadError: unknown) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const savePhone = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeKenyanPhone(phone);
    if (!isValidKenyanMpesaPhone(normalized)) {
      setError('Enter a valid Kenyan M-Pesa number, such as 0712345678.');
      return;
    }

    setSavingPhone(true);
    setError(null);
    try {
      await payoutsApi.updatePayoutPhone(normalized);
      setPhone(normalized);
      toast.success('Payout number saved');
    } catch (saveError: unknown) {
      const message = errorMessage(saveError);
      setError(message);
      toast.error('Could not save payout number', message);
    } finally {
      setSavingPhone(false);
    }
  };

  const latestCompleted = payouts.find((payout) => payout.status === 'COMPLETED');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="heading-display text-2xl text-slate-900 dark:text-white">
          Payouts
        </h1>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Track settled ticket revenue and manage where your payouts are sent.
        </p>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm text-slate-500">Pending settlement</p>
          {loading ? (
            <Loader2 className="mt-3 h-5 w-5 animate-spin text-[#29ABE2]" />
          ) : (
            <>
              <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-white">
                KES {(summary?.unsettledGrossKes ?? 0).toLocaleString()}
              </p>
              <p className="text-sm text-slate-500">
                {summary?.unsettledCount ?? 0} confirmed bookings
              </p>
              {summary?.nextEligibleAt && (
                <p className="mt-3 text-xs text-slate-500">
                  Next eligible: {new Date(summary.nextEligibleAt).toLocaleString()}
                </p>
              )}
            </>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-[#1A8CC4]" />
            <h2 className="font-semibold text-slate-900 dark:text-white">
              M-Pesa payout number
            </h2>
          </div>
          <form onSubmit={savePhone} className="mt-3 flex flex-wrap gap-2">
            <input
              aria-label="M-Pesa payout number"
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="0712345678 or 254712345678"
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
            />
            <Button type="submit" variant="primary" isLoading={savingPhone}>
              Save number
            </Button>
          </form>
          <p className="mt-2 text-xs text-slate-500">
            Payouts are sent to this number after the event and settlement period.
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
            {latestCompleted.b2cReceipt
              ? ` · Receipt ${latestCompleted.b2cReceipt}`
              : ''}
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
            No payouts yet. Eligible confirmed bookings will appear here after the event and settlement period.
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
                  <tr
                    key={payout.id}
                    className="border-t border-slate-100 dark:border-slate-800"
                  >
                    <td className="p-3">{new Date(payout.createdAt).toLocaleDateString()}</td>
                    <td className="p-3">{payout._count?.bookings ?? '—'}</td>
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
            <Link href="/organizer/payments" className="text-sm font-medium text-[#1A8CC4] hover:underline">
              View ticket payment records
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
