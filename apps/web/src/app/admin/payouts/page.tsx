'use client';

import { useCallback, useEffect, useState } from 'react';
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

type OrganizerPayoutPhoneRecord = {
  organizerId: string;
  businessName?: string | null;
  payoutPhone: string | null;
  payoutMethodId?: string | null;
};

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
      return 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
  }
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

  // Grant subscription state
  const [granting, setGranting] = useState(false);
  const [organizerUserId, setOrganizerUserId] = useState('');
  const [planCode, setPlanCode] = useState('PRO');
  const [months, setMonths] = useState('1');

  // Admin CRUD for organizer default payout phone
  const [targetOrganizerId, setTargetOrganizerId] = useState('');
  const [payoutPhoneInput, setPayoutPhoneInput] = useState('');
  const [phoneChangeReason, setPhoneChangeReason] = useState('');
  const [phoneRecord, setPhoneRecord] =
    useState<OrganizerPayoutPhoneRecord | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);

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
    if (!window.confirm('Start a payout run for all eligible organizers?')) {
      return;
    }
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
        toast.info(
          'Payout run already in progress',
          'Wait for the current run to finish.',
        );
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

  const grantSubscription = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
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
    if (
      !window.confirm(
        `Retry the payout of KES ${payout.netKes.toLocaleString()}?`,
      )
    )
      return;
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

  const saveSetting = async (
    event: React.FormEvent<HTMLFormElement>,
    setting: PlatformSetting,
  ) => {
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
      setSettings((current) =>
        current.map((row) => (row.key === saved.key ? saved : row)),
      );
      toast.success('Setting saved');
    } catch (saveError: unknown) {
      const message = errorMessage(saveError);
      setError(message);
      toast.error('Could not save setting', message);
    } finally {
      setSavingKey(null);
    }
  };

  const fetchOrganizerPhone = async (orgId: string) => {
    const cleanId = orgId.trim();
    if (!cleanId) {
      setError('Enter an organizer ID first.');
      return;
    }
    setPhoneBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/organizers/${encodeURIComponent(cleanId)}/payout-phone`,
        { credentials: 'include' },
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data?.message || 'Could not load organizer payout phone.',
        );
      }
      const record: OrganizerPayoutPhoneRecord = {
        organizerId: data.organizerId ?? data.id ?? cleanId,
        businessName: data.businessName ?? null,
        payoutPhone: data.payoutPhone ?? null,
        payoutMethodId: data.payoutMethodId ?? null,
      };
      setPhoneRecord(record);
      setPayoutPhoneInput(record.payoutPhone ?? '');
    } catch (fetchError: unknown) {
      setError(errorMessage(fetchError));
    } finally {
      setPhoneBusy(false);
    }
  };

  const saveOrganizerPhone = async (
    event: React.FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    const cleanId = targetOrganizerId.trim();
    const cleanPhone = payoutPhoneInput.trim();
    if (!cleanId) {
      setError('Organizer ID is required.');
      return;
    }
    if (!cleanPhone) {
      setError('Enter a valid M-Pesa payout phone number.');
      return;
    }

    setPhoneBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/organizers/${encodeURIComponent(cleanId)}/payout-phone`,
        {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phoneNumber: cleanPhone,
            reason: phoneChangeReason.trim() || undefined,
          }),
        },
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data?.message || 'Could not update organizer payout phone.',
        );
      }
      const record: OrganizerPayoutPhoneRecord = {
        organizerId: data.organizerId ?? data.id ?? cleanId,
        businessName: data.businessName ?? phoneRecord?.businessName ?? null,
        payoutPhone: data.payoutPhone ?? cleanPhone,
        payoutMethodId: data.payoutMethodId ?? phoneRecord?.payoutMethodId ?? null,
      };
      setPhoneRecord(record);
      setPhoneChangeReason('');
      toast.success('Organizer payout phone updated');
      await load();
    } catch (saveError: unknown) {
      const message = errorMessage(saveError);
      setError(message);
      toast.error('Could not update payout phone', message);
    } finally {
      setPhoneBusy(false);
    }
  };

  const clearOrganizerPhone = async () => {
    const cleanId = targetOrganizerId.trim();
    if (!cleanId) {
      setError('Organizer ID is required.');
      return;
    }
    if (
      !window.confirm(
        `Remove the default payout phone number for organizer ${cleanId}? Automated payouts will be skipped until set again.`,
      )
    ) {
      return;
    }

    setPhoneBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/admin/organizers/${encodeURIComponent(cleanId)}/payout-phone`,
        {
          method: 'DELETE',
          credentials: 'include',
        },
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data?.message || 'Could not clear organizer payout phone.',
        );
      }
      setPhoneRecord({
        organizerId: cleanId,
        businessName: phoneRecord?.businessName ?? null,
        payoutPhone: null,
        payoutMethodId: phoneRecord?.payoutMethodId ?? null,
      });
      setPayoutPhoneInput('');
      toast.success('Organizer payout phone removed');
      await load();
    } catch (clearError: unknown) {
      const message = errorMessage(clearError);
      setError(message);
      toast.error('Could not remove payout phone', message);
    } finally {
      setPhoneBusy(false);
    }
  };

  const selectPayoutForPhoneEdit = (payout: OrganizerPayout) => {
    const currentPhone =
      payout.organizer?.payoutPhone || payout.mpesaPhone || '';
    setTargetOrganizerId(payout.organizerId);
    setPayoutPhoneInput(currentPhone);
    setPhoneRecord({
      organizerId: payout.organizerId,
      businessName: payout.organizer?.businessName ?? null,
      payoutPhone: currentPhone || null,
    });
  };

  // Defensive: payouts should always be an array (API client normalizes), but
  // guard anyway in case the shape regresses.
  const safePayouts: OrganizerPayout[] = Array.isArray(payouts) ? payouts : [];
  const reviewCount = safePayouts.filter((p) =>
    ['PENDING_REVIEW', 'MANUAL_REQUIRED', 'FAILED'].includes(p.status),
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="heading-display text-2xl text-slate-900 dark:text-white">
            Payout administration
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Review monthly organizer settlements, run eligible payouts, manage
            organizer payout numbers, and configure commission policy.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={loading || running}
            onClick={() => void load()}
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </Button>
          <Button
            type="button"
            variant="primary"
            isLoading={running}
            disabled={running}
            onClick={() => void run()}
          >
            {running ? 'Running payouts...' : 'Run monthly payouts'}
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

      {reviewCount > 0 && (
        <div
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200"
        >
          {reviewCount}{' '}
          {reviewCount === 1
            ? 'payout currently requires'
            : 'payouts currently require'}{' '}
          reconciliation, manual handling, or retry.
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div>
            <h2 className="font-bold text-slate-900 dark:text-white">
              Organizer payouts
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Showing {safePayouts.length}{' '}
              {safePayouts.length === 1 ? 'payout' : 'payouts'}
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
            Loading payouts...
          </div>
        ) : safePayouts.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No payouts match this filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-left text-sm">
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
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Default phone: {displayPhone}
                        </p>
                        <button
                          type="button"
                          onClick={() => selectPayoutForPhoneEdit(payout)}
                          className="mt-1 text-xs font-medium text-[#1A8CC4] hover:underline"
                        >
                          Manage payout phone
                        </button>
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
                          {payout.b2cReceipt ||
                            payout.failureReason ||
                            '—'}
                        </p>
                      </td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-2">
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

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-bold text-slate-900 dark:text-white">
          Organizer default payout phone (Admin CRUD)
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Organizers cannot self-edit their default payout number. Use this
          tool when an organizer requests an official update or removal.
        </p>

        <form
          onSubmit={(event) => void saveOrganizerPhone(event)}
          className="mt-4 space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label
                htmlFor="admin-target-organizer-id"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Organizer ID
              </label>
              <div className="flex gap-2">
                <input
                  id="admin-target-organizer-id"
                  required
                  value={targetOrganizerId}
                  onChange={(event) =>
                    setTargetOrganizerId(event.target.value)
                  }
                  placeholder="Organizer ID or UUID"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={phoneBusy}
                  onClick={() => void fetchOrganizerPhone(targetOrganizerId)}
                >
                  Load current
                </Button>
              </div>
            </div>

            <div>
              <label
                htmlFor="admin-payout-phone"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                M-Pesa payout phone
              </label>
              <input
                id="admin-payout-phone"
                required
                value={payoutPhoneInput}
                onChange={(event) => setPayoutPhoneInput(event.target.value)}
                placeholder="e.g. 254712345678"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="admin-payout-phone-reason"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Change request note (optional)
            </label>
            <input
              id="admin-payout-phone-reason"
              value={phoneChangeReason}
              onChange={(event) => setPhoneChangeReason(event.target.value)}
              placeholder="Ticket or organizer request reference"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          {phoneRecord && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
              <span className="font-semibold">Loaded record:</span>{' '}
              {phoneRecord.businessName || phoneRecord.organizerId} · Current
              phone:{' '}
              <span className="font-mono font-semibold">
                {phoneRecord.payoutPhone || 'None set'}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              variant="primary"
              isLoading={phoneBusy}
              disabled={phoneBusy}
            >
              Save payout phone
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={phoneBusy || !targetOrganizerId.trim()}
              onClick={() => void clearOrganizerPhone()}
            >
              Clear payout phone
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-bold text-slate-900 dark:text-white">
          Grant organizer subscription
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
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
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white sm:col-span-2"
          />
          <select
            aria-label="Subscription plan"
            value={planCode}
            onChange={(event) => setPlanCode(event.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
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
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <div className="sm:col-span-4">
            <Button
              type="submit"
              variant="outline"
              isLoading={granting}
              disabled={granting}
            >
              {granting ? 'Granting...' : 'Grant subscription'}
            </Button>
          </div>
        </form>
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="font-bold text-slate-900 dark:text-white">
          Platform settings
        </h2>
        <div className="mt-4 space-y-3">
          {settings.map((setting) => (
            <form
              key={setting.key}
              className="flex flex-wrap items-center gap-3"
              onSubmit={(event) => void saveSetting(event, setting)}
            >
              <label
                htmlFor={`setting-${setting.key}`}
                className="w-full text-sm font-medium text-slate-800 dark:text-slate-200 sm:w-64"
              >
                {setting.key}
              </label>
              {setting.key === 'payouts_enabled' ? (
                <select
                  id={`setting-${setting.key}`}
                  name="value"
                  defaultValue={setting.value}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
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
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              )}
              <Button
                type="submit"
                size="sm"
                variant="outline"
                isLoading={savingKey === setting.key}
                disabled={savingKey === setting.key}
              >
                {savingKey === setting.key ? 'Saving...' : 'Save'}
              </Button>
            </form>
          ))}
          {!loading && settings.length === 0 && (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No settings are configured.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}