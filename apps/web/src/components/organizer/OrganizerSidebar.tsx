'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useEffect } from 'react';
import {
  Calendar,
  LayoutDashboard,
  BarChart3,
  CreditCard,
  Wallet,
  UserCircle,
  Settings,
  Gem,
  X,
  LogOut,
  ShieldCheck,
  Clock,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '@/lib/useAuth';
import { getInitials } from '@/lib/auth';
import { organizerApi } from '@/lib/organizerApi';

interface OrganizerSidebarProps {
  mobileOpen?: boolean;
  onClose?: () => void;
}

// Core nav — Analytics sits at the end of this group.
const NAV_ITEMS = [
  { href: '/organizer/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/organizer/events', label: 'My Events', icon: Calendar },
  { href: '/organizer/payments', label: 'Payments', icon: CreditCard },
  { href: '/organizer/payouts', label: 'Payouts', icon: Wallet },
  { href: '/organizer/profile', label: 'Profile', icon: UserCircle },
  { href: '/organizer/analytics', label: 'Analytics', icon: BarChart3 },
];

const BOTTOM_ITEMS = [
  { href: '/organizer/subscription', label: 'Subscription', icon: Gem },
  { href: '/organizer/settings', label: 'Settings', icon: Settings },
];

export function OrganizerSidebar({
  mobileOpen = false,
  onClose,
}: OrganizerSidebarProps) {
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const initials = user ? getInitials(user.fullName) : 'U';

  const [kycStatus, setKycStatus] = useState<string | null>(null);
  const isSuspended = user?.status === 'SUSPENDED';

  useEffect(() => {
    organizerApi
      .getProfile()
      .then((p) => setKycStatus(p?.kycStatus ?? 'NOT_SUBMITTED'))
      .catch(() => setKycStatus('NOT_SUBMITTED'));
  }, []);

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(href + '/');

  const isVerified = kycStatus === 'VERIFIED';

  const content = (
    <aside className="flex flex-col h-full w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800">

      {/* Header — logo only. No "Organizer" label. */}
      <div className="flex items-center justify-between h-16 px-5 border-b border-slate-200 dark:border-slate-800 shrink-0">
        <Link
          href={isVerified ? '/organizer/dashboard' : '/organizer/onboarding'}
          className="flex items-center gap-2.5 group min-w-0"
        >
          <div className="w-9 h-9 rounded-xl bg-brand-gradient flex items-center justify-center shadow-md shrink-0">
            <Calendar className="w-4 h-4 text-white" strokeWidth={2.2} />
          </div>
          <span className="font-display text-base text-slate-800 dark:text-slate-100 truncate">
            ShereheConnect
          </span>
        </Link>
        {onClose && (
          <button
            onClick={onClose}
            className="lg:hidden w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:text-gold hover:bg-black/5 dark:hover:bg-white/5 shrink-0"
            aria-label="Close menu"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Main nav */}
      <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">

        {/* ── 1. Verification STATUS / ACTION — always first ── */}
        {isSuspended ? (
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-red-600 bg-red-50 dark:bg-red-950/30 mb-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">Account Suspended</span>
          </div>
        ) : kycStatus === 'VERIFIED' ? (
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950/30 mb-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="truncate">Verified</span>
          </div>
        ) : kycStatus === 'PENDING' ? (
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold text-amber-600 bg-amber-50 dark:bg-amber-950/30 mb-2">
            <Clock className="w-4 h-4 shrink-0" />
            <span className="truncate">Pending Review</span>
          </div>
        ) : (
          <Link
            href="/organizer/onboarding"
            onClick={onClose}
            className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-all mb-2 ${
              isActive('/organizer/onboarding')
                ? 'bg-brand-gradient text-white shadow-md'
                : 'text-orange-700 bg-orange-50 dark:text-orange-300 dark:bg-orange-950/30 hover:bg-orange-100 dark:hover:bg-orange-950/50'
            }`}
          >
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {kycStatus === 'NEEDS_REVISION'
                ? 'Update Verification'
                : kycStatus === 'REJECTED'
                ? 'Resubmit Verification'
                : 'Get Verified'}
            </span>
          </Link>
        )}

        {/* ── 2. Core navigation ── */}
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);
          const disabled = !isVerified;

          if (disabled) {
            return (
              <button
                key={item.href}
                type="button"
                disabled
                aria-disabled="true"
                title="Complete onboarding and verification to unlock"
                className="flex w-full items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-400 dark:text-slate-600 cursor-not-allowed opacity-60"
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                active
                  ? 'bg-brand-gradient text-white shadow-md'
                  : 'text-slate-600 dark:text-slate-400 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}

        <div className="h-px bg-slate-200 dark:bg-slate-800 my-3" />

        {/* ── 3. Account-level items ── */}
        {BOTTOM_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.href);

          if (!isVerified) {
            return (
              <button
                key={item.href}
                type="button"
                disabled
                aria-disabled="true"
                title="Complete onboarding and verification to unlock"
                className="flex w-full items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-400 dark:text-slate-600 cursor-not-allowed opacity-60"
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          }

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onClose}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                active
                  ? 'bg-brand-gradient text-white shadow-md'
                  : 'text-slate-600 dark:text-slate-400 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* User card — name only, no duplicate Organizer label */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
        <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
          <div className="w-10 h-10 rounded-full bg-brand-gradient flex items-center justify-center text-white font-bold text-sm shrink-0">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
              {user?.fullName || 'Organizer'}
            </div>
          </div>
          <button
            onClick={logout}
            aria-label="Logout"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-red hover:bg-red/5 transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop — fixed */}
      <div className="hidden lg:block fixed left-0 top-0 h-screen z-40">
        {content}
      </div>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div
            className="absolute inset-0 bg-black/60 backdrop-blur-sm"
            onClick={onClose}
          />
          <div className="absolute top-0 left-0 h-full">
            {content}
          </div>
        </div>
      )}
    </>
  );
}