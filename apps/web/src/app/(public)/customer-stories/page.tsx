'use client';

import Link from 'next/link';
import { Button } from '@/components/ui';
import { useLanguage } from '@/lib/i18n/LanguageContext';

const STORIES = [
  {
    name: 'Nairobi Sound & Culture Collective',
    role: 'Music & Arts Organizer',
    quote:
      'Clear booking references and fast gate check-ins kept entry moving smoothly even during peak arrival hours.',
  },
  {
    name: 'Rift Valley Tech & Product Meetup',
    role: 'Conference Host',
    quote:
      'Attendees could discover sessions, reserve tickets quickly, and view pass details without friction.',
  },
  {
    name: 'Wanjiku M.',
    role: 'Event Attendee',
    quote:
      'Having my bookings and e-tickets in one place—and switching between English and Kiswahili—makes attending events easy.',
  },
];

export default function CustomerStoriesPage() {
  const { t } = useLanguage();

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#2B2B2B] transition-colors">
      <section className="relative overflow-hidden bg-gradient-to-b from-[#E0F2FE]/60 via-slate-50 to-slate-50 dark:from-[#1E293B]/75 dark:via-[#2B2B2B] dark:to-[#2B2B2B] py-12 md:py-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#29ABE2]/10 via-transparent to-[#1A8CC4]/10"
        />

        <div className="container-fluid max-w-4xl relative text-center space-y-4">
          <p className="text-xs font-bold uppercase tracking-widest text-[#1A8CC4] dark:text-[#29ABE2]">
          </p>
          <h1 className="text-4xl sm:text-5xl text-slate-900 dark:text-white leading-tight">
            {t('footer.customerStories')}
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto leading-relaxed">
            {t('blog.subtitle')}
          </p>
        </div>
      </section>

      <section className="py-10 md:py-14">
        <div className="container-fluid max-w-7xl space-y-8">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {STORIES.map((story) => (
              <article
                key={story.name}
                className="rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 shadow-sm flex flex-col justify-between gap-4 transition-colors"
              >
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  “{story.quote}”
                </p>
                <div className="pt-4 border-t border-slate-100 dark:border-slate-700">
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {story.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {story.role}
                  </p>
                </div>
              </article>
            ))}
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 md:p-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 transition-colors">
            <div className="space-y-1">
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                {t('about.ctaTitle')}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {t('about.ctaBody')}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <Link href="/organizers">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  className="bg-coddy-blue hover:bg-coddy-blue-hover text-white border-none rounded-full px-6"
                >
                  {t('nav.forOrganizers')}
                </Button>
              </Link>
              <Link href="/events">
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  className="rounded-full px-6"
                >
                  {t('footer.browseEvents')}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

