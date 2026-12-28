'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

interface PrivacyPillar {
  code: string;
  title: string;
  detail: string;
}

const PRIVACY_PILLARS: PrivacyPillar[] = [
  {
    code: '01',
    title: 'Purpose-Driven Collection',
    detail:
      'We collect only the information needed to deliver event discovery, pass access, account functionality, and requested support.',
  },
  {
    code: '02',
    title: 'Account & Preference Control',
    detail:
      'You control your display preferences (such as light or dark mode), cookie choices, and profile details.',
  },
  {
    code: '03',
    title: 'Security & Safeguards',
    detail:
      'We apply technical and organizational safeguards appropriate to protect user data against unauthorized access or alteration.',
  },
];

export default function PrivacyPage() {
  const { t } = useLanguage();

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.privacy')}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
            {t('privacy.updated')}
          </p>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 max-w-3xl leading-relaxed">
            Your privacy matters when browsing events, managing passes, or hosting gatherings. This
            page outlines what we collect, how we use it, and how you can reach us with questions.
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
                  {t('privacy.section1Title')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('privacy.section1Body')}
                </p>
              </CardBody>
            </Card>

            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t('privacy.section2Title')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('privacy.section2Body')}
                </p>
              </CardBody>
            </Card>
          </CardGrid>

          <CardGrid columns={3}>
            {PRIVACY_PILLARS.map((pillar) => (
              <Card
                key={pillar.code}
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <p className="text-xs font-mono font-bold tracking-wider text-gold mb-2">
                    {pillar.code}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-2">
                    {pillar.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {pillar.detail}
                  </p>
                </CardBody>
              </Card>
            ))}
          </CardGrid>

          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                  Questions About Your Privacy?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Review our cookie settings or contact our team directly.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <Link href="/cookies" tabIndex={-1}>
                  <Button variant="secondary" size="md">
                    {t('nav.cookies')}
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
              See our Terms of Service for platform usage rules and responsibilities.
            </CardFooter>
          </Card>
        </div>
      </section>
    </div>
  );
}
