'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Calendar, Ticket, Heart, Bell, Wallet } from 'lucide-react';
import { useAuth } from '@/lib/useAuth';
import { getToken } from '@/lib/auth';
import { api } from '@/lib/api';
import { bookingsApi } from '@/lib/bookingsApi';
import { Button } from '@/components/ui';

const ProtectedRoute = dynamic(
  () => import('@/components/auth').then((mod) => mod.ProtectedRoute),
  {
    ssr: false,
    loading: () => (
      <div className="min-h-screen bg-light dark:bg-slate-950 py-10 md:py-16">
        <div className="container-fluid space-y-6 animate-pulse">
          <div className="h-9 w-64 rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="h-32 rounded-2xl bg-slate-200 dark:bg-slate-800"
              />
            ))}
          </div>
        </div>
      </div>
    ),
  },
);

function parsePromoBalance(source: unknown): number {
  if (!source || typeof source !== 'object') return 0;
  const record = source as Record<string, unknown>;
  const nestedUser =
    record.user && typeof record.user === 'object'
      ? (record.user as Record<string, unknown>)
      : record;
  const raw = nestedUser.promoBalanceKes ?? record.promoBalanceKes ?? 0;
  const num = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

interface DashboardCounts {
  tickets: number;
  bookings: number;
  wishlist: number;
  notifications: number;
  balanceKes: number;
}

function DashboardStatsGrid({
  counts,
  loading,
  formattedBalance,
}: {
  counts: DashboardCounts;
  loading: boolean;
  formattedBalance: string;
}) {
  const cards = [
    {
      label: 'Account Balance',
      value: formattedBalance,
      icon: Wallet,
      href: '/profile',
    },
    {
      label: 'My Tickets',
      value: counts.tickets,
      icon: Ticket,
      href: '/tickets',
    },
    {
      label: 'Bookings',
      value: counts.bookings,
      icon: Calendar,
      href: '/bookings',
    },
    {
      label: 'Wishlist',
      value: counts.wishlist,
      icon: Heart,
      href: '/wishlist',
    },
    {
      label: 'Notifications',
      value: counts.notifications,
      icon: Bell,
      href: '/notifications',
    },
  ] as const;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-8">
      {cards.map((stat) => {
        const Icon = stat.icon;
        return (
          <Link
            key={stat.label}
            href={stat.href}
            className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 hover:shadow-card-hover hover:-translate-y-1 transition-all"
          >
            <div className="w-10 h-10 rounded-xl bg-brand-gradient flex items-center justify-center mb-3">
              <Icon className="w-5 h-5 text-white" />
            </div>
            <div className="text-2xl font-bold text-slate-900 dark:text-slate-100 mb-1">
              {loading && stat.label !== 'Account Balance' ? '—' : stat.value}
            </div>
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {stat.label}
            </div>
          </Link>
        );
      })}
    </div>
  );
}

function DashboardContent() {
  const { user } = useAuth();
  const [counts, setCounts] = useState<DashboardCounts>({
    tickets: 0,
    bookings: 0,
    wishlist: 0,
    notifications: 0,
    balanceKes: parsePromoBalance(user),
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setCounts((prev) => ({
      ...prev,
      balanceKes: parsePromoBalance(user) || prev.balanceKes,
    }));
  }, [user]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const token = getToken();
        const [list, meRes] = await Promise.all([
          bookingsApi.listMyBookings(),
          token
            ? api.get<Record<string, unknown>>('/auth/me', token).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (!active) return;

        const ticketTotal = list.reduce((sum, b) => {
          const rawTickets =
            Array.isArray(b.eTickets) && b.eTickets.length > 0
              ? b.eTickets
              : b.eTicket
                ? [b.eTicket]
                : [];
          const activePasses = rawTickets.filter((t) => t.status !== 'REVOKED');
          return sum + activePasses.length;
        }, 0);

        setCounts((prev) => ({
          ...prev,
          bookings: list.length,
          tickets: ticketTotal,
          balanceKes: meRes ? parsePromoBalance(meRes) : prev.balanceKes,
        }));
      } catch {
        // Keep zero/cached defaults on transient fetch error
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const formattedBalance = useMemo(
    () => `KES ${new Intl.NumberFormat('en-KE').format(counts.balanceKes)}`,
    [counts.balanceKes],
  );

  return (
    <div className="py-10 md:py-16">
      <div className="container-fluid">
        <div className="mb-8">
          <h1 className="heading-display heading-md text-brand-gradient mb-2">
            Welcome back{user?.fullName ? `, ${user.fullName.split(' ')[0]}` : ''}
          </h1>
          <p className="text-slate-600 dark:text-slate-400">
            Here&apos;s what&apos;s happening with your events.
          </p>
        </div>

        <DashboardStatsGrid
          counts={counts}
          loading={loading}
          formattedBalance={formattedBalance}
        />

        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8 text-center">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-brand-gradient flex items-center justify-center">
            <Calendar className="w-8 h-8 text-white" />
          </div>
          <h2 className="font-bold text-lg text-slate-900 dark:text-slate-100 mb-2">
            Discover your first event
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 max-w-md mx-auto">
            Browse events across Kenya and book your next experience.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link href="/events">
              <Button
                type="button"
                variant="primary"
                size="lg"
                className="gap-2 px-6 py-3 rounded-full bg-coddy-blue hover:bg-coddy-blue-hover text-white border-none text-sm font-semibold"
              >
                Browse Events
              </Button>
            </Link>
            <Link
              href="/bookings"
              className="px-6 py-3 rounded-full border border-slate-300 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:border-gold transition-colors"
            >
              Manage Bookings
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <ProtectedRoute>
      <DashboardContent />
    </ProtectedRoute>
  );
}