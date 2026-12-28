'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';
import { useLanguage } from '@/lib/i18n/LanguageContext';

interface BenefitItem {
  number: string;
  titleKey: string;
  descKey: string;
  detailKey: string;
}

interface WorkflowStep {
  step: string;
  titleKey: string;
  descKey: string;
}

interface HostCapability {
  title: string;
  description: string;
}

const BENEFITS: BenefitItem[] = [
  {
    number: '01',
    titleKey: 'organizers.benefit1.title',
    descKey: 'organizers.benefit1.desc',
    detailKey: 'organizers.benefit1.detail',
  },
  {
    number: '02',
    titleKey: 'organizers.benefit2.title',
    descKey: 'organizers.benefit2.desc',
    detailKey: 'organizers.benefit2.detail',
  },
  {
    number: '03',
    titleKey: 'organizers.benefit3.title',
    descKey: 'organizers.benefit3.desc',
    detailKey: 'organizers.benefit3.detail',
  },
  {
    number: '04',
    titleKey: 'organizers.benefit4.title',
    descKey: 'organizers.benefit4.desc',
    detailKey: 'organizers.benefit4.detail',
  },
  {
    number: '05',
    titleKey: 'organizers.benefit5.title',
    descKey: 'organizers.benefit5.desc',
    detailKey: 'organizers.benefit5.detail',
  },
  {
    number: '06',
    titleKey: 'organizers.benefit6.title',
    descKey: 'organizers.benefit6.desc',
    detailKey: 'organizers.benefit6.detail',
  },
];

const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    step: '1',
    titleKey: 'organizers.step1.title',
    descKey: 'organizers.step1.desc',
  },
  {
    step: '2',
    titleKey: 'organizers.step2.title',
    descKey: 'organizers.step2.desc',
  },
  {
    step: '3',
    titleKey: 'organizers.step3.title',
    descKey: 'organizers.step3.desc',
  },
];

const CAPABILITIES: HostCapability[] = [
  {
    title: 'Clear Event Presentation',
    description:
      'Publish schedules, venue information, and ticket tiers in a clean layout that works across mobile and desktop.',
  },
  {
    title: 'Smooth Entry Operations',
    description:
      'Keep guest check-in organized so doors open on time and attendees move in without delays.',
  },
  {
    title: 'Audience Continuity',
    description:
      'Build momentum across editions and keep guests informed from announcement through event day.',
  },
];

export default function OrganizersPage() {
  const { t } = useLanguage();

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-16 md:py-24 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl leading-[1.12] tracking-tight mb-5">
            {t('organizers.hero.line1')}
            <br />
            <span className="text-brand-gradient">
              {t('organizers.hero.line2')}
            </span>
          </h1>

          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto mb-8 leading-relaxed">
            {t('organizers.hero.subtitle')}
          </p>

          <div className="flex flex-col sm:flex-row gap-3 md:gap-4 justify-center">
            <Link href="/register" tabIndex={-1}>
              <Button variant="primary" size="lg">
                {t('organizers.hero.ctaPrimary')}
              </Button>
            </Link>
            <Link href="/events" tabIndex={-1}>
              <Button variant="outline" size="lg">
                {t('organizers.hero.ctaSecondary')}
              </Button>
            </Link>
          </div>
        </div>
      </section>

      <section className="py-14 md:py-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="text-center mb-12">
            <h2 className="heading-display text-2xl sm:text-3xl lg:text-4xl text-brand-gradient mb-3">
              {t('organizers.benefits.heading')}
            </h2>
            <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
              {t('organizers.benefits.subtitle')}
            </p>
          </div>

          <CardGrid columns={3}>
            {BENEFITS.map((item) => (
              <Card
                key={item.number}
                hoverable
                padding="lg"
                className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <p className="text-xs font-mono font-bold tracking-wider text-gold mb-3">
                    {item.number}
                  </p>
                  <h3 className="font-bold text-lg text-slate-900 dark:text-white mb-2">
                    {t(item.titleKey as never)}
                  </h3>
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200 mb-2">
                    {t(item.descKey as never)}
                  </p>
                </CardBody>
                <CardFooter className="border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t(item.detailKey as never)}
                </CardFooter>
              </Card>
            ))}
          </CardGrid>
        </div>
      </section>

      <section className="py-14 md:py-20 border-t border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-10">
            <h2 className="heading-display text-2xl sm:text-3xl lg:text-4xl text-slate-900 dark:text-white mb-3">
              {t('organizers.workflow.heading')}
            </h2>
            <p className="text-sm md:text-base text-slate-600 dark:text-slate-300">
              {t('organizers.workflow.subtitle')}
            </p>
          </div>

          <CardGrid columns={3} className="mb-12">
            {WORKFLOW_STEPS.map((item) => (
              <Card
                key={item.step}
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <p className="text-xs font-bold uppercase tracking-wider text-gold mb-2">
                    {item.step}
                  </p>
                  <h3 className="font-bold text-lg text-slate-900 dark:text-white mb-2">
                    {t(item.titleKey as never)}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {t(item.descKey as never)}
                  </p>
                </CardBody>
              </Card>
            ))}
          </CardGrid>

          <CardGrid columns={3}>
            {CAPABILITIES.map((cap) => (
              <Card
                key={cap.title}
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <h3 className="font-bold text-base text-slate-900 dark:text-white mb-1.5">
                    {cap.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {cap.description}
                  </p>
                </CardBody>
              </Card>
            ))}
          </CardGrid>
        </div>
      </section>

      <section className="py-14 md:py-20 border-t border-slate-200 dark:border-slate-700">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <h2 className="heading-display text-2xl sm:text-3xl lg:text-4xl text-slate-900 dark:text-white mb-4">
            {t('organizers.cta.heading')}
          </h2>
          <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 mb-8 max-w-2xl mx-auto">
            {t('organizers.cta.subtitle')}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link href="/register" tabIndex={-1}>
              <Button variant="primary" size="lg">
                {t('organizers.cta.button')}
              </Button>
            </Link>
            <Link href="/contact" tabIndex={-1}>
              <Button variant="outline" size="lg">
                {t('nav.contactUs')}
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
