'use client';

import { useState } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Card, CardBody, CardGrid } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

interface HelpTopic {
  id: string;
  titleKey: 'help.ticketsTitle' | 'help.paymentsTitle' | 'help.accountTitle' | 'help.faqTitle';
  descKey: 'help.ticketsDesc' | 'help.paymentsDesc' | 'help.accountDesc' | 'help.faqDesc';
}

const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'tickets',
    titleKey: 'help.ticketsTitle',
    descKey: 'help.ticketsDesc',
  },
  {
    id: 'payments',
    titleKey: 'help.paymentsTitle',
    descKey: 'help.paymentsDesc',
  },
  {
    id: 'account',
    titleKey: 'help.accountTitle',
    descKey: 'help.accountDesc',
  },
  {
    id: 'faq',
    titleKey: 'help.faqTitle',
    descKey: 'help.faqDesc',
  },
];

export default function HelpPage() {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');

  const filteredTopics = HELP_TOPICS.filter((topic) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      t(topic.titleKey).toLowerCase().includes(q) ||
      t(topic.descKey).toLowerCase().includes(q)
    );
  });

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.helpCenter')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 mb-6">
            {t('help.subtitle')}
          </p>

          <Input
            id="help-search"
            type="search"
            label={t('help.searchLabel')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('help.searchPlaceholder')}
            fullWidth={false}
            className="max-w-xl"
          />
        </div>

        <CardGrid columns={2}>
          {filteredTopics.map((topic) => (
            <Card
              key={topic.id}
              hoverable
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                  {t(topic.titleKey)}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t(topic.descKey)}
                </p>
              </CardBody>
            </Card>
          ))}
        </CardGrid>
      </div>
    </section>
  );
}