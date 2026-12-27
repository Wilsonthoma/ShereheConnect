'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Calendar, Ticket, Heart, Bell } from 'lucide-react';
import { useAuth } from '@/lib/useAuth';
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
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

interface DashboardCounts {
  tickets: number;
  bookings: number;
  wishlist: number;
  notifications: number;
}

function DashboardStatsGrid({
  counts,
  loading,
}: {
  counts: DashboardCounts;
  loading: boolean;
}) {
  const cards = [
    { label: 'My Tickets', value: counts.tickets, icon: Ticket, href: '/tickets' },
    { label: 'Bookings', value: counts.bookings, icon: Calendar, href: '/bookings' },
    { label: 'Wishlist', value: counts.wishlist, icon: Heart, href: '/wishlist' },
    { label: 'Notifications', value: counts.notifications, icon: Bell, href: '/notifications' },
  ] as const;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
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
              {loading ? '—' : stat.value}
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
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await bookingsApi.listMyBookings();
        if (!active) return;
        const ticketTotal = list.reduce((sum, b) => {
          if (Array.isArray(b.eTickets) && b.eTickets.length > 0) {
            return sum + b.eTickets.length;
          }
          return sum + (b.eTicket ? 1 : 0);
        }, 0);
        setCounts((prev) => ({
          ...prev,
          bookings: list.length,
          tickets: ticketTotal,
        }));
      } catch {
        // Keep zero defaults on transient fetch error
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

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

        <DashboardStatsGrid counts={counts} loading={loading} />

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