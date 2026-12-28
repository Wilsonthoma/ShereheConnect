'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

interface HelpTopic {
  id: string;
  category: string;
  titleKey: 'help.ticketsTitle' | 'help.paymentsTitle' | 'help.accountTitle' | 'help.faqTitle';
  descKey: 'help.ticketsDesc' | 'help.paymentsDesc' | 'help.accountDesc' | 'help.faqDesc';
  checklist: string[];
  href: string;
  ctaLabel: string;
}

const HELP_TOPICS: HelpTopic[] = [
  {
    id: 'tickets',
    category: 'Attendees',
    titleKey: 'help.ticketsTitle',
    descKey: 'help.ticketsDesc',
    checklist: [
      'Confirm event date, time zone, and venue entry rules before arrival.',
      'Keep your ticket or confirmation accessible on your device.',
      'Check event updates in case schedule or gate details change.',
    ],
    href: '/events',
    ctaLabel: 'Browse Events',
  },
  {
    id: 'payments',
    category: 'Orders & Billing',
    titleKey: 'help.paymentsTitle',
    descKey: 'help.paymentsDesc',
    checklist: [
      'Review order summaries and tier terms prior to checkout.',
      'Save payment receipts for reference and support inquiries.',
      'Contact support with your order reference if a status looks delayed.',
    ],
    href: '/contact',
    ctaLabel: 'Billing Support',
  },
  {
    id: 'account',
    category: 'Account & Theme',
    titleKey: 'help.accountTitle',
    descKey: 'help.accountDesc',
    checklist: [
      'Keep your profile details and sign-in credentials up to date.',
      'Switch between light and dark mode anytime for comfortable viewing.',
      'Sign out on shared devices after checking passes or account settings.',
    ],
    href: '/privacy',
    ctaLabel: 'Privacy Settings',
  },
  {
    id: 'faq',
    category: 'Quick Answers',
    titleKey: 'help.faqTitle',
    descKey: 'help.faqDesc',
    checklist: [
      'Browse common questions on event access, hosting, and support.',
      'Review policy pages for privacy, cookies, and service terms.',
      'Reach out directly if your question involves a specific event.',
    ],
    href: '/faq',
    ctaLabel: 'Open FAQ',
  },
];

export default function HelpPage() {
  const { t } = useLanguage();
  const [query, setQuery] = useState('');
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>('tickets');

  const filteredTopics = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return HELP_TOPICS;
    return HELP_TOPICS.filter((topic) => {
      const inChecklist = topic.checklist.some((line) => line.toLowerCase().includes(q));
      return (
        topic.category.toLowerCase().includes(q) ||
        t(topic.titleKey).toLowerCase().includes(q) ||
        t(topic.descKey).toLowerCase().includes(q) ||
        inChecklist
      );
    });
  }, [query, t]);

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
              {t('nav.helpCenter')}
            </h1>
            <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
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
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
          {filteredTopics.length === 0 ? (
            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                    No matching help topics found
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Try another keyword or clear your search filter.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setQuery('')}
                >
                  Clear Search
                </Button>
              </CardBody>
            </Card>
          ) : (
            <CardGrid columns={2}>
              {filteredTopics.map((topic) => {
                const isExpanded = selectedTopicId === topic.id;
                return (
                  <Card
                    key={topic.id}
                    hoverable
                    padding="lg"
                    className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  >
                    <CardBody className="space-y-2.5">
                      <p className="text-xs font-semibold uppercase tracking-wider text-gold">
                        {topic.category}
                      </p>
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        {t(topic.titleKey)}
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {t(topic.descKey)}
                      </p>

                      {isExpanded && (
                        <ul className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 list-disc pl-5">
                          {topic.checklist.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ul>
                      )}
                    </CardBody>

                    <CardFooter className="border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setSelectedTopicId(isExpanded ? null : topic.id)
                        }
                      >
                        {isExpanded ? 'Hide Steps' : 'View Steps'}
                      </Button>
                      <Link href={topic.href} tabIndex={-1}>
                        <Button variant="secondary" size="sm">
                          {topic.ctaLabel}
                        </Button>
                      </Link>
                    </CardFooter>
                  </Card>
                );
              })}
            </CardGrid>
          )}

          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                  Need Personal Assistance?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Send us your question with relevant event or account details so our team can assist faster.
                </p>
              </div>
              <Link href="/contact" tabIndex={-1} className="shrink-0">
                <Button variant="primary" size="lg">
                  {t('nav.contact')}
                </Button>
              </Link>
            </CardBody>
          </Card>
        </div>
      </section>
    </div>
  );
}
