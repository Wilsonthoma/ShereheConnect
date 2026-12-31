'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Loader2, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui';
import {
  payoutsApi,
  type OrganizerPayout,
  type PayoutStatus,
  type PlatformSetting,
} from '@/lib/payoutsApi';
import { toast } from '@/lib/toast';
import { paymentsApi } from '@/lib/paymentsApi';

const STATUSES: Array<PayoutStatus | 'ALL'> = [
  'ALL',
  'PENDING',
  'PROCESSING',
  'PENDING_REVIEW',
  'COMPLETED',
  'FAILED',
  'REVERSED',
  'MANUAL_REQUIRED',
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

export default function AdminPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [settings, setSettings] = useState<PlatformSetting[]>([]);
  const [status, setStatus] = useState<PayoutStatus | 'ALL'>('ALL');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [manualId, setManualId] = useState<string | null>(null);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [granting, setGranting] = useState(false);
  const [organizerUserId, setOrganizerUserId] = useState('');
  const [planCode, setPlanCode] = useState('PRO');
  const [months, setMonths] = useState('1');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filter = status === 'ALL' ? undefined : { status };
      const [items, rows] = await Promise.all([
        payoutsApi.listAllPayouts(filter),
        payoutsApi.getSettings(),
      ]);
      setPayouts(items);
      setSettings(rows);
    } catch (loadError: unknown) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async () => {
    if (!window.confirm('Start a payout run for all eligible organizers?')) return;
    setRunning(true);
    setError(null);
    try {
      const result = await payoutsApi.runPayouts();
      if (result.disabled) {
        toast.warning(
          'Payouts are disabled',
          'Enable payouts in platform settings before starting a run.',
        );
      } else if (result.locked) {
        toast.info('Payout run already in progress', 'Wait for the current run to finish.');
      } else {
        toast.success(
          'Payout run finished',
          `${result.processed} processing · ${result.pendingReview ?? 0} under review · ${result.skipped} skipped · ${result.failed} failed`,
        );
      }
      await load();
    } catch (runError: unknown) {
      const message = errorMessage(runError);
      setError(message);
      toast.error('Payout run failed', message);
    } finally {
      setRunning(false);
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

  const grantSubscription = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setGranting(true);
    try {
      await paymentsApi.grantOrganizerSubscription({
        organizerUserId: organizerUserId.trim(),
        planCode,
        months: Number(months),
      });
      toast.success('Subscription granted');
      setOrganizerUserId('');
    } catch (grantError: unknown) {
      const message = errorMessage(grantError);
      setError(message);
      toast.error('Could not grant subscription', message);
    } finally {
      setGranting(false);
    }
  };

  const retry = async (payout: OrganizerPayout) => {
    if (!window.confirm(`Retry the payout of KES ${payout.netKes.toLocaleString()}?`)) return;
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

  const reconcile = async (payout: OrganizerPayout, outcome: 'paid' | 'not-paid') => {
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

  const saveSetting = async (event: React.FormEvent<HTMLFormElement>, setting: PlatformSetting) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const value = String(formData.get('value') ?? '').trim();
    if (!value) {
      setError('Setting value cannot be empty.');
      return;
    }
    setSavingKey(setting.key);
    setError(null);
    try {
      const saved = await payoutsApi.setSetting(setting.key, value);
      setSettings((current) => current.map((row) => (row.key === saved.key ? saved : row)));
      toast.success('Setting saved');
    } catch (saveError: unknown) {
      const message = errorMessage(saveError);
      setError(message);
      toast.error('Could not save setting', message);
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-display text-2xl text-slate-900 dark:text-white">
            Payout administration
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review monthly organizer settlements, run eligible payouts and configure commission
            policy.
          </p>
        </div>
        <Button type="button" variant="primary" isLoading={running} onClick={() => void run()}>
          {!running && <RotateCw className="h-4 w-4" />}
          Run monthly payouts
        </Button>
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
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <h2 className="font-bold text-slate-900 dark:text-white">Organizer payouts</h2>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-slate-500">Status</span>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value as PayoutStatus | 'ALL')}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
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
          <div className="flex justify-center p-8">
            <Loader2 className="h-6 w-6 animate-spin text-[#29ABE2]" />
          </div>
        ) : payouts.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500">No payouts match this filter.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800">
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
              <tbody>
                {payouts.map((payout) => (
                  <tr key={payout.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="p-3">
                      <p className="font-medium text-slate-900 dark:text-white">
                        {payout.organizer?.businessName || payout.organizerId}
                      </p>
                      <p className="text-xs text-slate-500">
                        {payout.organizer?.payoutPhone || payout.mpesaPhone}
                      </p>
                    </td>
                    <td className="p-3 text-xs">
                      {new Date(payout.periodStart).toLocaleDateString()} –{' '}
                      {new Date(payout.periodEnd).toLocaleDateString()}
                    </td>
                    <td className="p-3">
                      {payout._count?.ledger ?? payout._count?.bookings ?? '—'}
                    </td>
                    <td className="p-3">KES {payout.grossKes.toLocaleString()}</td>
                    <td className="p-3">KES {payout.feeKes.toLocaleString()}</td>
                    <td className="p-3 font-semibold">KES {payout.netKes.toLocaleString()}</td>
                    <td className="p-3">
                      <p>{payout.status}</p>
                      <p className="text-xs text-slate-500">
                        {payout.b2cReceipt || payout.failureReason || '—'}
                      </p>
                    </td>
                    <td className="p-3">
                      {payout.status === 'FAILED' && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          isLoading={retryingId === payout.id}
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
                          onClick={() => void markManualPaid(payout)}
                        >
                          Mark paid
                        </Button>
                      )}
                      {payout.status === 'PENDING_REVIEW' && (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            isLoading={reconcilingId === payout.id}
                            onClick={() => void reconcile(payout, 'paid')}
                          >
                            Confirm paid
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            isLoading={reconcilingId === payout.id}
                            onClick={() => void reconcile(payout, 'not-paid')}
                          >
                            Confirm not paid
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-bold text-slate-900 dark:text-white">Grant organizer subscription</h2>
        <p className="mt-1 text-sm text-slate-500">
          Active subscribers receive the reduced 3% payout commission.
        </p>
        <form
          onSubmit={(event) => void grantSubscription(event)}
          className="mt-4 grid gap-3 sm:grid-cols-4"
        >
          <input
            required
            aria-label="Organizer user ID"
            value={organizerUserId}
            onChange={(event) => setOrganizerUserId(event.target.value)}
            placeholder="Organizer user UUID"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 sm:col-span-2"
          />
          <select
            aria-label="Subscription plan"
            value={planCode}
            onChange={(event) => setPlanCode(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="PRO">Pro</option>
            <option value="BUSINESS">Business</option>
          </select>
          <input
            type="number"
            min="1"
            max="36"
            required
            aria-label="Subscription months"
            value={months}
            onChange={(event) => setMonths(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <div className="sm:col-span-4">
            <Button type="submit" variant="outline" isLoading={granting}>
              Grant subscription
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-bold text-slate-900 dark:text-white">Platform settings</h2>
        <div className="mt-4 space-y-3">
          {settings.map((setting) => (
            <form
              key={setting.key}
              className="flex flex-wrap items-center gap-3"
              onSubmit={(event) => void saveSetting(event, setting)}
            >
              <label
                htmlFor={`setting-${setting.key}`}
                className="w-full text-sm font-medium sm:w-64"
              >
                {setting.key}
              </label>
              {setting.key === 'payouts_enabled' ? (
                <select
                  id={`setting-${setting.key}`}
                  name="value"
                  defaultValue={setting.value}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="true">Enabled</option>
                  <option value="false">Disabled</option>
                </select>
              ) : (
                <input
                  id={`setting-${setting.key}`}
                  name="value"
                  defaultValue={setting.value}
                  inputMode="numeric"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              )}
              <Button
                type="submit"
                size="sm"
                variant="outline"
                isLoading={savingKey === setting.key}
              >
                Save
              </Button>
            </form>
          ))}
          {!loading && settings.length === 0 && (
            <p className="text-sm text-slate-500">No settings are configured.</p>
          )}
        </div>
      </section>
    </div>
  );
}
