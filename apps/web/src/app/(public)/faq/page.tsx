'use client';

import { useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Card, CardBody } from '@/components/ui/Card';

interface FaqEntry {
  id: string;
  qKey: 'faq.q1' | 'faq.q2' | 'faq.q3' | 'faq.q4';
  aKey: 'faq.a1' | 'faq.a2' | 'faq.a3' | 'faq.a4';
}

const FAQS: FaqEntry[] = [
  { id: 'faq-1', qKey: 'faq.q1', aKey: 'faq.a1' },
  { id: 'faq-2', qKey: 'faq.q2', aKey: 'faq.a2' },
  { id: 'faq-3', qKey: 'faq.q3', aKey: 'faq.a3' },
  { id: 'faq-4', qKey: 'faq.q4', aKey: 'faq.a4' },
];

export default function FaqPage() {
  const { t } = useLanguage();
  const [openId, setOpenId] = useState<string | null>('faq-1');

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.faq')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
            {t('faq.subtitle')}
          </p>
        </div>

        <div className="space-y-4">
          {FAQS.map((item) => {
            const isOpen = openId === item.id;
            return (
              <Card
                key={item.id}
                padding="none"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <button
                  type="button"
                  onClick={() => setOpenId(isOpen ? null : item.id)}
                  className="w-full flex items-center justify-between gap-4 px-6 py-4 text-left font-bold text-slate-900 dark:text-white hover:text-gold transition-colors cursor-pointer"
                >
                  <span>{t(item.qKey)}</span>
                  <span className="text-gold text-xl leading-none shrink-0">
                    {isOpen ? '−' : '+'}
                  </span>
                </button>
                {isOpen && (
                  <CardBody className="px-6 pb-5 pt-4 text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-200 dark:border-slate-700">
                    {t(item.aKey)}
                  </CardBody>
                )}
              </Card>
            );
          })}
        </div>
      </div>
    </section>
  );
}