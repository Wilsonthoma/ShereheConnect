'use client';

import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

interface StoryItem {
  id: string;
  nameKey: 'stories.story1.name' | 'stories.story2.name' | 'stories.story3.name';
  quoteKey: 'stories.story1.quote' | 'stories.story2.quote' | 'stories.story3.quote';
  roleKey: 'stories.story1.role' | 'stories.story2.role' | 'stories.story3.role';
}

const STORIES: StoryItem[] = [
  {
    id: 'story-1',
    nameKey: 'stories.story1.name',
    quoteKey: 'stories.story1.quote',
    roleKey: 'stories.story1.role',
  },
  {
    id: 'story-2',
    nameKey: 'stories.story2.name',
    quoteKey: 'stories.story2.quote',
    roleKey: 'stories.story2.role',
  },
  {
    id: 'story-3',
    nameKey: 'stories.story3.name',
    quoteKey: 'stories.story3.quote',
    roleKey: 'stories.story3.role',
  },
];

export default function CustomerStoriesPage() {
  const { t } = useLanguage();

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.customerStories')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
            {t('stories.subtitle')}
          </p>
        </div>

        <CardGrid columns={3}>
          {STORIES.map((story) => (
            <Card
              key={story.id}
              hoverable
              padding="lg"
              className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody>
                <p className="text-sm md:text-base text-slate-600 dark:text-slate-300 italic leading-relaxed">
                  &ldquo;{t(story.quoteKey)}&rdquo;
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
      </div>
    </section>
  );
}