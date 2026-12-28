'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';
import { Input } from '@/components/ui/Input';

export default function HelpPage() {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');

  const topics = [
    {
      title: t('help.ticketsTitle') || 'Bookings & Tickets',
      desc: t('help.ticketsDesc') || 'View active bookings, access tickets, and check past events.',
      href: '/tickets',
    },
    {
      title: t('help.paymentsTitle') || 'Payments & Subscriptions',
      desc: t('help.paymentsDesc') || 'Check payment status, retries, and organizer plan billing.',
      href: '/bookings',
    },
    {
      title: t('help.accountTitle') || 'Account & Profile',
      desc: t('help.accountDesc') || 'Update profile details, language preferences, and sign-in.',
      href: '/profile',
    },
    {
      title: t('help.faqTitle') || 'Frequently Asked Questions',
      desc: t('help.faqDesc') || 'Quick answers to common attendee and organizer questions.',
      href: '/faq',
    },
  ];

  const normalized = query.trim().toLowerCase();
  const filtered = normalized
    ? topics.filter(
        (item) =>
          item.title.toLowerCase().includes(normalized) ||
          item.desc.toLowerCase().includes(normalized),
      )
    : topics;

  return (
    <InfoPageLayout
      badge={t('nav.help') || 'Help'}
      title={t('nav.helpCenter') || 'Help Center'}
      subtitle={
        t('help.subtitle') ||
        'Find answers on bookings, tickets, payments, and account settings.'
      }
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 lg:p-6">
        <Input
          label={t('help.searchLabel') || 'Filter help topics'}
          placeholder={t('help.searchPlaceholder') || 'Search tickets, payments, profile...'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-6">
        {filtered.map((topic) => (
          <Link
            key={topic.title}
            href={topic.href}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-6 hover:border-[#29ABE2] transition-colors block"
          >
            <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
              {topic.title}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              {topic.desc}
            </p>
          </Link>
        ))}
      </div>
    </InfoPageLayout>
  );
}