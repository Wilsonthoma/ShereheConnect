'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export interface Event {
  id: string;
  title: string;
  category: string;
  venue: string;
  county: string;
  date: string;
  price: number;
  originalPrice?: number;
  isFeatured?: boolean;
  featured?: boolean;
  is_featured?: boolean;
  imageUrl?: string;
}

interface FeaturedEventsProps {
  events?: Event[];
  apiEndpoint?: string;
}

const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001'
).replace(/\/$/, '');

const DEFAULT_FEATURED_ENDPOINT = `${API_BASE}/events?featured=true&limit=20`;

function resolveEndpoint(endpoint: string): string {
  if (/^https?:\/\//i.test(endpoint)) {
    return endpoint;
  }
  const normalizedPath = endpoint.startsWith('/api/')
    ? endpoint.slice(4)
    : endpoint.startsWith('/')
      ? endpoint
      : `/${endpoint}`;
  return `${API_BASE}${normalizedPath}`;
}

function isEventFeatured(item: Record<string, unknown>): boolean {
  const raw = item.isFeatured ?? item.featured ?? item.is_featured;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase();
    return normalized === 'true' || normalized === '1';
  }
  return false;
}

function hasAnyFeaturedFlag(items: Record<string, unknown>[]): boolean {
  return items.some(
    (item) =>
      'isFeatured' in item || 'featured' in item || 'is_featured' in item,
  );
}

function extractEventsList(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object',
    );
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const nestedData =
      obj.data && typeof obj.data === 'object'
        ? (obj.data as Record<string, unknown>)
        : undefined;

    const candidates = [
      obj.events,
      obj.data,
      obj.items,
      obj.results,
      nestedData?.events,
      nestedData?.items,
    ];

    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate.filter(
          (x): x is Record<string, unknown> =>
            Boolean(x) && typeof x === 'object',
        );
      }
    }
  }
  return [];
}

function normalizeEvent(raw: Record<string, unknown>, index: number): Event {
  const rawPrice = Number(raw.price ?? raw.priceKes ?? raw.price_kes ?? 0);
  const rawOriginal =
    raw.originalPrice !== undefined
      ? Number(raw.originalPrice)
      : raw.original_price !== undefined
        ? Number(raw.original_price)
        : undefined;

  return {
    id: String(raw.id ?? raw._id ?? raw.slug ?? `event-${index}`),
    title: String(raw.title ?? ''),
    category: String(raw.category ?? ''),
    venue: String(raw.venue ?? raw.venueName ?? raw.venue_name ?? ''),
    county: String(raw.county ?? ''),
    date: String(raw.date ?? raw.startsAt ?? raw.starts_at ?? ''),
    price: Number.isFinite(rawPrice) ? rawPrice : 0,
    originalPrice:
      rawOriginal !== undefined && Number.isFinite(rawOriginal)
        ? rawOriginal
        : undefined,
    isFeatured: isEventFeatured(raw),
    imageUrl:
      typeof raw.imageUrl === 'string'
        ? raw.imageUrl
        : typeof raw.image_url === 'string'
          ? raw.image_url
          : typeof raw.coverImageUrl === 'string'
            ? raw.coverImageUrl
            : undefined,
  };
}

