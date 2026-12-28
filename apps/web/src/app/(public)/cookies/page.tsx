'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Card, CardBody } from '@/components/ui/Card';

export default function CookiesPage() {
  const { t } = useLanguage();

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-8">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.cookies')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {t('cookies.updated')}
          </p>
        </div>

        <Card
          padding="lg"
          className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
        >
          <CardBody className="space-y-6">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                {t('cookies.section1Title')}
              </h2>
              <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('cookies.section1Body')}
              </p>
            </div>

            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                {t('cookies.section2Title')}
              </h2>
              <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('cookies.section2Body')}
              </p>
            </div>
          </CardBody>
        </Card>
      </div>
    </section>
  );
}