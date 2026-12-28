'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';
import { Button } from '@/components/ui/Button';

const POSTS = [
  {
    slug: 'smooth-event-check-ins',
    category: 'Organizers',
    title: 'Tips for Fast Gate Check-Ins and Ticket Verification',
    summary: 'How organizers reduce queues and keep attendees moving smoothly at peak hours.',
  },
  {
    slug: 'mobile-payment-reliability',
    category: 'Payments',
    title: 'Handling STK Push Prompts and Payment Status Clearly',
    summary: 'Best practices for clear payment prompts, retries, and booking confirmation states.',
  },
  {
    slug: 'growing-local-attendance',
    category: 'Community',
    title: 'Building Repeat Attendance for Local Meetups and Shows',
    summary: 'Practical ways to turn first-time guests into regular community members.',
  },
];

export default function BlogPage() {
  const { t } = useLanguage();

  return (
    <InfoPageLayout
      badge={t('nav.company') || 'Company'}
      title={t('nav.blog') || 'Blog'}
      subtitle={
        t('blog.subtitle') ||
        'Stories, product updates, and practical guides for event hosts and attendees.'
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6">
        {POSTS.map((post) => (
          <article
            key={post.slug}
            className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-6 flex flex-col justify-between"
          >
            <div>
              <span className="inline-block text-xs font-bold uppercase tracking-wider text-gold mb-2">
                {post.category}
              </span>
              <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white mb-2">
                {post.title}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {post.summary}
              </p>
            </div>
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800">
              <Link href="/help">
                <Button variant="ghost" size="sm">
                  {t('blog.readMore') || 'Read guide'} →
                </Button>
              </Link>
            </div>
          </article>
        ))}
      </div>
    </InfoPageLayout>
  );
}