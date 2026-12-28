'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';

export default function TermsPage() {
  const { t } = useLanguage();

  return (
    <InfoPageLayout
      badge={t('nav.help') || 'Help'}
      title={t('nav.terms') || 'Terms of Service'}
      subtitle={
        t('terms.subtitle') ||
        'Rules and terms governing use of Sherehe Connect by attendees and event organizers.'
      }
      lastUpdated="Last updated: December 2026"
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-8 space-y-5 lg:space-y-6">
        <section>
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            1. Using the Platform
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            By accessing Sherehe Connect, you agree to provide accurate account details and use event listings, bookings, and tools lawfully.
          </p>
        </section>

        <section>
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            2. Bookings, Payments &amp; Event Changes
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Event schedules, ticket availability, and refund or reschedule rules are set by event organizers alongside applicable platform policies.
          </p>
        </section>

        <section>
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            3. Account Responsibility
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            You are responsible for keeping your sign-in credentials secure and notifying us if you suspect unauthorized account activity.
          </p>
        </section>
      </div>
    </InfoPageLayout>
  );
}