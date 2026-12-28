'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

interface CookieCategory {
  id: string;
  title: string;
  required: boolean;
  description: string;
  examples: string;
}

const COOKIE_CATEGORIES: CookieCategory[] = [
  {
    id: 'essential',
    title: 'Essential Session & Security',
    required: true,
    description:
      'Required for core navigation, session stability, and account security. These cannot be disabled.',
    examples: 'Authentication state, request routing, and security tokens.',
  },
  {
    id: 'preferences',
    title: 'Theme & Language Preferences',
    required: false,
    description:
      'Remembers display choices such as light or dark mode and selected language so pages match your preference on return visits.',
    examples: 'Color mode preference (light or dark) and locale selection.',
  },
  {
    id: 'analytics',
    title: 'Performance & Usage Insights',
    required: false,
    description:
      'Helps us understand page load speed, navigation flow, and which features are most helpful without storing sensitive personal profiles.',
    examples: 'Aggregate page views, error counts, and layout responsiveness.',
  },
];

export default function CookiesPage() {
  const { t } = useLanguage();
  const [preferencesEnabled, setPreferencesEnabled] = useState(true);
  const [analyticsEnabled, setAnalyticsEnabled] = useState(true);
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSavePreferences = () => {
    setSavedNotice(true);
  };

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.cookies')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
            {t('cookies.updated')}
          </p>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 max-w-3xl leading-relaxed">
            Cookies and similar browser storage help keep your session reliable, remember your
            light or dark theme choice, and improve how smoothly pages load.
          </p>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <CardGrid columns={2}>
            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t('cookies.section1Title')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('cookies.section1Body')}
                </p>
              </CardBody>
            </Card>

            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t('cookies.section2Title')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('cookies.section2Body')}
                </p>
              </CardBody>
            </Card>
          </CardGrid>

          <div className="space-y-4">
            <h2 className="heading-display text-2xl sm:text-3xl text-brand-gradient">
              Cookie Categories & Choices
            </h2>

            {COOKIE_CATEGORIES.map((category) => {
              const isPreferences = category.id === 'preferences';
              const isAnalytics = category.id === 'analytics';
              const enabled = category.required
                ? true
                : isPreferences
                  ? preferencesEnabled
                  : analyticsEnabled;

              return (
                <Card
                  key={category.id}
                  padding="lg"
                  className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                >
                  <CardBody className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold uppercase tracking-wider text-gold">
                        {category.required ? 'Always Active' : enabled ? 'Enabled' : 'Disabled'}
                      </p>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                        {category.title}
                      </h3>
                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {category.description}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Examples: {category.examples}
                      </p>
                    </div>

                    <div className="shrink-0">
                      {category.required ? (
                        <Button type="button" variant="ghost" size="sm" disabled>
                          Required
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant={enabled ? 'secondary' : 'outline'}
                          size="sm"
                          onClick={() => {
                            setSavedNotice(false);
                            if (isPreferences) {
                              setPreferencesEnabled((prev) => !prev);
                            } else if (isAnalytics) {
                              setAnalyticsEnabled((prev) => !prev);
                            }
                          }}
                        >
                          {enabled ? 'Disable' : 'Enable'}
                        </Button>
                      )}
                    </div>
                  </CardBody>
                </Card>
              );
            })}
          </div>

          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  Save Cookie Choices
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {savedNotice
                    ? 'Your cookie preferences have been updated for this session.'
                    : 'You can also clear or block cookies anytime inside your browser settings.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={handleSavePreferences}
                >
                  Save Preferences
                </Button>
                <Link href="/privacy" tabIndex={-1}>
                  <Button variant="outline" size="md">
                    {t('nav.privacy')}
                  </Button>
                </Link>
              </div>
            </CardBody>
            <CardFooter className="border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
              See our Privacy Policy and Terms for more details on how data is handled.
            </CardFooter>
          </Card>
        </div>
      </section>
    </div>
  );
}
