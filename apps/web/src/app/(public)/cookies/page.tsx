'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function CookiesPage() {
  const { t } = useLanguage();

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#2B2B2B] transition-colors">
      <section className="relative overflow-hidden bg-gradient-to-b from-[#E0F2FE]/60 via-slate-50 to-slate-50 dark:from-[#1E293B]/75 dark:via-[#2B2B2B] dark:to-[#2B2B2B] py-12 md:py-16">
        <div className="container-fluid max-w-4xl relative text-center space-y-3">
          <p className="text-xs font-bold uppercase tracking-widest text-[#1A8CC4] dark:text-[#29ABE2]">
          </p>
          <h1 className="text-4xl sm:text-5xl text-slate-900 dark:text-white leading-tight">
            {t('footer.cookies')}
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            {t('privacy.subtitle')}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t('privacy.lastUpdated')}
          </p>
        </div>
      </section>

      <section className="py-10 md:py-14">
        <div className="container-fluid max-w-4xl rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 md:p-8 space-y-6 transition-colors">
          <section>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
              {t('privacy.s1.title')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('privacy.s1.body')}
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
              {t('privacy.s3.title')}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('privacy.s3.body')}
            </p>
          </section>
        </div>
      </section>
    </main>
  );
}

