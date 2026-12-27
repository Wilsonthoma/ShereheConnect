'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Smartphone,
} from 'lucide-react';
import { Button, FullPageLoader, Input } from '@/components/ui';
import { AttendeePageShell } from '@/components/layout/AttendeePageShell';
import {
  bookingsApi,
  BookingsApiError,
  type BookingPaymentInfo,
  type BookingRecord,
  type PaymentEventRecord,
  type TicketStkStatus,
} from '@/lib/bookingsApi';
import { isValidKenyanMpesaPhone, normalizeKenyanPhone } from '@/lib/organizerApi';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { toast } from '@/lib/toast';

const POLL_INTERVAL_MS = 3000;
const SUCCESS_REDIRECT_DELAY_MS = 1500;
const STK_PROMPT_WINDOW_SECONDS = 60;

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function remainingHold(expiresAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(
    2,
    '0',
  )}`;
}

function remainingPromptSeconds(startedAtMs: number | null, nowMs: number): number {
  if (!startedAtMs) return STK_PROMPT_WINDOW_SECONDS;
  const elapsed = Math.floor((nowMs - startedAtMs) / 1000);
  return Math.max(0, STK_PROMPT_WINDOW_SECONDS - elapsed);
}

export default function BookingPaymentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { language, t } = useLanguage();
  const bookingId = params?.id ?? '';
  const locale = language === 'sw' ? 'sw-KE' : 'en-KE';

  const [booking, setBooking] = useState<BookingRecord | null>(null);
  const [paymentInfo, setPaymentInfo] = useState<BookingPaymentInfo | null>(null);
  const [events, setEvents] = useState<PaymentEventRecord[]>([]);
  const [loadedBookingId, setLoadedBookingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [stkPhone, setStkPhone] = useState('');
  const [initiatingStk, setInitiatingStk] = useState(false);
  const [checkoutRequestId, setCheckoutRequestId] = useState<string | null>(null);
  const [stkStatus, setStkStatus] = useState<TicketStkStatus | null>(null);
  const [promptStartedAt, setPromptStartedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [success, setSuccess] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let active = true;
    if (!bookingId) return;
    const timelinePromise = bookingsApi
      .getPaymentEvents(bookingId)
      .then((history) => ({ history, error: null as unknown }))
      .catch((historyError: unknown) => ({
        history: null,
        error: historyError,
      }));
    void Promise.all([
      bookingsApi.getBookingById(bookingId),
      bookingsApi.getBookingPaymentInfo(bookingId),
      timelinePromise,
    ])
      .then(([latest, info, timeline]) => {
        if (!active) return;
        if (timeline.error) {
          if (
            timeline.error instanceof BookingsApiError &&
            [401, 403].includes(timeline.error.status)
          ) {
            throw timeline.error;
          }
          toast.warning(t('bookingPay.timeline.unavailable'));
        }
        setBooking(latest);
        setPaymentInfo(info);
        setEvents(timeline.history ?? []);
        setError(null);
        setNotFound(false);
        setNow(Date.now());
        setStkPhone(latest.attendee?.phone ?? '');
        const pendingStkPayment = latest.payments?.find(
          (payment) =>
            payment.method === 'MPESA_STK' &&
            [
              'PENDING',
              'PENDING_REVIEW',
              'MISMATCHED',
              'FAILED',
            ].includes(payment.status),
        );
        setCheckoutRequestId(pendingStkPayment?.checkoutRequestId ?? null);
        setStkStatus(
          (pendingStkPayment?.status as TicketStkStatus | undefined) ?? null,
        );
        if (pendingStkPayment?.status === 'PENDING' && pendingStkPayment.createdAt) {
          setPromptStartedAt(new Date(pendingStkPayment.createdAt).getTime());
        } else {
          setPromptStartedAt(null);
        }
        if (
          latest.status === 'CONFIRMED' ||
          latest.status === 'CHECKED_IN' ||
          latest.amountDueKes === 0
        ) {
          router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
        }
      })
      .catch((loadError: unknown) => {
        if (!active) return;
        if (loadError instanceof BookingsApiError && loadError.status === 401) {
          router.replace(
            `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
          );
          return;
        }
        if (loadError instanceof BookingsApiError && loadError.status === 403) {
          toast.error(t('bookingPay.errors.notAllowed'));
          router.replace('/bookings');
          return;
        }
        if (loadError instanceof BookingsApiError && loadError.status === 404) {
          setNotFound(true);
          return;
        }
        setError(
          messageFromError(loadError, t('bookingPay.errors.generic.message')),
        );
      })
      .finally(() => {
        if (active) setLoadedBookingId(bookingId);
      });
    return () => {
      active = false;
    };
  }, [bookingId, router, t]);

  const refreshPaymentEvents = useCallback(async () => {
    try {
      setEvents(await bookingsApi.getPaymentEvents(bookingId));
    } catch (eventError: unknown) {
      if (eventError instanceof BookingsApiError && eventError.status === 401) {
        router.replace(
          `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
        );
      } else if (
        eventError instanceof BookingsApiError &&
        eventError.status === 403
      ) {
        toast.error(t('bookingPay.errors.notAllowed'));
        router.replace('/bookings');
      } else {
        toast.warning(t('bookingPay.timeline.unavailable'));
      }
    }
  }, [bookingId, router, t]);

  const refreshStatus = useCallback(
    async (manual = false) => {
      if (!bookingId) return;
      if (manual) setRefreshing(true);
      try {
        const latest = await bookingsApi.refreshBookingStatus(bookingId);
        setBooking(latest);
        if (manual) {
          await refreshPaymentEvents();
        }
        if (latest.status === 'CONFIRMED' || latest.status === 'CHECKED_IN') {
          toast.success('Payment confirmed', 'Your tickets are ready.');
          void refreshPaymentEvents();
          setSuccess(true);
        }
      } catch (refreshError: unknown) {
        if (refreshError instanceof BookingsApiError && refreshError.status === 401) {
          router.replace(
            `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
          );
        } else if (
          refreshError instanceof BookingsApiError &&
          refreshError.status === 403
        ) {
          toast.error(t('bookingPay.errors.notAllowed'));
          router.replace('/bookings');
        } else if (manual) {
          setError(
            messageFromError(
              refreshError,
              'Unable to refresh payment status.',
            ),
          );
        }
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    [bookingId, refreshPaymentEvents, router, t],
  );

  const bookingStatus = booking?.status;
  useEffect(() => {
    if (
      success ||
      !bookingStatus ||
      ['CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'EXPIRED'].includes(bookingStatus)
    ) {
      return;
    }
    const pollWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshStatus();
    };
    const onVisibilityChange = () => pollWhenVisible();
    const interval = window.setInterval(pollWhenVisible, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [bookingStatus, refreshStatus, success]);

  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(
      () => router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`),
      SUCCESS_REDIRECT_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [bookingId, router, success]);

  useEffect(() => {
    if (
      success ||
      (bookingStatus !== 'PENDING' && bookingStatus !== 'PENDING_VERIFICATION')
    ) {
      return;
    }
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [bookingStatus, success]);

  useEffect(() => {
    if (success || !bookingId || !checkoutRequestId) return;
    let active = true;
    let inFlight = false;
    const poll = async () => {
      if (document.visibilityState !== 'visible' || inFlight) return;
      inFlight = true;
      try {
        const status = await bookingsApi.getTicketStkStatus(bookingId, checkoutRequestId);
        if (!active) return;
        setStkStatus(status.status);
        if (status.status === 'SUCCESS') {
          setCheckoutRequestId(null);
          setPromptStartedAt(null);
          toast.success('Payment confirmed', 'Your tickets are ready.');
          void refreshPaymentEvents();
          setSuccess(true);
        } else if (status.status === 'FAILED' || status.status === 'MISMATCHED') {
          setCheckoutRequestId(null);
          setPromptStartedAt(null);
          void refreshPaymentEvents();
          if (status.status === 'FAILED') {
            setError(
              status.failureReason ||
                'M-Pesa confirmed that the payment did not complete. You can send a new prompt while your 5-minute hold is active.',
            );
          }
        } else if (status.status === 'PENDING_REVIEW') {
          setPromptStartedAt(null);
        }
      } catch (pollError: unknown) {
        if (!active) return;
        if (pollError instanceof BookingsApiError && pollError.status === 401) {
          router.replace(
            `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
          );
        } else if (
          pollError instanceof BookingsApiError &&
          pollError.status === 403
        ) {
          toast.error(t('bookingPay.errors.notAllowed'));
          router.replace('/bookings');
        } else {
          setError(messageFromError(pollError, 'Could not check the M-Pesa payment.'));
        }
      } finally {
        inFlight = false;
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void poll();
    };
    void poll();
    const interval = window.setInterval(() => void poll(), POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [bookingId, checkoutRequestId, refreshPaymentEvents, router, success, t]);

  const startStkPayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeKenyanPhone(stkPhone);
    if (!isValidKenyanMpesaPhone(normalized)) {
      setError(t('bookingPay.errors.phoneInvalid'));
      return;
    }
    setInitiatingStk(true);
    setError(null);
    try {
      const result = await bookingsApi.initiateTicketStkPush(bookingId, normalized);
      setStkPhone(normalized);
      setCheckoutRequestId(result.checkoutRequestId);
      setStkStatus(result.status);
      setPromptStartedAt(result.status === 'PENDING' ? Date.now() : null);
      if (result.status === 'PENDING_REVIEW') {
        toast.warning('Payment needs verification', result.customerMessage);
      } else {
        toast.info(
          'Payment prompt sent',
          result.customerMessage || 'Check your phone and enter your M-Pesa PIN within 60 seconds.',
        );
      }
    } catch (initiationError: unknown) {
      if (initiationError instanceof BookingsApiError && initiationError.status === 401) {
        router.replace(
          `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
        );
      } else if (
        initiationError instanceof BookingsApiError &&
        initiationError.status === 403
      ) {
        toast.error(t('bookingPay.errors.notAllowed'));
        router.replace('/bookings');
      } else if (
        initiationError instanceof BookingsApiError &&
        initiationError.status === 404
      ) {
        setNotFound(true);
      } else {
        const message = messageFromError(
          initiationError,
          'Could not start the M-Pesa prompt. Please try again.',
        );
        setError(message);
        toast.error(message);
        if (
          initiationError instanceof BookingsApiError &&
          initiationError.status === 400
        ) {
          void refreshStatus(true);
        }
      }
    } finally {
      setInitiatingStk(false);
    }
  };

  if (!bookingId || loadedBookingId !== bookingId) {
    return <FullPageLoader message={t('bookingPay.loading')} />;
  }

  if (!booking || !paymentInfo) {
    return (
      <AttendeePageShell maxWidthClass="max-w-2xl">
        <section className="mx-auto rounded-2xl border border-red-200 bg-white p-6 dark:border-red-900 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
            <div className="min-w-0">
              <h1 className="font-bold text-slate-900 dark:text-white">
                {notFound
                  ? t('bookingPay.errors.notFound.title')
                  : t('bookingPay.errors.generic.title')}
              </h1>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                {error || t('bookingPay.errors.generic.message')}
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => window.location.reload()}
                >
                  {t('bookingPay.errors.retry')}
                </Button>
                <Link
                  href="/events"
                  className="inline-flex items-center rounded-full px-4 py-2 text-sm font-semibold text-[#1A8CC4] hover:bg-sky-50 dark:text-[#29ABE2] dark:hover:bg-slate-800"
                >
                  {t('bookingPay.errors.backToEvents')}
                </Link>
              </div>
            </div>
          </div>
        </section>
      </AttendeePageShell>
    );
  }

  if (
    success ||
    booking.status === 'CONFIRMED' ||
    booking.status === 'CHECKED_IN' ||
    booking.amountDueKes === 0
  ) {
    return (
      <AttendeePageShell maxWidthClass="max-w-md">
        <div className="py-8">
          <section
            aria-live="polite"
            className="w-full space-y-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center dark:border-emerald-800 dark:bg-emerald-950/30"
          >
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/50">
              <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            </div>
            <h1 className="text-xl font-bold text-emerald-900 dark:text-emerald-100">
              {t('bookingPay.status.confirmed')}
            </h1>
            <p className="text-sm text-emerald-700 dark:text-emerald-300">
              {t('bookingPay.status.confirmedBody')}
            </p>
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-emerald-600 dark:text-emerald-400" />
          </section>
        </div>
      </AttendeePageShell>
    );
  }

  const remainingMs = Math.max(0, new Date(booking.expiresAt).getTime() - now);
  const payableAmountKes =
    typeof booking.amountDueKes === 'number' && booking.amountDueKes > 0
      ? booking.amountDueKes
      : booking.totalAmountKes;
  const isTerminal =
    booking.status === 'CANCELLED' ||
    booking.status === 'EXPIRED' ||
    ((booking.status === 'PENDING' ||
      booking.status === 'PENDING_VERIFICATION') &&
      now > 0 &&
      remainingMs <= 0);
  const amount = `KES ${new Intl.NumberFormat(locale).format(payableAmountKes)}`;
  const backHref = `/events/${encodeURIComponent(booking.event.slug)}`;
  const normalizedPhone = normalizeKenyanPhone(stkPhone);
  const phoneValid = isValidKenyanMpesaPhone(normalizedPhone);
  const stkPaymentUnresolved =
    stkStatus === 'PENDING' ||
    stkStatus === 'PENDING_REVIEW' ||
    stkStatus === 'MISMATCHED';
  const promptSecondsLeft =
    stkStatus === 'PENDING' ? remainingPromptSeconds(promptStartedAt, now) : 0;
  const stkError =
    stkStatus === 'MISMATCHED'
      ? t('bookingPay.status.mismatched')
      : error;

  return (
    <AttendeePageShell maxWidthClass="max-w-2xl">
      <div className="space-y-6 py-2">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-sm font-medium text-[#1A8CC4] hover:underline dark:text-[#29ABE2]"
        >
          <ExternalLink className="h-4 w-4" />
          {t('bookingPay.header.backToEvent')}
        </Link>

        <header className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#1A8CC4] dark:text-[#29ABE2]">
            {t('bookingPay.header.eyebrow')}
          </p>
          <h1 className="mt-1 truncate text-2xl font-bold text-slate-900 dark:text-white sm:text-3xl">
            {booking.event.title}
          </h1>
          <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
            {booking.bookingReference}
          </p>
        </header>

        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('bookingPay.summary.tier')}
            </span>
            <span className="text-right text-sm font-semibold text-slate-900 dark:text-white">
              {booking.ticketTier.name} × {booking.quantity}
            </span>
          </div>
          {(booking.occupantsCount ?? 0) > booking.quantity && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {t('bookingPay.summary.occupants')}
              </span>
              <span className="text-sm font-semibold text-slate-900 dark:text-white">
                {booking.occupantsCount}
              </span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-700">
            <span className="text-sm font-semibold text-slate-900 dark:text-white">
              {t('bookingPay.summary.total')}
            </span>
            <span className="text-lg font-bold text-slate-900 dark:text-white">{amount}</span>
          </div>
          {!isTerminal && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              5-minute reservation hold remaining:{' '}
              <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                {remainingHold(booking.expiresAt, now)}
              </span>{' '}
              · Each M-Pesa prompt stays active for ~60 seconds.
            </p>
          )}
        </section>

        {isTerminal ? (
          <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white">
                  {booking.status === 'CANCELLED'
                    ? 'This booking was cancelled'
                    : t('bookingPay.expired.title')}
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {stkPaymentUnresolved
                    ? t('bookingPay.status.reviewExpired')
                    : booking.status === 'CANCELLED'
                      ? 'Reserve again to get a new payment reference.'
                      : t('bookingPay.expired.body')}
                </p>
                {!stkPaymentUnresolved && (
                  <Link href={backHref}>
                    <Button type="button" variant="primary" className="mt-4">
                      <RotateCcw className="h-4 w-4" />
                      {t('bookingPay.expired.cta')}
                    </Button>
                  </Link>
                )}
              </div>
            </div>
          </section>
        ) : (
          <div className="space-y-4">
            {checkoutRequestId ||
            stkStatus === 'PENDING_REVIEW' ||
            stkStatus === 'MISMATCHED' ? (
              <section
                aria-live="polite"
                className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900/50 dark:bg-amber-950/30"
              >
                <div className="flex items-start gap-3">
                  {stkStatus === 'PENDING_REVIEW' ||
                  stkStatus === 'MISMATCHED' ? (
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400" />
                  ) : (
                    <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#1A8CC4] dark:text-[#29ABE2]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <h2 className="font-semibold text-slate-900 dark:text-white">
                      {stkStatus === 'PENDING_REVIEW' ||
                      stkStatus === 'MISMATCHED'
                        ? t('bookingPay.status.review')
                        : t('bookingPay.status.waiting')}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                      {stkStatus === 'PENDING_REVIEW'
                        ? t('bookingPay.status.reviewBody')
                        : stkStatus === 'MISMATCHED'
                          ? t('bookingPay.status.mismatchBody')
                          : t('bookingPay.status.waitingBody')}
                    </p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-sm">
                        {stkStatus === 'PENDING' && (
                          <span className="font-semibold text-[#1A8CC4] dark:text-[#29ABE2]">
                            M-Pesa prompt: 00:{String(promptSecondsLeft).padStart(2, '0')}
                          </span>
                        )}
                        <span className="text-amber-700 dark:text-amber-400">
                          {t('bookingPay.status.holdExpiresIn', {
                            time: remainingHold(booking.expiresAt, now),
                          })}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        isLoading={refreshing}
                        onClick={() => void refreshStatus(true)}
                      >
                        {!refreshing && <RefreshCw className="h-4 w-4" />}
                        {t('bookingPay.status.checkNow')}
                      </Button>
                    </div>
                  </div>
                </div>
              </section>
            ) : (
              <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {t('bookingPay.pay.heading', { amount })}
                  </h2>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
                    {stkStatus === 'FAILED'
                      ? 'M-Pesa confirmed that your previous prompt did not complete. Your reservation is still active—send a new prompt below.'
                      : t('bookingPay.pay.helper')}
                  </p>
                </div>

                <form onSubmit={startStkPayment} className="space-y-4">
                  <Input
                    id="stk-phone"
                    label={t('bookingPay.pay.phoneLabel')}
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={stkPhone}
                    onChange={(event) => setStkPhone(event.target.value)}
                    placeholder={t('bookingPay.pay.phonePlaceholder')}
                    disabled={initiatingStk}
                    maxLength={13}
                    leftIcon={<Smartphone className="h-4 w-4" />}
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={initiatingStk || !phoneValid}
                    className="w-full"
                  >
                    {initiatingStk ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t('bookingPay.pay.sending')}
                      </>
                    ) : stkStatus === 'FAILED' ? (
                      `Retry M-Pesa Prompt (${amount})`
                    ) : (
                      t('bookingPay.pay.cta', { amount })
                    )}
                  </Button>
                </form>
              </section>
            )}

            {stkError && (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300"
              >
                {stkError}
              </p>
            )}
          </div>
        )}

        {events.length > 0 && (
          <details className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
            <summary className="cursor-pointer font-semibold text-slate-900 dark:text-white">
              {t('bookingPay.timeline.expand')}
            </summary>
            <h2 className="sr-only">{t('bookingPay.timeline.title')}</h2>
            <ol className="mt-4 space-y-3">
              {events.map((item) => (
                <li key={item.id} className="flex gap-3 text-sm">
                  <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <div>
                    <p className="font-medium text-slate-800 dark:text-slate-100">
                      {item.eventType.includes('CONFIRM')
                        ? t('bookingPay.status.confirmed')
                        : item.eventType.includes('FAIL') ||
                            item.eventType.includes('REJECT')
                          ? 'Payment prompt did not complete'
                          : 'Payment update'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {new Date(item.createdAt).toLocaleString(locale, {
                        timeZone: 'Africa/Nairobi',
                      })}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </AttendeePageShell>
  );
}