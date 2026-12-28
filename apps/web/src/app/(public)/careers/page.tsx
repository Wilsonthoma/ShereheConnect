'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';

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
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.careers')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
            {t('careers.subtitle')}
          </p>
        </div>

        <div className="max-w-4xl space-y-4">
          {ROLES.map((role) => (
            <Card
              key={role.id}
              hoverable
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                    {t(role.titleKey)}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {t(role.locationKey)} · {t(role.typeKey)}
                  </p>
                </div>
                <Link href="/contact" tabIndex={-1} className="shrink-0">
                  <Button variant="primary" size="md">
                    {t('careers.apply')}
                  </Button>
                </Link>
              </CardBody>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}