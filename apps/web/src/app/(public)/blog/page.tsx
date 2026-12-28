'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';

interface BlogPost {
  id: string;
  categoryKey: 'blog.post1.category' | 'blog.post2.category' | 'blog.post3.category';
  titleKey: 'blog.post1.title' | 'blog.post2.title' | 'blog.post3.title';
  summaryKey: 'blog.post1.summary' | 'blog.post2.summary' | 'blog.post3.summary';
  href: string;
}

const BLOG_POSTS: BlogPost[] = [
  {
    id: 'gate-checkins',
    categoryKey: 'blog.post1.category',
    titleKey: 'blog.post1.title',
    summaryKey: 'blog.post1.summary',
    href: '/organizers',
  },
  {
    id: 'stk-payments',
    categoryKey: 'blog.post2.category',
    titleKey: 'blog.post2.title',
    summaryKey: 'blog.post2.summary',
    href: '/help',
  },
  {
    id: 'community-growth',
    categoryKey: 'blog.post3.category',
    titleKey: 'blog.post3.title',
    summaryKey: 'blog.post3.summary',
    href: '/customer-stories',
  },
];

export default function BlogPage() {
  const { t } = useLanguage();

  return (
    <div className="container-fluid py-12 md:py-16">
      <div className="max-w-3xl mb-10">
        <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-3">
          {t('nav.blog')}
        </h1>
        <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
          {t('blog.subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {BLOG_POSTS.map((post) => (
          <article
            key={post.id}
            className="flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm"
          >
            <div>
              <span className="inline-block text-xs font-bold uppercase tracking-wider text-gold mb-3">
                {t(post.categoryKey)}
              </span>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white mb-3">
                {t(post.titleKey)}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-6">
                {t(post.summaryKey)}
              </p>
            </div>
            <Link
              href={post.href}
              className="inline-flex items-center text-sm font-semibold text-gold hover:underline"
            >
              {t('blog.readMore')}
            </Link>
          </article>
        ))}
      </div>
    </div>
  );
}