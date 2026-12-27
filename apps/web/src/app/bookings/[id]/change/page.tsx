'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { AttendeePageShell } from '@/components/layout/AttendeePageShell';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { bookingsApi, type BookingChangeQuote, type BookingRecord } from '@/lib/bookingsApi';
import { publicEventsApi, type EventItem, type TicketTier } from '@/lib/eventsApi';
import { useLanguage } from '@/lib/i18n/LanguageContext';

function ChangeBookingContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { language, t } = useLanguage();
  const locale = language === 'sw' ? 'sw-KE' : 'en-KE';
  const bookingId = params?.id ?? '';

  const [booking, setBooking] = useState<BookingRecord | null>(null);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [destination, setDestination] = useState<EventItem | null>(null);
  const [search, setSearch] = useState('');
  const [eventId, setEventId] = useState('');
  const [ticketTierId, setTicketTierId] = useState('');
  const [quote, setQuote] = useState<BookingChangeQuote | null>(null);
  const [now, setNow] = useState(0);
  const [loadingBooking, setLoadingBooking] = useState(true);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [loadingDestination, setLoadingDestination] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!bookingId) return;
    let active = true;
    bookingsApi
      .getBookingById(bookingId)
      .then((result) => {
        if (active) {
          setBooking(result);
          setNow(Date.now());
        }
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : t('bookings.change.bookingMissing'),
          );
        }
      })
      .finally(() => {
        if (active) setLoadingBooking(false);
      });
    return () => {
      active = false;
    };
  }, [bookingId, t]);

  useEffect(() => {
    let active = true;
    const timeout = window.setTimeout(() => {
      setLoadingEvents(true);
      publicEventsApi
        .list({ q: search.trim() || undefined, limit: 100 })
        .then((result) => {
          if (!active) return;
          setEvents(result.items);
          setNow(Date.now());
          setError(null);
        })
        .catch((loadError: unknown) => {
          if (active) {
            setError(
              loadError instanceof Error ? loadError.message : t('bookings.change.loadEventsError'),
            );
          }
        })
        .finally(() => {
          if (active) setLoadingEvents(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [search, t]);

  useEffect(() => {
    if (!eventId) {
      setLoadingDestination(false);
      return;
    }
    const selectedEvent = events.find((event) => event.id === eventId);
    if (!selectedEvent) {
      setLoadingDestination(false);
      return;
    }

    let active = true;
    setLoadingDestination(true);
    publicEventsApi
      .detail(selectedEvent.slug)
      .then((details) => {
        if (active) setDestination(details);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : t('bookings.change.loadTicketsError'),
          );
        }
      })
      .finally(() => {
        if (active) setLoadingDestination(false);
      });
    return () => {
      active = false;
    };
  }, [eventId, events, t]);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const availableEvents = useMemo(() => {
    return events.filter(
      (event) =>
        event.id !== booking?.eventId &&
        new Date(event.startsAt).getTime() > now &&
        new Date(event.endsAt).getTime() > now,
    );
  }, [booking?.eventId, events, now]);

  const occupantsCount =
    booking?.occupantsCount && booking.occupantsCount > 0
      ? booking.occupantsCount
      : (booking?.quantity ?? 0);

  const availableTiers = useMemo(() => {
    if (destination?.id !== eventId) return [];
    return (destination?.ticketTiers ?? []).filter((tier) => {
      const remaining =
        tier.quantityTotal - (tier.quantitySold ?? 0) - (tier.quantityReserved ?? 0);
      const unitSize = tier.isGroupSubgroup ? Math.max(1, tier.occupantsPerUnit ?? 1) : 1;
      return (
        remaining >= occupantsCount &&
        occupantsCount % unitSize === 0 &&
        (!tier.salesStartAt || new Date(tier.salesStartAt).getTime() <= now) &&
        (!tier.salesEndAt || new Date(tier.salesEndAt).getTime() >= now)
      );
    });
  }, [destination, eventId, now, occupantsCount]);

  function selectEvent(nextEventId: string) {
    setEventId(nextEventId);
    setTicketTierId('');
    setDestination(null);
    setQuote(null);
    setError(null);
    setLoadingDestination(Boolean(nextEventId));
  }

  async function previewChange() {
    if (!eventId || !ticketTierId) return;
    setPreviewing(true);
    setError(null);
    setQuote(null);
    try {
      setQuote(
        await bookingsApi.previewBookingChange(bookingId, {
          eventId,
          ticketTierId,
        }),
      );
    } catch (previewError) {
      setError(
        previewError instanceof Error ? previewError.message : t('bookings.change.calculateError'),
      );
    } finally {
      setPreviewing(false);
    }
  }

  async function confirmChange() {
    if (!eventId || !ticketTierId || !quote) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await bookingsApi.changeBookingEvent(bookingId, {
        eventId,
        ticketTierId,
      });
      if (result.status === 'COMPLETED') {
        router.replace(`/tickets?bookingId=${encodeURIComponent(result.booking.id)}`);
      } else {
        router.replace(`/bookings/${encodeURIComponent(result.booking.id)}/pay`);
      }
    } catch (changeError) {
      setError(
        changeError instanceof Error ? changeError.message : t('bookings.change.submitError'),
      );
      setSubmitting(false);
    }
  }

  const formatKes = (amount: number) => `KES ${amount.toLocaleString(locale)}`;
  const formatDate = (value: string) =>
    new Date(value).toLocaleString(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });

  const bookingTickets = booking?.eTickets ?? [];
  const canChange =
    booking?.status === 'CONFIRMED' &&
    now > 0 &&
    new Date(booking.event.endsAt).getTime() > now &&
    bookingTickets.length === occupantsCount &&
    bookingTickets.every((ticket) => ticket.status === 'ISSUED') &&
    (booking.sourceChanges?.length ?? 0) === 0;

  if (loadingBooking) {
    return <p className="text-sm text-slate-500">{t('bookings.change.loadingBooking')}</p>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-2">
        <Link
          href="/bookings"
          className="text-sm font-semibold text-[#1A8CC4] underline dark:text-[#29ABE2]"
        >
          {t('bookings.change.back')}
        </Link>
        <h1 className="text-3xl font-bold text-slate-900 dark:text-white">
          {t('bookings.change.title')}
        </h1>
        {booking && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t(
              occupantsCount === 1
                ? 'bookings.change.current.one'
                : 'bookings.change.current.other',
              { event: booking.event.title, count: occupantsCount },
            )}
          </p>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}

      {!booking ? (
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {t('bookings.change.bookingMissing')}
        </p>
      ) : !canChange ? (
        <div className="rounded-2xl border border-amber-400/50 bg-amber-50 p-5 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {t('bookings.change.notEligible')}
        </div>
      ) : (
        <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            {t('bookings.change.instructions')}
          </p>

          <div className="space-y-2">
            <label
              htmlFor="event-search"
              className="text-sm font-semibold text-slate-800 dark:text-slate-100"
            >
              {t('bookings.change.search')}
            </label>
            <input
              id="event-search"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setEventId('');
                setDestination(null);
                setTicketTierId('');
                setQuote(null);
                setError(null);
                setLoadingDestination(false);
              }}
              placeholder={t('bookings.change.searchPlaceholder')}
              disabled={previewing || submitting}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#29ABE2] dark:border-slate-600 dark:bg-[#2B2B2B] dark:text-white"
            />
            <label
              htmlFor="destination-event"
              className="block text-sm font-semibold text-slate-800 dark:text-slate-100"
            >
              {t('bookings.change.destination')}
            </label>
            <select
              id="destination-event"
              value={eventId}
              onChange={(event) => selectEvent(event.target.value)}
              disabled={loadingEvents || previewing || submitting}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#29ABE2] disabled:opacity-60 dark:border-slate-600 dark:bg-[#2B2B2B] dark:text-white"
            >
              <option value="">
                {loadingEvents
                  ? t('bookings.change.loadingEvents')
                  : t('bookings.change.selectEvent')}
              </option>
              {availableEvents.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title} ·{' '}
                  {event.organizer?.businessName ?? t('bookings.change.organizerFallback')} ·{' '}
                  {formatDate(event.startsAt)}
                </option>
              ))}
            </select>
            {!loadingEvents && availableEvents.length === 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('bookings.change.noEvents')}
              </p>
            )}
          </div>

          {eventId && (
            <div className="space-y-2">
              <label
                htmlFor="destination-tier"
                className="text-sm font-semibold text-slate-800 dark:text-slate-100"
              >
                {t('bookings.change.ticketType')}
              </label>
              <select
                id="destination-tier"
                value={ticketTierId}
                onChange={(event) => {
                  setTicketTierId(event.target.value);
                  setQuote(null);
                  setError(null);
                }}
                disabled={
                  loadingDestination || availableTiers.length === 0 || previewing || submitting
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-[#29ABE2] disabled:opacity-60 dark:border-slate-600 dark:bg-[#2B2B2B] dark:text-white"
              >
                <option value="">
                  {loadingDestination
                    ? t('bookings.change.loadingTickets')
                    : t('bookings.change.selectTicket')}
                </option>
                {availableTiers.map((tier: TicketTier) => {
                  const remaining =
                    tier.quantityTotal - (tier.quantitySold ?? 0) - (tier.quantityReserved ?? 0);
                  return (
                    <option key={tier.id} value={tier.id}>
                      {tier.name} · {formatKes(tier.priceKes)} ·{' '}
                      {t('bookings.change.available', { count: remaining })}
                    </option>
                  );
                })}
              </select>
              {!loadingDestination && availableTiers.length === 0 && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('bookings.change.noTickets', { count: occupantsCount })}
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={!ticketTierId || previewing || submitting}
            onClick={() => void previewChange()}
            className="rounded-full bg-[#1A8CC4] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1479aa] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {previewing ? t('bookings.change.calculating') : t('bookings.change.calculate')}
          </button>

          {quote && (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm dark:border-slate-700 dark:bg-[#2B2B2B]">
              <h2 className="font-bold text-slate-900 dark:text-white">
                {t('bookings.change.costTitle')}
              </h2>
              <dl className="space-y-2 text-slate-700 dark:text-slate-200">
                <div className="flex justify-between gap-4">
                  <dt>{t('bookings.change.currentValue')}</dt>
                  <dd className="font-semibold">{formatKes(quote.sourceValueKes)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>{t('bookings.change.newValue')}</dt>
                  <dd className="font-semibold">{formatKes(quote.targetValueKes)}</dd>
                </div>
                {quote.promoAppliedKes > 0 && (
                  <div className="flex justify-between gap-4">
                    <dt>{t('bookings.change.promoApplied')}</dt>
                    <dd>-{formatKes(quote.promoAppliedKes)}</dd>
                  </div>
                )}
                <div className="flex justify-between gap-4 border-t border-slate-300 pt-2 font-bold dark:border-slate-600">
                  <dt>{t('bookings.change.amountNow')}</dt>
                  <dd>{formatKes(quote.amountDueKes)}</dd>
                </div>
              </dl>
              {quote.promoCreditKes > 0 && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {t('bookings.change.promoCredit', {
                    amount: formatKes(quote.promoCreditKes),
                  })}
                </p>
              )}
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t('bookings.change.revalidate')}
              </p>
              {quote.amountDueKes > 0 && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Confirming starts a 5-minute reservation hold while you complete the M-Pesa STK payment.
                </p>
              )}
              <button
                type="button"
                disabled={submitting}
                onClick={() => void confirmChange()}
                className="rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting
                  ? t('bookings.change.processing')
                  : quote.amountDueKes > 0
                    ? t('bookings.change.confirmPay', {
                        amount: formatKes(quote.amountDueKes),
                      })
                    : t('bookings.change.confirm')}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export default function ChangeBookingPage() {
  return (
    <ProtectedRoute>
      <AttendeePageShell>
        <ChangeBookingContent />
      </AttendeePageShell>
    </ProtectedRoute>
  );
}