'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';
import { Button } from '@/components/ui/Button';

const ROLES = [
  {
    title: 'Full-Stack Engineer (Next.js & TypeScript)',
    location: 'Nairobi / Hybrid',
    type: 'Full-time',
  },
  {
    title: 'Product Designer (Web & Mobile)',
    location: 'Nairobi / Remote',
    type: 'Full-time',
  },
  {
    title: 'Organizer Partnerships & Support Lead',
    location: 'Nairobi',
    type: 'Full-time',
  },
];

export default function CareersPage() {
  const { t } = useLanguage();

  return (
    <InfoPageLayout
      badge={t('nav.company') || 'Company'}
      title={t('nav.careers') || 'Careers at Sherehe Connect'}
      subtitle={
        t('careers.subtitle') ||
        'Help us build reliable event discovery, ticketing, and payment experiences.'
      }
    >
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200 dark:divide-slate-800">
        {ROLES.map((role) => (
          <div
            key={role.title}
            className="p-5 lg:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
          >
            <div>
              <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white">
                {role.title}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
                {role.location} · {role.type}
              </p>
            </div>
            <Link href="/contact" className="w-full sm:w-auto shrink-0">
              <Button variant="primary" size="md" fullWidth>
                {t('careers.apply') || 'Get in Touch'}
              </Button>
            </Link>
          </div>
        ))}
      </div>
    </InfoPageLayout>
  );
}