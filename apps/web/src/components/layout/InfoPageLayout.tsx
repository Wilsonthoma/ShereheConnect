'use client';

import { useState, useEffect, type ReactNode } from 'react';
import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import {
  BREAKPOINTS,
  MEDIA_QUERIES,
  type BreakpointKey,
} from '@/lib/breakpoints';

interface InfoPageLayoutProps {
  badge?: string;
  title: string;
  subtitle: string;
  lastUpdated?: string;
  children: ReactNode;
}

export function useBreakpoint(): BreakpointKey {
  const [bp, setBp] = useState<BreakpointKey>('xs');

  useEffect(() => {
    const update = () => {
      const w = window.innerWidth;
      if (w >= BREAKPOINTS['5xl']) setBp('5xl');
      else if (w >= BREAKPOINTS['4xl']) setBp('4xl');
      else if (w >= BREAKPOINTS['3xl']) setBp('3xl');
      else if (w >= BREAKPOINTS['2xl']) setBp('2xl');
      else if (w >= BREAKPOINTS.xl) setBp('xl');
      else if (w >= BREAKPOINTS.lg) setBp('lg');
      else if (w >= BREAKPOINTS.md) setBp('md');
      else if (w >= BREAKPOINTS.sm) setBp('sm');
      else setBp('xs');
    };

    update();
    const queries = Object.values(MEDIA_QUERIES).map((q) =>
      window.matchMedia(q),
    );
    queries.forEach((mq) => mq.addEventListener('change', update));
    window.addEventListener('resize', update);

    return () => {
      queries.forEach((mq) => mq.removeEventListener('change', update));
      window.removeEventListener('resize', update);
    };
  }, []);

  return bp;
}

export function InfoPageLayout({
  badge,
  title,
  subtitle,
  lastUpdated,
  children,
}: InfoPageLayoutProps) {
  const breakpoint = useBreakpoint();
  const isCompactMobile = breakpoint === 'xs' || breakpoint === 'sm';

  return (
    <div
      data-breakpoint={breakpoint}
      className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#2B2B2B] text-slate-800 dark:text-slate-100 transition-colors"
    >
      <Navbar />

      <main className="flex-1 w-full pt-20 lg:pt-24 pb-12 lg:pb-20">
        <div className="container-fluid w-full max-w-[1280px] mx-auto px-3 sm:px-5 lg:px-8 xl:px-10">
          <section
            className={`rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-sm mb-6 lg:mb-8 ${
              isCompactMobile ? 'p-4' : 'p-6 lg:p-8 xl:p-10'
            }`}
          >
            {badge && (
              <span className="inline-block text-[11px] lg:text-xs font-bold uppercase tracking-wider text-gold bg-gold/10 px-3 py-1 rounded-full mb-3">
                {badge}
              </span>
            )}
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white mb-2 lg:mb-3">
              {title}
            </h1>
            <p className="text-sm sm:text-base lg:text-lg text-slate-600 dark:text-slate-300 max-w-3xl leading-relaxed">
              {subtitle}
            </p>
            {lastUpdated && (
              <p className="mt-3 lg:mt-4 text-xs font-medium text-slate-400 dark:text-slate-500">
                {lastUpdated}
              </p>
            )}
          </section>

          <div className="space-y-5 lg:space-y-7">{children}</div>
        </div>
      </main>

      <Footer />
    </div>
  );
}