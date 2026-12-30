'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  Ticket,
  Users,
  TrendingUp,
  AlertCircle,
  Clock,
  ArrowRight,
  Wallet,
} from 'lucide-react';
import { organizerApi, OrganizerProfile } from '@/lib/organizerApi';
import { FullPageLoader } from '@/components/ui';
import { payoutsApi, OrganizerPayout, PendingSettlementSummary } from '@/lib/payoutsApi';

const STATS = [
  { label: 'Total Events', value: '0', icon: Calendar, trend: '+0 this month' },
  { label: 'Tickets Sold', value: '0', icon: Ticket, trend: '+0 this week' },
  { label: 'Attendees', value: '0', icon: Users, trend: 'No attendees yet' },
  { label: 'Revenue', value: 'KES 0', icon: TrendingUp, trend: 'No revenue yet' },
];

export default function OrganizerDashboardPage() {
  const [profile, setProfile] = useState<OrganizerProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [payoutSummary, setPayoutSummary] = useState<PendingSettlementSummary | null>(null);
  const [lastPayout, setLastPayout] = useState<OrganizerPayout | null>(null);
  const [payoutError, setPayoutError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    organizerApi
      .getProfile()
      .then((result) => {
        if (active) setProfile(result);
      })
      .catch((error: unknown) => {
        if (active) {
          setPayoutError(
            error instanceof Error ? error.message : 'Unable to load organizer profile.',
          );
        }
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });

    Promise.all([
      payoutsApi.getMyPayoutSummary(),
      payoutsApi.listMyPayouts({ status: 'COMPLETED' }),
    ])
      .then(([summary, completedPayouts]) => {
        if (!active) return;
        setPayoutSummary(summary);
        setLastPayout(completedPayouts[0] ?? null);
      })
      .catch((error: unknown) => {
        if (active) {
          setPayoutError(
            error instanceof Error ? error.message : 'Unable to load payout information.',
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const kycStatus = profile?.kycStatus;
  const needsVerification = kycStatus !== 'VERIFIED';

  if (loadingProfile) {
    return <FullPageLoader message="Loading organizer dashboard..." />;
  }

  return (
    <div className="space-y-6">
      {/* ── 1. Greeting ───────────────────────────────────────── */}
      <div>
        <h2 className="heading-display text-2xl md:text-3xl text-slate-800 dark:text-slate-100 mb-2">
          Welcome to your dashboard
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Here&apos;s an overview of your events and performance.
        </p>
      </div>

      {/* ── 2. Verification first — this is the primary action ── */}
      {needsVerification && (
        <div
          className={`rounded-2xl p-5 border ${
            kycStatus === 'PENDING'
              ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900/50'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900/50'
          }`}
        >
          <div className="flex items-start gap-4 flex-wrap">
            <div
              className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                kycStatus === 'PENDING'
                  ? 'bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-400'
                  : 'bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-400'
              }`}
            >
              {kycStatus === 'PENDING' ? (
                <Clock className="w-5 h-5" />
              ) : (
                <AlertCircle className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h3
                className={`font-bold text-base mb-1 ${
                  kycStatus === 'PENDING'
                    ? 'text-blue-900 dark:text-blue-200'
                    : 'text-amber-900 dark:text-amber-200'
                }`}
              >
                {kycStatus === 'NOT_SUBMITTED'
                  ? 'Complete your organizer verification'
                  : kycStatus === 'NEEDS_REVISION'
                  ? 'Your submission needs changes'
                  : kycStatus === 'REJECTED'
                  ? 'Your verification was rejected'
                  : kycStatus === 'PENDING'
                  ? 'Verification pending review'
                  : 'Complete your verification to start hosting events'}
              </h3>
              <p
                className={`text-sm mb-3 ${
                  kycStatus === 'PENDING'
                    ? 'text-blue-800 dark:text-blue-300/90'
                    : 'text-amber-800 dark:text-amber-300/90'
                }`}
              >
                {kycStatus === 'NOT_SUBMITTED'
                  ? 'Complete onboarding and submit your business, documents, and payment details for admin review.'
                  : kycStatus === 'PENDING'
                  ? 'Your details have been submitted and are being reviewed by our team. You will be notified via email once approved.'
                  : 'Complete onboarding and submit your details for admin review before creating events.'}
              </p>
              {profile?.kycNotes && kycStatus === 'NEEDS_REVISION' && (
                <p className="text-sm text-red-700 dark:text-red-300 mb-3">
                  <strong>Admin note:</strong> {profile.kycNotes}
                </p>
              )}

              {kycStatus !== 'PENDING' && (
                <Link
                  href="/organizer/onboarding"
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-brand-gradient text-white text-sm font-semibold hover:-translate-y-0.5 hover:shadow-lg transition-all"
                >
                  {kycStatus === 'NEEDS_REVISION'
                    ? 'Update submission'
                    : kycStatus === 'REJECTED'
                    ? 'Resubmit'
                    : 'Start Onboarding'}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── 3. Stats (analytics summary) ──────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {STATS.map((stat) => {
          const Icon = stat.icon;
          return (
            <div
              key={stat.label}
              className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5"
            >
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-xl bg-brand-gradient flex items-center justify-center">
                  <Icon className="w-5 h-5 text-white" />
                </div>
              </div>
              <div className="text-2xl font-bold text-slate-800 dark:text-slate-100 mb-1">
                {stat.value}
              </div>
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                {stat.label}
              </div>
              <div className="text-xs text-slate-400 dark:text-slate-500 mt-2">
                {stat.trend}
              </div>
            </div>
          );
        })}
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="rounded-xl bg-[#E0F2FE] p-3 text-[#1A8CC4] dark:bg-[#29ABE2]/15 dark:text-[#29ABE2]">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 dark:text-white">
                Payouts
              </h3>
              <p className="mt-1 text-sm text-slate-500">
                Pending payout: KES{' '}
                {(payoutSummary?.unsettledGrossKes ?? 0).toLocaleString()} (
                {payoutSummary?.unsettledCount ?? 0} bookings)
              </p>
              <p className="mt-1 text-sm text-slate-500">
                {lastPayout
                  ? `Last payout: KES ${lastPayout.netKes.toLocaleString()} on ${new Date(lastPayout.processedAt ?? lastPayout.createdAt).toLocaleDateString()}${lastPayout.b2cReceipt ? ` · Receipt ${lastPayout.b2cReceipt}` : ''}`
                  : 'No completed payout yet.'}
              </p>
              {!profile?.payoutPhone && (
                <p className="mt-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                  Add your M-Pesa payout number to receive settlements.
                </p>
              )}
              {payoutError && (
                <p role="alert" className="mt-2 text-xs text-red-600">
                  {payoutError}
                </p>
              )}
            </div>
          </div>
          <Link
            href="/organizer/payouts"
            className="inline-flex items-center gap-2 rounded-full bg-brand-gradient px-4 py-2 text-sm font-semibold text-white"
          >
            {profile?.payoutPhone ? 'Manage payouts' : 'Add payout number'}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* ── 4. Analytics / events — last section ──────────────── */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center">
        <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-brand-gradient flex items-center justify-center">
          <Calendar className="w-8 h-8 text-white" />
        </div>
        <h3 className="font-bold text-lg text-slate-800 dark:text-slate-100 mb-2">
          {kycStatus === 'VERIFIED'
            ? 'No events yet'
            : 'Event creation unlocks after verification'}
        </h3>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-6 max-w-md mx-auto">
          {kycStatus === 'VERIFIED'
            ? 'Create your first event and start selling tickets across Kenya.'
            : 'Once your organizer account is verified by an admin, you can start creating events.'}
        </p>
        {kycStatus === 'VERIFIED' ? (
          <Link
            href="/organizer/events/new"
            className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-full bg-brand-gradient text-white text-sm font-semibold hover:-translate-y-0.5 hover:shadow-lg transition-all"
          >
            Create Event
          </Link>
        ) : null}
      </div>
    </div>
  );
}