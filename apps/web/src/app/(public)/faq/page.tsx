'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

interface FaqEntry {
  id: string;
  topic: string;
  qKey: 'faq.q1' | 'faq.q2' | 'faq.q3' | 'faq.q4';
  aKey: 'faq.a1' | 'faq.a2' | 'faq.a3' | 'faq.a4';
  extraNote: string;
}

const FAQS: FaqEntry[] = [
  {
    id: 'faq-1',
    topic: 'Getting Started',
    qKey: 'faq.q1',
    aKey: 'faq.a1',
    extraNote: 'You can browse public events first and sign in anytime when you need passes or saved items.',
  },
  {
    id: 'faq-2',
    topic: 'Tickets & Access',
    qKey: 'faq.q2',
    aKey: 'faq.a2',
    extraNote: 'Keep your confirmation details accessible on your phone before arriving at the venue.',
  },
  {
    id: 'faq-3',
    topic: 'Organizers',
    qKey: 'faq.q3',
    aKey: 'faq.a3',
    extraNote: 'Double-check event dates, venue addresses, and ticket tiers before publishing.',
  },
  {
    id: 'faq-4',
    topic: 'Support & Policies',
    qKey: 'faq.q4',
    aKey: 'faq.a4',
    extraNote: 'If an issue relates to a specific event, include the event name and date when contacting support.',
  },
];

export default function FaqPage() {
  const { t } = useLanguage();
  const [openId, setOpenId] = useState<string | null>('faq-1');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredFaqs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return FAQS;
    return FAQS.filter(
      (item) =>
        item.topic.toLowerCase().includes(q) ||
        t(item.qKey).toLowerCase().includes(q) ||
        t(item.aKey).toLowerCase().includes(q) ||
        item.extraNote.toLowerCase().includes(q)
    );
  }, [searchQuery, t]);

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.faq')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
            {t('faq.subtitle')}
          </p>

          <Input
            id="faq-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search common questions..."
          />
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4">
          {filteredFaqs.length === 0 ? (
            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                    No matching questions found
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Try another keyword or clear the search box.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSearchQuery('')}
                >
                  Clear Search
                </Button>
              </CardBody>
            </Card>
          ) : (
            filteredFaqs.map((item) => {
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
                    <span className="space-y-1">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-gold">
                        {item.topic}
                      </span>
                      <span className="block text-sm md:text-base">{t(item.qKey)}</span>
                    </span>
                    <span className="text-gold text-xl leading-none shrink-0">
                      {isOpen ? '−' : '+'}
                    </span>
                  </button>

                  {isOpen && (
                    <CardBody className="px-6 pb-5 pt-4 text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-200 dark:border-slate-700 space-y-2">
                      <p>{t(item.aKey)}</p>
                      <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                        {item.extraNote}
                      </p>
                    </CardBody>
                  )}
                </Card>
              );
            })
          )}

          <Card
            padding="lg"
            className="mt-8 bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  Still have questions?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Visit the Help Center or send us a direct note.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <Link href="/help" tabIndex={-1}>
                  <Button variant="secondary" size="md">
                    {t('nav.helpCenter')}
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
              Answers are kept aligned with current platform policies and workflows.
            </CardFooter>
          </Card>
        </div>
      </section>
    </div>
  );
}
