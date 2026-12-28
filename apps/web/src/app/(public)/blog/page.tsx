'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody, CardFooter, CardGrid } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

type BlogCategory = 'all' | 'hosting' | 'attendees' | 'product';

interface BlogArticle {
  id: string;
  category: Exclude<BlogCategory, 'all'>;
  categoryLabel: string;
  readTime: string;
  titleKey: 'blog.post1.title' | 'blog.post2.title' | 'blog.post3.title';
  excerptKey: 'blog.post1.excerpt' | 'blog.post2.excerpt' | 'blog.post3.excerpt';
  dateKey: 'blog.post1.date' | 'blog.post2.date' | 'blog.post3.date';
  summary: string;
}

const ARTICLES: BlogArticle[] = [
  {
    id: 'post-1',
    category: 'hosting',
    categoryLabel: 'Event Hosting',
    readTime: '5 min read',
    titleKey: 'blog.post1.title',
    excerptKey: 'blog.post1.excerpt',
    dateKey: 'blog.post1.date',
    summary:
      'Practical steps for structuring ticket tiers, setting clear arrival windows, and keeping gate check-in moving smoothly during peak hours.',
  },
  {
    id: 'post-2',
    category: 'attendees',
    categoryLabel: 'Attendee Guide',
    readTime: '4 min read',
    titleKey: 'blog.post2.title',
    excerptKey: 'blog.post2.excerpt',
    dateKey: 'blog.post2.date',
    summary:
      'How to spot great local events early, plan travel and venue logistics, and keep your passes ready before doors open.',
  },
  {
    id: 'post-3',
    category: 'product',
    categoryLabel: 'Platform Notes',
    readTime: '6 min read',
    titleKey: 'blog.post3.title',
    excerptKey: 'blog.post3.excerpt',
    dateKey: 'blog.post3.date',
    summary:
      'Behind-the-scenes improvements to readability, theme contrast, navigation speed, and responsive layouts across devices.',
  },
];

const CATEGORIES: { key: BlogCategory; label: string }[] = [
  { key: 'all', label: 'All Stories' },
  { key: 'hosting', label: 'Event Hosting' },
  { key: 'attendees', label: 'Attendee Guide' },
  { key: 'product', label: 'Platform Notes' },
];

export default function BlogPage() {
  const { t } = useLanguage();
  const [selectedCategory, setSelectedCategory] = useState<BlogCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>('post-1');

  const visibleArticles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return ARTICLES.filter((article) => {
      const matchesCategory =
        selectedCategory === 'all' || article.category === selectedCategory;
      if (!matchesCategory) return false;
      if (!q) return true;
      return (
        t(article.titleKey).toLowerCase().includes(q) ||
        t(article.excerptKey).toLowerCase().includes(q) ||
        article.categoryLabel.toLowerCase().includes(q) ||
        article.summary.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery, t]);

  return (
    <div className="bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300">
      <section className="py-14 md:py-20 border-b border-slate-200 dark:border-slate-700">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-3xl mb-8">
            <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
              {t('nav.blog')}
            </h1>
            <p className="text-base md:text-lg text-slate-600 dark:text-slate-300 leading-relaxed">
              {t('blog.subtitle')}
            </p>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => {
                const active = selectedCategory === cat.key;
                return (
                  <Button
                    key={cat.key}
                    type="button"
                    variant={active ? 'primary' : 'outline'}
                    size="sm"
                    onClick={() => setSelectedCategory(cat.key)}
                  >
                    {cat.label}
                  </Button>
                );
              })}
            </div>

            <div className="w-full lg:w-80">
              <Input
                id="blog-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search articles, topics, or guides..."
              />
            </div>
          </div>
        </div>
      </section>

      <section className="py-12 md:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          {visibleArticles.length === 0 ? (
            <Card
              padding="lg"
              className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
            >
              <CardBody className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
                    No matching articles found
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Try clearing your search or switching to another topic filter.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategory('all');
                  }}
                >
                  Reset Filters
                </Button>
              </CardBody>
            </Card>
          ) : (
            <CardGrid columns={3}>
              {visibleArticles.map((article) => {
                const isExpanded = expandedId === article.id;
                return (
                  <Card
                    key={article.id}
                    hoverable
                    padding="lg"
                    className="flex flex-col justify-between bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                  >
                    <CardBody>
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-gold mb-2">
                        <span>{article.categoryLabel}</span>
                        <span className="text-slate-500 dark:text-slate-400">
                          {t(article.dateKey)}
                        </span>
                      </div>

                      <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                        {t(article.titleKey)}
                      </h2>

                      <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed mb-3">
                        {t(article.excerptKey)}
                      </p>

                      {isExpanded && (
                        <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed pt-3 border-t border-slate-200 dark:border-slate-700">
                          {article.summary}
                        </p>
                      )}
                    </CardBody>

                    <CardFooter className="border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {article.readTime}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setExpandedId(isExpanded ? null : article.id)
                          }
                        >
                          {isExpanded ? 'Less' : 'Read Note'}
                        </Button>
                        <Link href="/help" tabIndex={-1}>
                          <Button variant="secondary" size="sm">
                            {t('nav.help')}
                          </Button>
                        </Link>
                      </div>
                    </CardFooter>
                  </Card>
                );
              })}
            </CardGrid>
          )}
        </div>
      </section>
    </div>
  );
}
