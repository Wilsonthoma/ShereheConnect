'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';

export default function PrivacyPage() {
  const { t } = useLanguage();

  return (
    <InfoPageLayout
      badge={t('nav.help') || 'Help'}
      title={t('nav.privacy') || 'Privacy Policy'}
      subtitle={
        t('privacy.subtitle') ||
        'How Sherehe Connect collects, uses, and protects your account and booking information.'
      }
      lastUpdated="Last updated: December 2026"
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-8 space-y-5 lg:space-y-6">
        <section>
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            1. Information We Collect
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            We collect basic profile information, booking records, payment status references, and preferences such as selected language and theme.
          </p>
        </section>

        <section>
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            2. How We Use Your Information
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Your details are used to issue tickets, process bookings, support organizers and attendees, and maintain platform security.
          </p>
        </section>

        <section>
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            3. Your Choices &amp; Controls
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            You can review or update your account information from your profile and settings pages, or contact us with privacy requests.
          </p>
        </section>
      </div>
    </InfoPageLayout>
  );
}