'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

type DepartmentFilter = 'all' | 'engineering' | 'design' | 'operations';

interface CareerRole {
  id: string;
  department: Exclude<DepartmentFilter, 'all'>;
  departmentLabel: string;
  titleKey: 'careers.role1.title' | 'careers.role2.title' | 'careers.role3.title';
  locationKey:
    | 'careers.role1.location'
    | 'careers.role2.location'
    | 'careers.role3.location';
  typeKey: 'careers.role1.type' | 'careers.role2.type' | 'careers.role3.type';
  summary: string;
}

interface CulturePerk {
  title: string;
  description: string;
}

const ROLES: CareerRole[] = [
  {
    id: 'fullstack',
    department: 'engineering',
    departmentLabel: 'Engineering',
    titleKey: 'careers.role1.title',
    locationKey: 'careers.role1.location',
    typeKey: 'careers.role1.type',
    summary:
      'Build fast, accessible interfaces and dependable workflows across event discovery, ticketing, and organizer tools.',
  },
  {
    id: 'designer',
    department: 'design',
    departmentLabel: 'Product & Design',
    titleKey: 'careers.role2.title',
    locationKey: 'careers.role2.location',
    typeKey: 'careers.role2.type',
    summary:
      'Craft cohesive UI components, clear user flows, and balanced light/dark visual systems that feel effortless on every screen.',
  },
  {
    id: 'partnerships',
    department: 'operations',
    departmentLabel: 'Organizer Success',
    titleKey: 'careers.role3.title',
    locationKey: 'careers.role3.location',
    typeKey: 'careers.role3.type',
    summary:
      'Work directly with event hosts, venues, and community leaders to onboard events smoothly and share actionable feedback.',
  },
];

const PERKS: CulturePerk[] = [
  {
    title: 'Ownership & Craft',
    description:
      'Take end-to-end responsibility for features and improvements with direct impact on real users.',
  },
  {
    title: 'Clear Communication',
    description:
      'Short feedback loops, practical documentation, and focused execution over unnecessary meetings.',
  },
  {
    title: 'Flexible & Sustainable Pace',
    description:
      'Supportive working rhythms designed for deep focus and long-term consistency.',
  },
];

const DEPARTMENTS: { key: DepartmentFilter; label: string }[] = [
  { key: 'all', label: 'All Teams' },
  { key: 'engineering', label: 'Engineering' },
  { key: 'design', label: 'Design' },
  { key: 'operations', label: 'Operations' },
];

export default function CareersPage() {
  const { t } = useLanguage();
  const [selectedDept, setSelectedDept] = useState<DepartmentFilter>('all');

  const filteredRoles = useMemo(() => {
    if (selectedDept === 'all') return ROLES;
    return ROLES.filter((role) => role.department === selectedDept);
  }, [selectedDept]);

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl mb-8">
            <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
              {t('nav.careers')}
            </h1>
            <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('careers.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {DEPARTMENTS.map((dept) => {
              const active = selectedDept === dept.key;
              return (
                <Button
                  key={dept.key}
                  type="button"
                  variant={active ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setSelectedDept(dept.key)}
                >
                  {dept.label}
                </Button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="heading-display text-2xl sm:text-3xl text-brand-gradient mb-6">
            Open Opportunities
          </h2>

          <div className="max-w-4xl space-y-4">
            {filteredRoles.map((role) => (
              <Card
                key={role.id}
                hoverable
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-gold">
                      {role.departmentLabel}
                    </p>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                      {t(role.titleKey)}
                    </h3>
                    <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                      {t(role.locationKey)} · {t(role.typeKey)}
                    </p>
                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed pt-1">
                      {role.summary}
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

      <section className="py-12 md:py-16 border-t border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <h2 className="heading-display text-2xl sm:text-3xl text-slate-900 dark:text-white mb-6">
            How We Work Together
          </h2>

          <CardGrid columns={3}>
            {PERKS.map((perk) => (
              <Card
                key={perk.title}
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">
                    {perk.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {perk.description}
                  </p>
                </CardBody>
              </Card>
            ))}
          </CardGrid>

          <Card
            padding="lg"
            className="mt-8 bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  Do not see a matching role yet?
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Reach out and share what you build best—we always welcome thoughtful collaborators.
                </p>
              </div>
              <Link href="/contact" tabIndex={-1} className="shrink-0">
                <Button variant="outline" size="md">
                  {t('nav.contact')}
                </Button>
              </Link>
            </CardBody>
            <CardFooter className="border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
              All roles support light and dark workspace tools and clear expectations from day one.
            </CardFooter>
          </Card>
        </div>
      </section>
    </div>
  );
}
