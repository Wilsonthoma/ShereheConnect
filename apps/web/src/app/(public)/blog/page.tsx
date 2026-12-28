'use client';

import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';

interface BlogPost {
  id: string;
  titleKey: 'blog.post1.title' | 'blog.post2.title' | 'blog.post3.title';
  excerptKey: 'blog.post1.excerpt' | 'blog.post2.excerpt' | 'blog.post3.excerpt';
  dateKey: 'blog.post1.date' | 'blog.post2.date' | 'blog.post3.date';
}

const POSTS: BlogPost[] = [
  {
    id: 'post-1',
    titleKey: 'blog.post1.title',
    excerptKey: 'blog.post1.excerpt',
    dateKey: 'blog.post1.date',
  },
  {
    id: 'post-2',
    titleKey: 'blog.post2.title',
    excerptKey: 'blog.post2.excerpt',
    dateKey: 'blog.post2.date',
  },
  {
    id: 'post-3',
    titleKey: 'blog.post3.title',
    excerptKey: 'blog.post3.excerpt',
    dateKey: 'blog.post3.date',
  },
];

export default function BlogPage() {
  const { t } = useLanguage();

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.blog')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
            {t('blog.subtitle')}
          </p>
        </div>

        <CardGrid columns={3}>
          {POSTS.map((post) => (
            <Card
              key={post.id}
              hoverable
              padding="lg"
              className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody>
                <p className="text-xs font-semibold uppercase tracking-wider text-gold mb-2">
                  {t(post.dateKey)}
                </p>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                  {t(post.titleKey)}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t(post.excerptKey)}
                </p>
              </CardBody>
              <CardFooter className="border-slate-200 dark:border-slate-700">
                <Link href="/help" tabIndex={-1}>
                  <Button variant="secondary" size="sm">
                    {t('nav.help')}
                  </Button>
                </Link>
              </CardFooter>
            </Card>
          ))}
        </CardGrid>
      </div>
    </section>
  );
}