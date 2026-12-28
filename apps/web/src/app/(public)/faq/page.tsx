'use client';

import { useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';

interface FaqItem {
  id: string;
  qKey: 'faq.q1' | 'faq.q2' | 'faq.q3' | 'faq.q4';
  aKey: 'faq.a1' | 'faq.a2' | 'faq.a3' | 'faq.a4';
}

const FAQ_ITEMS: FaqItem[] = [
  { id: 'q1', qKey: 'faq.q1', aKey: 'faq.a1' },
  { id: 'q2', qKey: 'faq.q2', aKey: 'faq.a2' },
  { id: 'q3', qKey: 'faq.q3', aKey: 'faq.a3' },
  { id: 'q4', qKey: 'faq.q4', aKey: 'faq.a4' },
];

export default function FaqPage() {
  const { t } = useLanguage();
  const [openId, setOpenId] = useState<string | null>('q1');

  return (
    <div className="container-fluid py-12 md:py-16">
      <div className="max-w-3xl mb-10">
        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-3">
          {t('nav.faqs')}
        </h1>
        <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
          {t('faq.subtitle')}
        </p>
      </div>

      <div className="max-w-3xl space-y-4">
        {FAQ_ITEMS.map((item) => {
          const isOpen = openId === item.id;
          return (
            <div
              key={item.id}
              className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : item.id)}
                aria-expanded={isOpen}
                className="w-full flex items-center justify-between gap-4 px-6 py-4 text-left font-bold text-slate-900 dark:text-white hover:text-gold transition-colors"
              >
                <span>{t(item.qKey)}</span>
                <span className="text-gold shrink-0">{isOpen ? '−' : '+'}</span>
              </button>
              {isOpen && (
                <div className="px-6 pb-5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-3">
                  {t(item.aKey)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}