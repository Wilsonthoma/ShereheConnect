'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';

interface HelpTopic {
  id: string;
  titleKey: 'help.ticketsTitle' | 'help.paymentsTitle' | 'help.accountTitle' | 'help.faqTitle';
  descKey: 'help.ticketsDesc' | 'help.paymentsDesc' | 'help.accountDesc' | 'help.faqDesc';
  href: string;
}

const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'tickets',
    titleKey: 'help.ticketsTitle',
    descKey: 'help.ticketsDesc',
    href: '/tickets',
  },
  {
    id: 'payments',
    titleKey: 'help.paymentsTitle',
    descKey: 'help.paymentsDesc',
    href: '/bookings',
  },
  {
    id: 'account',
    titleKey: 'help.accountTitle',
    descKey: 'help.accountDesc',
    href: '/settings',
  },
  {
    id: 'faq',
    titleKey: 'help.faqTitle',
    descKey: 'help.faqDesc',
    href: '/faq',
  },
];

export default function HelpPage() {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();
  const filteredTopics = HELP_TOPICS.filter((topic) => {
    if (!normalizedQuery) return true;
    const title = t(topic.titleKey).toLowerCase();
    const desc = t(topic.descKey).toLowerCase();
    return title.includes(normalizedQuery) || desc.includes(normalizedQuery);
  });

  return (
    <div className="container-fluid py-12 md:py-16">
      <div className="max-w-3xl mb-8">
        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-3">
          {t('nav.helpCenter')}
        </h1>
        <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 mb-6">
          {t('help.subtitle')}
        </p>

        <label htmlFor="help-search" className="sr-only">
          {t('help.searchLabel')}
        </label>
        <input
          id="help-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('help.searchPlaceholder')}
          className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-gold"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl">
        {filteredTopics.map((topic) => (
          <Link
            key={topic.id}
            href={topic.href}
            className="block rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 hover:border-gold transition-colors"
          >
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
              {t(topic.titleKey)}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t(topic.descKey)}
            </p>
          </Link>
        ))}
      </div>
    </div>
  );
}