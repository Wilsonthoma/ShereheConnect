'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';
import { Button } from '@/components/ui/Button';

export default function AboutPage() {
  const { t } = useLanguage();

  return (
    <InfoPageLayout
      badge={t('nav.company') || 'Company'}
      title={t('nav.aboutUs') || 'About Sherehe Connect'}
      subtitle={
        t('about.subtitle') ||
        'Connecting event organizers and attendees across Kenya with smooth ticketing, mobile payments, and live event tools.'
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-6">
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            {t('about.missionTitle') || 'Our Mission'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('about.missionBody') ||
              'Make discovering, booking, and hosting memorable events effortless for both creators and guests.'}
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-6">
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            {t('about.organizersTitle') || 'Built for Organizers'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('about.organizersBody') ||
              'Real-time ticket tracking, instant payment confirmations, and streamlined check-in workflows.'}
          </p>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-6">
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
            {t('about.attendeesTitle') || 'Built for Attendees'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('about.attendeesBody') ||
              'Fast checkout, clear booking status, and easy access to tickets and event updates.'}
          </p>
        </div>
      </div>

      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-lg lg:text-xl font-bold text-slate-900 dark:text-white">
            {t('about.ctaTitle') || 'Planning an upcoming event?'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
            {t('about.ctaBody') || 'Explore organizer tools or reach out to our team.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <Link href="/organizers" className="w-full sm:w-auto">
            <Button variant="primary" size="md" fullWidth>
              {t('nav.whySherehe') || 'Why Sherehe'}
            </Button>
          </Link>
          <Link href="/contact" className="w-full sm:w-auto">
            <Button variant="outline" size="md" fullWidth>
              {t('nav.contactUs') || 'Contact Us'}
            </Button>
          </Link>
        </div>
      </div>
    </InfoPageLayout>
  );
}