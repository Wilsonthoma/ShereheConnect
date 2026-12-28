'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardGrid } from '@/components/ui/Card';

export default function AboutPage() {
  const { t } = useLanguage();

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-4">
            {t('nav.about')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
            {t('about.subtitle')}
          </p>
        </div>

        <CardGrid columns={2} className="mb-10">
          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">
                {t('about.missionTitle')}
              </h2>
              <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('about.missionDesc')}
              </p>
            </CardBody>
          </Card>

          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-2">
                {t('about.visionTitle')}
              </h2>
              <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('about.visionDesc')}
              </p>
            </CardBody>
          </Card>
        </CardGrid>

        <div className="flex flex-wrap items-center gap-4">
          <Link href="/events" tabIndex={-1}>
            <Button variant="primary" size="lg">
              {t('nav.events')}
            </Button>
          </Link>
          <Link href="/contact" tabIndex={-1}>
            <Button variant="outline" size="lg">
              {t('nav.contact')}
            </Button>
          </Link>
        </div>
      </div>
    </section>
  );
}