export function FeaturedEvents({
  events,
  apiEndpoint = DEFAULT_FEATURED_ENDPOINT,
}: FeaturedEventsProps) {
  const { t } = useLanguage();
  const sectionRef = useRef<HTMLElement>(null);

  const hasExplicitEvents = Array.isArray(events) && events.length > 0;
  const [fetchedEvents, setFetchedEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState<boolean>(!hasExplicitEvents);
  const [progress, setProgress] = useState(0);

  const displayedEvents = hasExplicitEvents ? events : fetchedEvents;
  const total = displayedEvents.length;
  const targetUrl = useMemo(() => resolveEndpoint(apiEndpoint), [apiEndpoint]);

  useEffect(() => {
    if (hasExplicitEvents) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    const loadFeaturedEvents = async () => {
      setLoading(true);
      try {
        const res = await fetch(targetUrl, {
          signal: controller.signal,
          cache: 'no-store',
        });

        if (!res.ok) {
          setFetchedEvents([]);
          return;
        }

        const payload = await res.json();
        if (controller.signal.aborted) return;

        const rawList = extractEventsList(payload);
        const filteredRaw = hasAnyFeaturedFlag(rawList)
          ? rawList.filter(isEventFeatured)
          : rawList;

        setFetchedEvents(filteredRaw.map(normalizeEvent));
      } catch (err) {
        if (!controller.signal.aborted) {
          // Network/CORS/API-down failures are expected during local restarts;
          // avoid noisy unhandled errors and inspect DevTools Network tab.
          setFetchedEvents([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void loadFeaturedEvents();
    return () => controller.abort();
  }, [targetUrl, hasExplicitEvents]);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;

    let rafId = 0;
    let target = 0;
    let current = 0;
    let animating = false;

    const computeTarget = () => {
      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight;
      const start = vh;
      const end = vh * 0.2;
      const scrolled = start - rect.top;
      return Math.max(0, Math.min(1, scrolled / (start - end)));
    };

    const tick = () => {
      const diff = target - current;
      if (Math.abs(diff) < 0.0003) {
        current = target;
        animating = false;
      } else {
        current += diff * 0.06;
        animating = true;
      }
      setProgress(current);
      if (animating) rafId = requestAnimationFrame(tick);
    };

    const onScroll = () => {
      target = computeTarget();
      if (!animating) {
        animating = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    target = computeTarget();
    current = target;
    setProgress(current);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [total]);

  if (!loading && total === 0) return null;

  const easeOutCubic = (v: number) => 1 - Math.pow(1 - v, 3);
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

  const headerEased = easeOutCubic(clamp01(progress / 0.3));
  const headerReveal = {
    opacity: loading ? 1 : headerEased,
    transform: loading ? 'translateY(0)' : `translateY(${24 * (1 - headerEased)}px)`,
  };

  const ctaEased = easeOutCubic(clamp01((progress - 0.75) / 0.2));
  const ctaReveal = {
    opacity: loading ? 1 : ctaEased,
    transform: loading
      ? 'translateY(0) scale(1)'
      : `translateY(${16 * (1 - ctaEased)}px) scale(${0.96 + 0.04 * ctaEased})`,
  };

  const getCardState = (index: number) => {
    const stagger = Math.min(0.1, 0.5 / Math.max(1, total - 1));
    const enterStart = 0.15 + index * stagger;
    const eased = easeOutCubic(clamp01((progress - enterStart) / 0.32));

    return {
      transform: `perspective(1200px) translate3d(0, ${60 * (1 - eased)}px, ${-140 * (1 - eased)}px) rotateX(${12 * (1 - eased)}deg) scale(${0.9 + 0.1 * eased})`,
      opacity: eased,
    };
  };

  return (
    <section
      ref={sectionRef}
      className="relative py-14 sm:py-16 md:py-24 lg:py-28 bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white overflow-hidden transition-colors duration-300 border-t border-slate-200/70 dark:border-slate-700"
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-50 dark:opacity-30 transition-opacity duration-500"
        style={{
          background:
            'radial-gradient(circle at 15% 30%, rgba(245,158,11,0.10), transparent 40%), radial-gradient(circle at 85% 70%, rgba(56,189,248,0.10), transparent 40%)',
        }}
      />

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center mb-10 md:mb-14" style={headerReveal}>
          <h2 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient mb-3 md:mb-4 leading-[1.12] tracking-tight">
            {t('featured.heading')}
          </h2>
          <p className="text-sm sm:text-base md:text-lg text-slate-600 dark:text-slate-400 max-w-2xl mx-auto transition-colors">
            {t('featured.subtitle')}
          </p>
        </div>

        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 md:gap-6 mb-10 md:mb-12"
          style={{ perspective: '1400px' }}
        >
          {loading
            ? Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={`skeleton-${idx}`}
                  className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-[#3A3A3A] animate-pulse"
                >
                  <div className="aspect-[4/5] w-full bg-slate-200 dark:bg-slate-800" />
                </div>
              ))
            : displayedEvents.map((event, i) => {
                const state = getCardState(i);

                return (
                  <div
                    key={event.id}
                    style={{
                      transformStyle: 'preserve-3d',
                      transform: state.transform,
                      opacity: state.opacity,
                      transition:
                        'transform 0.6s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s ease',
                    }}
                  >
                    <Link
                      href={`/events/${event.id}`}
                      className="
                        group relative block
                        rounded-xl overflow-hidden
                        border-2 border-amber-500/70 dark:border-amber-400/70
                        bg-white dark:bg-[#3A3A3A]
                        transition-all duration-500
                        hover:-translate-y-1
                        hover:shadow-[0_20px_40px_-15px_rgba(245,158,11,0.35)]
                        hover:border-amber-500 dark:hover:border-amber-400
                      "
                    >
                      <div className="relative aspect-[4/5] overflow-hidden bg-slate-200 dark:bg-[#2B2B2B]">
                        {event.imageUrl ? (
                          <img
                            src={event.imageUrl}
                            alt={event.title}
                            className="
                              absolute inset-0 w-full h-full object-cover
                              transition-transform duration-700 ease-out
                              group-hover:scale-105
                            "
                            loading="lazy"
                            draggable={false}
                          />
                        ) : (
                          <div className="absolute inset-0 bg-slate-200 dark:bg-slate-800" />
                        )}

                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />

                        {event.category && (
                          <div className="absolute top-3 right-3 px-2.5 py-1 rounded-sm bg-brand-gradient text-white text-[0.6rem] font-bold uppercase tracking-wider shadow-md">
                            {event.category}
                          </div>
                        )}

                        <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-5 text-white">
                          <h3 className="text-base sm:text-lg font-bold leading-tight mb-2 line-clamp-2 drop-shadow-md">
                            {event.title}
                          </h3>

                          <div className="flex flex-wrap items-center gap-3 text-[0.7rem] text-white/85 mb-3">
                            {event.venue && <span>{event.venue}</span>}
                            {event.county && <span>{event.county}</span>}
                            {event.date && <span>{event.date}</span>}
                          </div>

                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-baseline gap-2">
                              <span className="text-sm sm:text-base font-bold text-gold drop-shadow-md">
                                KES {event.price.toLocaleString()}
                              </span>
                              {event.originalPrice !== undefined && (
                                <span className="text-xs text-white/60 line-through">
                                  KES {event.originalPrice.toLocaleString()}
                                </span>
                              )}
                            </div>

                            <span
                              className="
                                inline-flex items-center gap-1.5
                                px-3 sm:px-4 py-2 rounded-sm
                                bg-brand-gradient text-white
                                text-[0.7rem] sm:text-xs font-semibold
                                transition-all shrink-0
                                group-hover:-translate-y-0.5
                                group-hover:shadow-lg group-hover:shadow-gold/40
                              "
                            >
                              <span>{t('featured.viewEvent')}</span>
                              <span className="text-[0.7rem]">→</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    </Link>
                  </div>
                );
              })}
        </div>

        <div className="text-center" style={ctaReveal}>
          <Link
            href="/events"
            className="
              inline-flex items-center justify-center
              px-6 py-3 rounded-md
              border-2 border-amber-500 dark:border-amber-400
              text-amber-600 dark:text-amber-400
              font-semibold
              transition-all
              hover:bg-amber-500 hover:text-white
              dark:hover:bg-amber-400 dark:hover:text-slate-950
            "
          >
            {t('featured.viewAll')} →
          </Link>
        </div>
      </div>
    </section>
  );
}