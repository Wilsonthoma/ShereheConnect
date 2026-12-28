'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

interface PillarItem {
  code: string;
  title: string;
  description: string;
  outcome: string;
}

interface MetricItem {
  value: string;
  label: string;
  note: string;
}

const PILLARS: PillarItem[] = [
  {
    code: '01',
    title: 'Frictionless Discovery',
    description:
      'Find concerts, festivals, community meetups, and cultural gatherings with transparent event details, schedules, and venue information in one place.',
    outcome: 'Attendees spend less time hunting scattered posts and more time showing up.',
  },
  {
    code: '02',
    title: 'Reliable Ticketing & Check-In',
    description:
      'Issue clear passes, manage capacity tiers, and verify attendees smoothly at the door without long queues or guesswork.',
    outcome: 'Hosts run calmer entrances and faster gate throughput.',
  },
  {
    code: '03',
    title: 'Organizer Empowerment',
    description:
      'Give creators and event teams practical tools to publish updates, track turnout, and build repeat audiences across seasons.',
    outcome: 'Independent hosts scale sustainably without bloated overhead.',
  },
  {
    code: '04',
    title: 'Community Trust',
    description:
      'Prioritize clear expectations, responsive support, and respectful conduct so every gathering feels welcoming and safe.',
    outcome: 'Long-term confidence for both first-time guests and returning organizers.',
  },
];

const METRICS: MetricItem[] = [
  {
    value: '100%',
    label: 'Mobile-First Experience',
    note: 'Built for quick browsing, pass access, and on-the-go updates.',
  },
  {
    value: '24/7',
    label: 'Self-Service Access',
    note: 'Browse listings, review details, and reach support anytime.',
  },
  {
    value: '2 Modes',
    label: 'Light & Dark Themes',
    note: 'Comfortable contrast for bright daytime screens and night venues.',
  },
];

export default function AboutPage() {
  const { t } = useLanguage();

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl">
            <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-4">
              {t('nav.about')}
            </h1>
            <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed mb-4">
              {t('about.subtitle')}
            </p>
            <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              Great events bring people together in real life. We built this platform to connect
              attendees with memorable experiences while giving organizers dependable tools from the
              first announcement to final check-in.
            </p>
          </div>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <CardGrid columns={2}>
            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {t('about.missionTitle')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('about.missionDesc')}
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Whether a gathering hosts fifty neighbors or several thousand guests, our focus is
                  clarity, speed, and dependable execution at every step.
                </p>
              </CardBody>
            </Card>

            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="space-y-3">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {t('about.visionTitle')}
                </h2>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('about.visionDesc')}
                </p>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  We aim to be the everyday home where local culture thrives, creators grow loyal
                  communities, and attendees never miss what matters to them.
                </p>
              </CardBody>
            </Card>
          </CardGrid>
        </div>
      </section>

      <section className="py-12 md:py-16 border-t border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl mb-10">
            <h2 className="heading-display text-2xl sm:text-3xl lg:text-4xl text-brand-gradient mb-3">
              What Guides How We Build
            </h2>
            <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              Every feature we ship is shaped by real event-day realities for guests, venues, and
              organizers.
            </p>
          </div>

          <CardGrid columns={2}>
            {PILLARS.map((pillar) => (
              <Card
                key={pillar.code}
                hoverable
                padding="lg"
                className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <p className="text-xs font-mono font-bold tracking-wider text-gold mb-2">
                    {pillar.code}
                  </p>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                    {pillar.title}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {pillar.description}
                  </p>
                </CardBody>
                <CardFooter className="border-slate-200 dark:border-slate-700 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {pillar.outcome}
                </CardFooter>
              </Card>
            ))}
          </CardGrid>
        </div>
      </section>

      <section className="py-12 md:py-16 border-t border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <CardGrid columns={3} className="mb-10">
            {METRICS.map((metric) => (
              <Card
                key={metric.label}
                padding="lg"
                className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody>
                  <p className="heading-display text-2xl sm:text-3xl text-brand-gradient mb-1">
                    {metric.value}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white mb-1.5">
                    {metric.label}
                  </h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {metric.note}
                  </p>
                </CardBody>
              </Card>
            ))}
          </CardGrid>

          <div className="flex flex-wrap items-center gap-4">
            <Link href="/events" tabIndex={-1}>
              <Button variant="primary" size="lg">
                {t('nav.events')}
              </Button>
            </Link>
            <Link href="/organizers" tabIndex={-1}>
              <Button variant="secondary" size="lg">
                {t('footer.forOrganizers')}
              </Button>
            </Link>
            <Link href="/contact" tabIndex={-1}>
              <Button variant="outline" size="lg">
                {t('nav.contact')}
              </Button>
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
