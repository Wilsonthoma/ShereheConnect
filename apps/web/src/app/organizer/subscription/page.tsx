'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { AlertCircle, Check, Gem } from 'lucide-react';
import {
  organizerApi,
  SubscriptionOverview,
  SubscriptionPlan,
} from '@/lib/organizerApi';
import { Button, FullPageLoader } from '@/components/ui';
import { toast } from '@/lib/toast';

const MpesaStkPushModal = dynamic(
  () =>
    import('@/components/organizer/MpesaStkPushModal').then(
      (mod) => mod.MpesaStkPushModal,
    ),
  {
    ssr: false,
    loading: () => null,
  },
);

function formatLimit(limit: number | null): string {
  return limit === null ? 'Unlimited' : String(limit);
}

function PlanOption({
  plan,
  hasActiveSubscription,
  isCurrent,
  onSelectPlan,
}: {
  plan: SubscriptionPlan;
  hasActiveSubscription: boolean;
  isCurrent: boolean;
  onSelectPlan: (plan: SubscriptionPlan) => void;
}) {
  const isPaidPlan = plan.priceKes > 0 && plan.code.toUpperCase() !== 'FREE';
  const canSelect = !isCurrent && isPaidPlan;

  return (
    <article className="flex flex-col border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-900 dark:text-white">
            {plan.name}
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            {plan.priceKes === 0
              ? 'Free'
              : `KES ${plan.priceKes.toLocaleString()} / ${plan.billingInterval.toLowerCase()}`}
          </p>
        </div>
        {isCurrent && (
          <Check
            className="h-5 w-5 text-emerald-600"
            aria-label="Current plan"
          />
        )}
      </div>
      <ul className="my-5 flex-1 space-y-3 text-sm text-slate-600 dark:text-slate-300">
        <li>{formatLimit(plan.maxEventsPerMonth)} events per month</li>
        <li>{formatLimit(plan.maxAttendeesEvent)} attendees per event</li>
      </ul>
      <Button
        type="button"
        variant={canSelect ? 'primary' : 'outline'}
        size="md"
        disabled={!canSelect}
        onClick={() => canSelect && onSelectPlan(plan)}
        className={
          canSelect
            ? 'w-full rounded-lg px-3 py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white border-none'
            : 'w-full rounded-lg px-3 py-2 text-sm font-semibold border-slate-200 text-slate-500 disabled:cursor-not-allowed disabled:opacity-70 dark:border-slate-700'
        }
      >
        {isCurrent
          ? 'Current plan'
          : isPaidPlan
            ? hasActiveSubscription
              ? `Switch to ${plan.code}`
              : `Subscribe to ${plan.code}`
            : 'Free tier'}
      </Button>
    </article>
  );
}

function SubscriptionPlansGridImpl({
  plans,
  activePlanId,
  onSelectPlan,
}: {
  plans: SubscriptionPlan[];
  activePlanId?: string;
  onSelectPlan: (chosenPlan: SubscriptionPlan) => void;
}) {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {plans.map((plan) => (
        <PlanOption
          key={plan.id}
          plan={plan}
          hasActiveSubscription={Boolean(activePlanId)}
          isCurrent={plan.id === activePlanId}
          onSelectPlan={onSelectPlan}
        />
      ))}
    </div>
  );
}

const SubscriptionPlansGrid = dynamic(
  () => Promise.resolve(SubscriptionPlansGridImpl),
  {
    ssr: false,
    loading: () => (
      <div className="grid gap-5 md:grid-cols-3">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div
            key={idx}
            className="h-56 border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 animate-pulse"
          />
        ))}
      </div>
    ),
  },
);

export default function SubscriptionPage() {
  const [overview, setOverview] = useState<SubscriptionOverview | null>(null);
  const [profilePhone, setProfilePhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlan | null>(
    null,
  );

  const loadSubscriptionData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const [subData, profileData] = await Promise.all([
        organizerApi.getSubscription(),
        organizerApi.getProfile().catch(() => null),
      ]);
      setOverview(subData);
      if (profileData?.phone) {
        setProfilePhone(profileData.phone);
      }
    } catch (error: unknown) {
      toast.error(
        'Could not load plans',
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSubscriptionData(true);
  }, [loadSubscriptionData]);

  if (loading) return <FullPageLoader message="Loading subscription..." />;

  if (!overview) {
    return (
      <p className="py-12 text-center text-sm text-slate-500">
        Subscription information is unavailable.
      </p>
    );
  }

  const activePlan = overview.activeSubscription?.plan;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="heading-display text-2xl md:text-3xl text-slate-800 dark:text-slate-100 mb-2">
          Subscription
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Manage your plan and billing via M-Pesa STK Push.
        </p>
      </div>

      {activePlan ? (
        <section className="flex flex-wrap items-center justify-between gap-5 border-y border-slate-200 py-5 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Gem className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">
                Current plan
              </p>
              <h3 className="font-bold text-slate-900 dark:text-white">
                {activePlan.name}
              </h3>
            </div>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {overview.eventsThisMonth} of{' '}
            {formatLimit(activePlan.maxEventsPerMonth)} events used this month
          </p>
        </section>
      ) : (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="flex items-center gap-3">
            <AlertCircle className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                No active subscription yet
              </p>
              <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
                You can host events without subscribing. Choose an optional
                plan to get plan benefits and reduce ticket commission from 6%
                to 3%.
              </p>
            </div>
          </div>
        </section>
      )}

      <SubscriptionPlansGrid
        plans={overview.plans}
        activePlanId={activePlan?.id}
        onSelectPlan={(chosenPlan) => setSelectedPlan(chosenPlan)}
      />

      <p className="border-l-2 border-emerald-600 pl-4 text-sm text-slate-600 dark:text-slate-300">
        Subscriptions are optional. Select a plan to receive an M-Pesa STK Push
        prompt; plan benefits and the reduced commission apply after Daraja
        confirms payment.
      </p>

      {selectedPlan && (
        <MpesaStkPushModal
          plan={selectedPlan}
          initialPhone={profilePhone}
          onClose={() => setSelectedPlan(null)}
          onRefreshSubscription={() => loadSubscriptionData(false)}
        />
      )}
    </div>
  );
}