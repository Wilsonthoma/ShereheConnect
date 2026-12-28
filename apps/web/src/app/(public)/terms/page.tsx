'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

interface TermsRule {
  code: string;
  title: string;
  summary: string;
}

const TERMS_RULES: TermsRule[] = [
  {
    code: '01',
    title: 'Accurate Event & Account Information',
    summary:
      'Users and organizers agree to provide accurate details and avoid misleading listings, unauthorized access, or disruptive activity.',
  },
  {
    code: '02',
    title: 'Event Terms & Venue Policies',
    summary:
      'Individual events may set specific entry rules, schedules, age requirements, or cancellation terms communicated by the organizer.',
  },
  {
    code: '03',
    title: 'Platform Availability & Updates',
    summary:
      'We may update features, layouts, or terms over time to improve reliability, security, and user experience.',
  },
];

export default function TermsPage() {
  const { t } = useLanguage();

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.terms')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
            {t('terms.updated')}
          </p>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 max-w-3xl leading-relaxed">
            These terms govern how you access and use our event discovery, pass, and organizer
            features. Please read them alongside our Privacy Policy and Cookie Policy.
          </p>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <CardGrid columns={2}>
            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t('terms.section1Title')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('terms.section1Body')}
                </p>
              </CardBody>
            </Card>

            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t('terms.section2Title')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('terms.section2Body')}
                </p>
              </CardBody>
            </Card>
          </CardGrid>

          <CardGrid columns={3}>
            {TERMS_RULES.map((rule) => (
              <Card
                key={rule.code}
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <p className="text-xs font-mono font-bold tracking-wider text-gold mb-2">
                    {rule.code}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">
                    {rule.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {rule.summary}
                  </p>
                </CardBody>
              </Card>
            ))}
          </CardGrid>

          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  Need Clarification on These Terms?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Check our Privacy Policy or reach out through our contact page.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <Link href="/privacy" tabIndex={-1}>
                  <Button variant="secondary" size="md">
                    {t('nav.privacy')}
                  </Button>
                </Link>
                <Link href="/contact" tabIndex={-1}>
                  <Button variant="primary" size="md">
                    {t('nav.contact')}
                  </Button>
                </Link>
              </div>
            </CardBody>
            <CardFooter className="border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
              Continued use of the platform indicates acceptance of applicable terms.
            </CardFooter>
          </Card>
        </div>
      </section>
    </div>
  );
}
