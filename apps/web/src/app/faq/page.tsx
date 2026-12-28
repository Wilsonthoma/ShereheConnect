'use client';

import { useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';

const FAQS = [
  {
    q: 'Where can I view my tickets after booking?',
    a: 'Sign in and open My Tickets or My Bookings from the account menu or mobile navigation.',
  },
  {
    q: 'What if my payment prompt times out or stays pending?',
    a: 'Wait a moment for status polling to refresh, or return to the booking payment page to retry.',
  },
  {
    q: 'How do I switch between English and Kiswahili?',
    a: 'Use the language selector in the top navbar or inside the mobile menu accordion.',
  },
  {
    q: 'How can I host events as an organizer?',
    a: 'Visit the Why Sherehe / Organizers section or register an organizer account to manage events and plans.',
  },
];

export default function FaqPage() {
  const { t } = useLanguage();
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <InfoPageLayout
      badge={t('nav.help') || 'Help'}
      title={t('nav.faqs') || 'Frequently Asked Questions'}
      subtitle={
        t('faq.subtitle') ||
        'Quick answers to common questions about events, bookings, and accounts.'
      }
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
        {FAQS.map((item, idx) => {
          const isOpen = openIndex === idx;
          return (
            <div key={item.q} className="p-4 lg:p-6">
              <button
                type="button"
                onClick={() => setOpenIndex(isOpen ? null : idx)}
                aria-expanded={isOpen}
                className="w-full flex items-center justify-between gap-4 text-left text-sm lg:text-base font-bold text-slate-900 dark:text-white cursor-pointer"
              >
                <span>{item.q}</span>
                <span className="text-gold text-base shrink-0">{isOpen ? '−' : '+'}</span>
              </button>
              {isOpen && (
                <p className="mt-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {item.a}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </InfoPageLayout>
  );
}