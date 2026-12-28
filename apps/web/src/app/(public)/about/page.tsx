'use client';

import Link from 'next/link';
import { Button } from '@/components/ui';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function AboutPage() {
  const { t } = useLanguage();

  const pillars = [
    {
      num: '01',
      title: t('about.missionTitle'),
      body: t('about.missionBody'),
    },
    {
      num: '02',
      title: t('about.organizersTitle'),
      body: t('about.organizersBody'),
    },
    {
      num: '03',
      title: t('about.attendeesTitle'),
      body: t('about.attendeesBody'),
    },
  ];

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#2B2B2B] transition-colors">
      <section className="relative overflow-hidden bg-gradient-to-b from-[#E0F2FE]/60 via-slate-50 to-slate-50 dark:from-[#1E293B]/75 dark:via-[#2B2B2B] dark:to-[#2B2B2B] py-12 md:py-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#29ABE2]/10 via-transparent to-[#1A8CC4]/10"
        />

        <div className="container-fluid max-w-4xl relative text-center space-y-4">
          <p className="text-xs font-bold uppercase tracking-widest text-[#1A8CC4] dark:text-[#29ABE2]">
          </p>
          <h1 className="text-4xl sm:text-5xl text-slate-900 dark:text-white leading-tight">
            {t('nav.aboutUs')}
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto leading-relaxed">
            {t('about.subtitle')}
          </p>
        </div>
      </section>

      <section className="py-10 md:py-14">
        <div className="container-fluid max-w-7xl space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {pillars.map((item) => (
              <article
                key={item.num}
                className="rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 shadow-sm flex flex-col justify-between gap-4 transition-colors"
              >
                <div className="space-y-2">
                  <span className="text-xs font-mono font-bold text-[#1A8CC4] dark:text-[#29ABE2]">
                    {item.num}
                  </span>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {item.title}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.body}
                  </p>
                </div>
              </article>
            ))}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 md:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 transition-colors">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                {t('about.ctaTitle')}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t('about.ctaBody')}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <Link href="/organizers">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  className="bg-coddy-blue hover:bg-coddy-blue-hover text-white border-none rounded-full px-6"
                >
                  {t('nav.forOrganizers')}
                </Button>
              </Link>
              <Link href="/contact">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  className="rounded-full px-6"
                >
                  {t('nav.contactUs')}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

