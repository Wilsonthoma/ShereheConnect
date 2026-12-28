'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';

interface CareerRole {
  id: string;
  titleKey: 'careers.role1.title' | 'careers.role2.title' | 'careers.role3.title';
  locationKey: 'careers.role1.location' | 'careers.role2.location' | 'careers.role3.location';
  typeKey: 'careers.role1.type' | 'careers.role2.type' | 'careers.role3.type';
}

const ROLES: CareerRole[] = [
  {
    id: 'fullstack',
    titleKey: 'careers.role1.title',
    locationKey: 'careers.role1.location',
    typeKey: 'careers.role1.type',
  },
  {
    id: 'designer',
    titleKey: 'careers.role2.title',
    locationKey: 'careers.role2.location',
    typeKey: 'careers.role2.type',
  },
  {
    id: 'partnerships',
    titleKey: 'careers.role3.title',
    locationKey: 'careers.role3.location',
    typeKey: 'careers.role3.type',
  },
];

export default function CareersPage() {
  const { t } = useLanguage();

  return (
    <div className="container-fluid py-12 md:py-16">
      <div className="max-w-3xl mb-10">
        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-3">
          {t('nav.careers')}
        </h1>
        <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
          {t('careers.subtitle')}
        </p>
      </div>

      <div className="max-w-4xl space-y-4">
        {ROLES.map((role) => (
          <div
            key={role.id}
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6"
          >
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                {t(role.titleKey)}
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t(role.locationKey)} · {t(role.typeKey)}
              </p>
            </div>
            <Link
              href="/contact"
              className="inline-flex items-center justify-center rounded-full bg-brand-gradient px-5 py-2.5 text-sm font-semibold text-white hover:-translate-y-0.5 hover:shadow-lg transition-all shrink-0"
            >
              {t('careers.apply')}
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}