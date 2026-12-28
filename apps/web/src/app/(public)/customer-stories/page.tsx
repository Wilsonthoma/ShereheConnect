'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

type StorySegment = 'all' | 'organizers' | 'attendees';

interface StoryItem {
  id: string;
  segment: Exclude<StorySegment, 'all'>;
  segmentLabel: string;
  highlight: string;
  nameKey: 'stories.story1.name' | 'stories.story2.name' | 'stories.story3.name';
  quoteKey: 'stories.story1.quote' | 'stories.story2.quote' | 'stories.story3.quote';
  roleKey: 'stories.story1.role' | 'stories.story2.role' | 'stories.story3.role';
  context: string;
}

const STORIES: StoryItem[] = [
  {
    id: 'story-1',
    segment: 'organizers',
    segmentLabel: 'Event Organizer',
    highlight: 'Faster Gate Check-In',
    nameKey: 'stories.story1.name',
    quoteKey: 'stories.story1.quote',
    roleKey: 'stories.story1.role',
    context: 'Streamlined pass management and clear guest communication from launch to doors open.',
  },
  {
    id: 'story-2',
    segment: 'attendees',
    segmentLabel: 'Attendee',
    highlight: 'Easy Discovery & Passes',
    nameKey: 'stories.story2.name',
    quoteKey: 'stories.story2.quote',
    roleKey: 'stories.story2.role',
    context: 'Quickly found local gatherings with accurate schedules, venue info, and instant access.',
  },
  {
    id: 'story-3',
    segment: 'organizers',
    segmentLabel: 'Community Host',
    highlight: 'Repeat Turnout Growth',
    nameKey: 'stories.story3.name',
    quoteKey: 'stories.story3.quote',
    roleKey: 'stories.story3.role',
    context: 'Turned one-off meetups into recurring community events with dependable coordination.',
  },
];

const SEGMENTS: { key: StorySegment; label: string }[] = [
  { key: 'all', label: 'All Stories' },
  { key: 'organizers', label: 'Organizers' },
  { key: 'attendees', label: 'Attendees' },
];

export default function CustomerStoriesPage() {
  const { t } = useLanguage();
  const [selectedSegment, setSelectedSegment] = useState<StorySegment>('all');

  const visibleStories = useMemo(() => {
    if (selectedSegment === 'all') return STORIES;
    return STORIES.filter((item) => item.segment === selectedSegment);
  }, [selectedSegment]);

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl mb-8">
            <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
              {t('nav.customerStories')}
            </h1>
            <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('stories.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {SEGMENTS.map((seg) => {
              const active = selectedSegment === seg.key;
              return (
                <Button
                  key={seg.key}
                  type="button"
                  variant={active ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => setSelectedSegment(seg.key)}
                >
                  {seg.label}
                </Button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <CardGrid columns={3} className="mb-12">
            {visibleStories.map((story) => (
              <Card
                key={story.id}
                hoverable
                padding="lg"
                className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              >
                <CardBody className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-gold">
                    <span>{story.segmentLabel}</span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {story.highlight}
                    </span>
                  </div>

                  <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 italic leading-relaxed">
                    &ldquo;{t(story.quoteKey)}&rdquo;
                  </p>

                  <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed pt-2 border-t border-slate-200 dark:border-slate-700">
                    {story.context}
                  </p>
                </CardBody>

                <CardFooter className="border-slate-200 dark:border-slate-700">
                  <p className="font-bold text-slate-900 dark:text-white">
                    {t(story.nameKey)}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t(story.roleKey)}
                  </p>
                </CardFooter>
              </Card>
            ))}
          </CardGrid>

          <Card
            padding="lg"
            className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                  Ready to Host or Attend Your Next Event?
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Explore upcoming gatherings or start setting up your organizer profile.
                </p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0">
                <Link href="/events" tabIndex={-1}>
                  <Button variant="primary" size="md">
                    {t('nav.events')}
                  </Button>
                </Link>
                <Link href="/organizers" tabIndex={-1}>
                  <Button variant="outline" size="md">
                    {t('footer.forOrganizers')}
                  </Button>
                </Link>
              </div>
            </CardBody>
          </Card>
        </div>
      </section>
    </div>
  );
}
