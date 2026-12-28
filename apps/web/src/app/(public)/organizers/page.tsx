'use client';

import Link from 'next/link';
import { Button } from '@/components/ui';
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

export default function OrganizersPage() {
  const { t } = useLanguage();

  return (
    <main className="min-h-screen bg-light dark:bg-slate-950 transition-colors">
      {/* ============================================
          HERO
      ============================================ */}
      <section className="relative py-20 md:py-28 bg-dark-deep overflow-hidden">
        <div className="relative container-fluid text-center">
          <p className="text-xs font-bold uppercase tracking-widest text-gold mb-4">
            {t('footer.forOrganizers')}
          </p>

          <h1 className="heading-display heading-lg text-white mb-6">
            {t('organizers.hero.line1')}
            <br />
            <span className="text-brand-gradient">
              {t('organizers.hero.line2')}
            </span>
          </h1>

          <p className="text-fluid-lg text-white/80 max-w-2xl mx-auto mb-10 leading-relaxed">
            {t('organizers.hero.subtitle')}
          </p>

          <div className="flex flex-col sm:flex-row gap-3 md:gap-4 justify-center">
            <Link href="/register">
              <Button variant="primary" size="lg" fullWidth>
                {t('organizers.hero.ctaPrimary')}
              </Button>
            </Link>
            <Link href="/events">
              <Button variant="outline-light" size="lg" fullWidth>
                {t('organizers.hero.ctaSecondary')}
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* ============================================
          BENEFITS GRID
      ============================================ */}
      <section className="py-16 md:py-24 bg-light dark:bg-slate-950 transition-colors">
        <div className="container-fluid">
          <div className="text-center mb-12 md:mb-16">
            <h2 className="heading-display heading-md text-brand-gradient mb-3 md:mb-4">
              {t('organizers.benefits.heading')}
            </h2>
            <p className="text-fluid-base text-gray dark:text-slate-400 max-w-2xl mx-auto transition-colors">
              {t('organizers.benefits.subtitle')}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {BENEFITS.map((item) => (
              <article
                key={item.number}
                className="bg-white dark:bg-slate-900 rounded-2xl p-8 border border-slate-200/60 dark:border-slate-800 shadow-card transition-colors flex flex-col justify-between"
              >
                <div>
                  <p className="text-xs font-mono font-bold tracking-wider text-gold mb-3">
                    {item.number}
                  </p>
                  <h3 className="font-bold text-xl text-slate-900 dark:text-white mb-2 transition-colors">
                    {t(item.titleKey as never)}
                  </h3>
                  <p className="text-fluid-sm font-medium text-slate-700 dark:text-slate-200 mb-3 transition-colors">
                    {t(item.descKey as never)}
                  </p>
                </div>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed pt-3 border-t border-slate-100 dark:border-slate-800 transition-colors">
                  {t(item.detailKey as never)}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* ============================================
          HOW HOSTING WORKS
      ============================================ */}
      <section className="py-16 md:py-20 bg-slate-50 dark:bg-slate-900/50 border-y border-slate-200/70 dark:border-slate-800 transition-colors">
        <div className="container-fluid">
          <div className="max-w-2xl mb-10 md:mb-12">
            <h2 className="heading-display heading-md text-slate-900 dark:text-white mb-3 transition-colors">
              {t('organizers.workflow.heading')}
            </h2>
            <p className="text-fluid-base text-slate-600 dark:text-slate-400 transition-colors">
              {t('organizers.workflow.subtitle')}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {WORKFLOW_STEPS.map((item) => (
              <div
                key={item.step}
                className="rounded-2xl bg-white dark:bg-slate-900 p-6 border border-slate-200/70 dark:border-slate-800 transition-colors"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-gold mb-2">
                  {item.step}
                </p>
                <h3 className="font-bold text-lg text-slate-900 dark:text-white mb-2 transition-colors">
                  {t(item.titleKey as never)}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed transition-colors">
                  {t(item.descKey as never)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ============================================
          FINAL CTA
      ============================================ */}
      <section className="py-16 md:py-24 bg-white dark:bg-slate-900 transition-colors">
        <div className="container-md text-center">
          <h2 className="heading-display heading-md text-slate-900 dark:text-white mb-4 transition-colors">
            {t('organizers.cta.heading')}
          </h2>
          <p className="text-fluid-base text-slate-500 dark:text-slate-400 mb-8 max-w-2xl mx-auto transition-colors">
            {t('organizers.cta.subtitle')}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Link href="/register">
              <Button variant="primary" size="lg">
                {t('organizers.cta.button')}
              </Button>
            </Link>
            <Link href="/contact">
              <Button variant="outline" size="lg">
                {t('nav.contactUs')}
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </main>
  );
}