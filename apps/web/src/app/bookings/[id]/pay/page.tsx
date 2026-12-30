'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { Button } from '@/components/ui';
import { AttendeePageShell } from '@/components/layout/AttendeePageShell';
import {
  bookingsApi,
  BookingsApiError,
  type BookingPaymentInfo,
  type BookingRecord,
  type PaymentEventRecord,
  type TicketStkStatus,
  type VerificationAttemptStatus,
} from '@/lib/bookingsApi';
import { isValidKenyanMpesaPhone, normalizeKenyanPhone } from '@/lib/organizerApi';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { toast } from '@/lib/toast';

const POLL_INTERVAL_MS = 3000;

function messageFromError(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function statusLabel(status: BookingRecord['status']): string {
  switch (status) {
    case 'PENDING':
      return 'Awaiting payment';
    case 'PENDING_VERIFICATION':
      return 'Payment received — verifying';
    case 'PAYMENT_RECEIVED':
      return 'Payment received';
    case 'CONFIRMED':
    case 'CHECKED_IN':
      return 'Confirmed';
    case 'EXPIRED':
      return 'Hold expired';
    case 'CANCELLED':
      return 'Cancelled';
    case 'FAILED':
      return 'Payment could not be confirmed';
  }
}

function remainingHold(expiresAt: string, now: number): string {
  const seconds = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(
    2,
    '0',
  )}`;
}

function getLegacyDestination(booking: BookingRecord) {
  const method = booking.event.organizer?.paymentMethods?.[0];
  if (!method) return null;

  const type = method.methodType.toUpperCase();
  if (type.includes('TILL')) {
    return {
      label: method.displayLabel || 'M-Pesa Till number',
      number: method.shortcode || method.accountNumber || '',
      account: null,
      instruction:
        'Use Lipa na M-Pesa → Buy Goods and Services, then enter the Till number and exact amount.',
    };
  }
  if (type.includes('PHONE') || type.includes('POCHI') || type.includes('SEND')) {
    return {
      label: method.displayLabel || 'M-Pesa phone number',
      number: method.phoneNumber || method.shortcode || '',
      account: null,
      instruction:
        'Send the exact amount to this M-Pesa number. Check the recipient name before confirming.',
    };
  }
  return {
    label: method.displayLabel || 'M-Pesa Paybill',
    number: method.shortcode || '',
    account: method.accountNumber || booking.bookingReference,
    instruction:
      'Use Lipa na M-Pesa → Pay Bill, then enter the Paybill, account number and exact amount.',
  };
}

export default function BookingPaymentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { language } = useLanguage();
  const bookingId = params?.id ?? '';
  const locale = language === 'sw' ? 'sw-KE' : 'en-KE';

  const [booking, setBooking] = useState<BookingRecord | null>(null);
  const [paymentInfo, setPaymentInfo] = useState<BookingPaymentInfo | null>(null);
  const [events, setEvents] = useState<PaymentEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [verifyingLegacy, setVerifyingLegacy] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [stkPhone, setStkPhone] = useState('');
  const [initiatingStk, setInitiatingStk] = useState(false);
  const [checkoutRequestId, setCheckoutRequestId] = useState<string | null>(null);
  const [stkStatus, setStkStatus] = useState<TicketStkStatus | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [verificationStatus, setVerificationStatus] = useState<VerificationAttemptStatus | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const currentBookingId = booking?.id;

  const load = useCallback(async () => {
    if (!bookingId) return;
    const [latest, info, history] = await Promise.all([
      bookingsApi.getBookingById(bookingId),
      bookingsApi.getBookingPaymentInfo(bookingId),
      bookingsApi.getPaymentEvents(bookingId),
    ]);
    setBooking(latest);
    setPaymentInfo(info);
    setEvents(history);
    setStkPhone(latest.attendee?.phone ?? '');
    const pendingStkPayment = latest.payments?.find(
      (payment) =>
        payment.method === 'MPESA_STK' &&
        payment.status === 'PENDING' &&
        Boolean(payment.checkoutRequestId),
    );
    setCheckoutRequestId(pendingStkPayment?.checkoutRequestId ?? null);
    setStkStatus((pendingStkPayment?.status as TicketStkStatus | undefined) ?? null);
    if (latest.status === 'CONFIRMED' || latest.status === 'CHECKED_IN') {
      router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
    }
  }, [bookingId, router]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    load()
      .catch((loadError: unknown) => {
        if (!active) return;
        if (loadError instanceof BookingsApiError && loadError.status === 401) {
          router.replace('/login');
          return;
        }
        setError(messageFromError(loadError, 'Unable to load this booking.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load, router]);

  const refreshStatus = useCallback(
    async (manual = false) => {
      if (!bookingId) return;
      if (manual) setRefreshing(true);
      try {
        const latest = await bookingsApi.refreshBookingStatus(bookingId);
        setBooking(latest);
        if (manual) {
          const history = await bookingsApi.getPaymentEvents(bookingId);
          setEvents(history);
        }
        if (latest.status === 'CONFIRMED' || latest.status === 'CHECKED_IN') {
          toast.success('Payment confirmed', 'Your tickets are ready.');
          router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
        }
      } catch (refreshError: unknown) {
        if (refreshError instanceof BookingsApiError && refreshError.status === 401) {
          router.replace('/login');
        } else {
          setError(messageFromError(refreshError, 'Unable to refresh payment status.'));
        }
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    [bookingId, router],
  );

  useEffect(() => {
    if (!booking || ['CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'EXPIRED'].includes(booking.status)) {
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
  }, [booking?.status, refreshStatus]);

  useEffect(() => {
    if (!booking || booking.status !== 'PENDING') return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [booking?.status]);

  useEffect(() => {
    if (!currentBookingId || !attemptId) return;
    let active = true;
    const pollAttempt = async () => {
      try {
        const result = await bookingsApi.getVerificationAttempt(currentBookingId, attemptId);
        if (!active) return;
        setVerificationStatus(result.status);
        if (result.status === 'CONFIRMED') {
          setAttemptId(null);
          toast.success('Payment confirmed', 'Your tickets are ready.');
          router.replace(
            result.redirectTo || `/tickets?bookingId=${encodeURIComponent(currentBookingId)}`,
          );
        } else if (result.status === 'TIMED_OUT' || result.status === 'REJECTED') {
          setAttemptId(null);
          if (result.message) setError(result.message);
        }
      } catch (pollError: unknown) {
        if (!active) return;
        if (pollError instanceof BookingsApiError && pollError.status === 401) {
          router.replace('/login');
        } else {
          setError(messageFromError(pollError, 'Could not check the submitted SMS.'));
          setAttemptId(null);
        }
      }
    };
    void pollAttempt();
    const interval = window.setInterval(() => void pollAttempt(), POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [attemptId, currentBookingId, router]);

  useEffect(() => {
    if (!bookingId || !checkoutRequestId) return;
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
          toast.success('Payment confirmed', 'Your tickets are ready.');
          router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
        } else if (status.status === 'FAILED' || status.status === 'MISMATCHED') {
          setCheckoutRequestId(null);
          setError(
            status.failureReason || 'M-Pesa did not complete this payment. You can try again.',
          );
        }
      } catch (pollError: unknown) {
        if (!active) return;
        if (pollError instanceof BookingsApiError && pollError.status === 401) {
          router.replace('/login');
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
  }, [bookingId, checkoutRequestId, router]);

  const copy = useCallback(async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.info(`${label} copied`);
    } catch {
      toast.error('Copy failed', 'Please select and copy the value manually.');
    }
  }, []);

  const verifyLegacy = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!smsText.trim()) return;
    setError(null);
    setVerifyingLegacy(true);
    setVerificationStatus(null);
    try {
      const result = await bookingsApi.verifyMpesaSms(bookingId, smsText);
      setVerificationStatus(result.status);
      if (result.status === 'CONFIRMED') {
        toast.success('Payment confirmed', 'Your tickets are ready.');
        router.replace(result.redirectTo || `/tickets?bookingId=${encodeURIComponent(bookingId)}`);
      } else if (result.status === 'PENDING') {
        setAttemptId(result.attemptId);
      } else {
        setError(result.message);
      }
    } catch (verifyError: unknown) {
      if (verifyError instanceof BookingsApiError && verifyError.status === 401) {
        router.replace('/login');
      } else {
        setError(messageFromError(verifyError, 'SMS verification failed.'));
      }
    } finally {
      setVerifyingLegacy(false);
    }
  };

  const startStkPayment = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeKenyanPhone(stkPhone);
    if (!isValidKenyanMpesaPhone(normalized)) {
      setError('Enter a valid Kenyan M-Pesa number, such as 0712345678.');
      return;
    }
    setInitiatingStk(true);
    setError(null);
    setStkStatus(null);
    try {
      const result = await bookingsApi.initiateTicketStkPush(bookingId, normalized);
      setStkPhone(normalized);
      setCheckoutRequestId(result.checkoutRequestId);
      setStkStatus('PENDING');
      toast.info(
        'Payment prompt sent',
        result.customerMessage || 'Check your phone and enter your M-Pesa PIN.',
      );
    } catch (initiationError: unknown) {
      if (initiationError instanceof BookingsApiError && initiationError.status === 401) {
        router.replace('/login');
      } else {
        setError(messageFromError(initiationError, 'Could not start M-Pesa payment.'));
      }
    } finally {
      setInitiatingStk(false);
    }
  };

  if (loading) {
    return (
      <AttendeePageShell>
        <div className="mx-auto max-w-3xl p-10 text-center">
          <Loader2 className="mx-auto h-8 w-8 animate-spin text-[#29ABE2]" />
          <p className="mt-3 text-sm text-slate-500">Loading payment details…</p>
        </div>
      </AttendeePageShell>
    );
  }

  if (!booking) {
    return (
      <AttendeePageShell>
        <div className="mx-auto max-w-3xl rounded-2xl border bg-white p-6 text-red-700 dark:bg-slate-900 dark:text-red-300">
          {error || 'Booking could not be found.'}
        </div>
      </AttendeePageShell>
    );
  }

  const isLegacy = booking.event.paymentMode === 'LEGACY_ORGANIZER_TILL';
  const isTerminal =
    booking.status === 'CANCELLED' ||
    (['EXPIRED', 'FAILED'].includes(booking.status) && !checkoutRequestId);
  const destination = isLegacy ? getLegacyDestination(booking) : null;
  const showHoldCountdown =
    booking.status === 'PENDING' && new Date(booking.expiresAt).getTime() > now;
  const amount = new Intl.NumberFormat(locale).format(booking.totalAmountKes);
  const backHref = `/events/${booking.event.slug}`;

  return (
    <AttendeePageShell>
      <div className="mx-auto max-w-3xl space-y-5 py-6">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1 text-sm font-medium text-[#1A8CC4] hover:underline"
        >
          <ExternalLink className="h-4 w-4" />
          Back to event
        </Link>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Booking {booking.bookingReference}
              </p>
              <h1 className="mt-1 text-xl font-bold text-slate-900 dark:text-white">
                {booking.event.title}
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
                {booking.ticketTier.name} · {booking.quantity}{' '}
                {booking.quantity === 1 ? 'ticket' : 'tickets'}
              </p>
            </div>
            <p className="text-xl font-bold text-slate-900 dark:text-white">KES {amount}</p>
          </div>
        </section>

        {isTerminal ? (
          <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 dark:border-amber-900 dark:bg-amber-950/30">
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white">
                  {booking.status === 'EXPIRED'
                    ? 'Your reservation hold expired'
                    : 'This booking was cancelled'}
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  Reserve again to get a new payment reference.
                </p>
                <Link href={backHref}>
                  <Button variant="primary" className="mt-4">
                    <RotateCcw className="h-4 w-4" />
                    Reserve Again
                  </Button>
                </Link>
              </div>
            </div>
          </section>
        ) : isLegacy ? (
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Pay the event organizer
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
                This event uses its legacy payment method. Paste the M-Pesa confirmation SMS after
                paying.
              </p>
            </div>
            {destination ? (
              <div className="space-y-3 rounded-xl bg-slate-50 p-4 dark:bg-slate-800">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs text-slate-500">{destination.label}</p>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {destination.number || 'Contact the organizer'}
                    </p>
                  </div>
                  {destination.number && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void copy(destination.label, destination.number)}
                    >
                      <Copy className="h-4 w-4" />
                      Copy
                    </Button>
                  )}
                </div>
                {destination.account && (
                  <div>
                    <p className="text-xs text-slate-500">Account number</p>
                    <p className="font-semibold">{destination.account}</p>
                  </div>
                )}
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  {destination.instruction}
                </p>
              </div>
            ) : (
              <p className="rounded-xl bg-amber-50 p-4 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
                No active payment method is listed for this event. Contact the organizer before
                paying.
              </p>
            )}

            <form onSubmit={verifyLegacy} className="space-y-3">
              <label
                htmlFor="mpesa-confirmation"
                className="block text-sm font-semibold text-slate-800 dark:text-slate-100"
              >
                M-Pesa confirmation SMS
              </label>
              <textarea
                id="mpesa-confirmation"
                rows={4}
                value={smsText}
                onChange={(event) => setSmsText(event.target.value)}
                disabled={verifyingLegacy || Boolean(attemptId)}
                placeholder="Paste the full M-Pesa confirmation message"
                className="w-full resize-y rounded-xl border border-slate-300 bg-white p-3 text-sm dark:border-slate-600 dark:bg-slate-900"
              />
              {verificationStatus === 'PENDING' && (
                <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Checking the M-Pesa ledger. This can take up to a minute.
                </p>
              )}
              {verificationStatus === 'TIMED_OUT' && (
                <p className="text-sm text-amber-700 dark:text-amber-300">
                  No matching payment was found yet. You can paste the SMS and try again.
                </p>
              )}
              {error && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {error}
                </p>
              )}
              <Button
                type="submit"
                variant="primary"
                isLoading={verifyingLegacy}
                disabled={!smsText.trim() || Boolean(attemptId)}
                className="w-full"
              >
                <ShieldCheck className="h-4 w-4" />
                Verify M-Pesa payment
              </Button>
            </form>
          </section>
        ) : (
          <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Pay securely with M-Pesa
              </h2>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-300">
                Enter the number registered with M-Pesa. We’ll send a payment prompt to your phone
                and confirm your booking automatically.
              </p>
            </div>

            {checkoutRequestId ? (
              <div
                aria-live="polite"
                className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-900 dark:bg-sky-950/30"
              >
                {stkStatus === 'SUCCESS' ? (
                  <CheckCircle2 className="mt-0.5 h-5 w-5 text-emerald-600" />
                ) : (
                  <Loader2 className="mt-0.5 h-5 w-5 animate-spin text-[#29ABE2]" />
                )}
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {stkStatus === 'SUCCESS'
                      ? 'Payment confirmed'
                      : 'Waiting for M-Pesa confirmation'}
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                    Check {stkPhone || 'your phone'} and enter your M-Pesa PIN. This page checks the
                    payment while it is visible.
                  </p>
                </div>
              </div>
            ) : (
              <form onSubmit={startStkPayment} className="space-y-3">
                <label
                  htmlFor="stk-phone"
                  className="block text-sm font-semibold text-slate-800 dark:text-slate-100"
                >
                  M-Pesa phone number
                </label>
                <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 dark:border-slate-600 dark:bg-slate-900">
                  <Smartphone className="h-4 w-4 shrink-0 text-slate-400" />
                  <input
                    id="stk-phone"
                    type="tel"
                    autoComplete="tel"
                    value={stkPhone}
                    onChange={(event) => setStkPhone(event.target.value)}
                    placeholder="0712345678"
                    className="min-w-0 flex-1 bg-transparent py-3 text-sm outline-none"
                  />
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  isLoading={initiatingStk}
                  disabled={!stkPhone.trim()}
                  className="w-full"
                >
                  Send M-Pesa prompt · KES {amount}
                </Button>
              </form>
            )}

            {stkStatus === 'FAILED' && (
              <p className="text-sm text-amber-700 dark:text-amber-300">
                The previous prompt was not completed. You can send a new one.
              </p>
            )}
            {stkStatus === 'MISMATCHED' && (
              <p className="text-sm text-amber-700 dark:text-amber-300">
                The payment amount did not match this booking. Contact support before trying again.
              </p>
            )}

            <div
              aria-live="polite"
              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700"
            >
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">
                  {statusLabel(booking.status)}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {showHoldCountdown
                    ? `Reservation held for ${remainingHold(booking.expiresAt, now)}`
                    : `Booking status: ${booking.status}`}
                </p>
              </div>
              {booking.status === 'CONFIRMED' ? (
                <CheckCircle2 className="h-6 w-6 text-emerald-500" />
              ) : (
                <Loader2 className="h-5 w-5 animate-spin text-[#29ABE2]" />
              )}
            </div>
            {error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {error}
              </p>
            )}
            <Button
              type="button"
              variant="outline"
              isLoading={refreshing}
              onClick={() => void refreshStatus(true)}
              className="w-full"
            >
              {!refreshing && <RefreshCw className="h-4 w-4" />}
              Check booking status
            </Button>

            <details className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
              <summary className="cursor-pointer text-sm font-semibold text-slate-700 dark:text-slate-200">
                Paid manually? Use central Paybill instructions
              </summary>
              {paymentInfo ? (
                <div className="mt-4 space-y-3">
                  {[
                    ['Paybill', paymentInfo.paybill],
                    ['Account number', paymentInfo.accountNumber],
                    [
                      'Amount',
                      `KES ${new Intl.NumberFormat(locale).format(paymentInfo.amountKes)}`,
                    ],
                  ].map(([label, value]) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800"
                    >
                      <div>
                        <p className="text-xs text-slate-500">{label}</p>
                        <p className="font-bold text-slate-900 dark:text-white">{value}</p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void copy(label, value)}
                      >
                        <Copy className="h-4 w-4" />
                        Copy
                      </Button>
                    </div>
                  ))}
                  <ol className="list-decimal space-y-2 pl-5 text-sm text-slate-700 dark:text-slate-200">
                    {paymentInfo.instructions.map((step, index) => (
                      <li key={`${index}-${step}`}>{step}</li>
                    ))}
                  </ol>
                </div>
              ) : (
                <p role="alert" className="mt-3 text-sm text-red-600">
                  {error || 'Payment instructions are currently unavailable.'}
                </p>
              )}
            </details>
          </section>
        )}

        {events.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-[#3A3A3A]">
            <h2 className="font-bold text-slate-900 dark:text-white">Payment timeline</h2>
            <ol className="mt-4 space-y-3">
              {events.map((item) => (
                <li key={item.id} className="flex gap-3 text-sm">
                  <Clock3 className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  <div>
                    <p className="font-medium text-slate-800 dark:text-slate-100">
                      {item.eventType.replaceAll('_', ' ').toLowerCase()}
                    </p>
                    <p className="text-xs text-slate-500">
                      {new Date(item.createdAt).toLocaleString(locale)} · {item.source}
                      {item.receiptCode ? ` · ${item.receiptCode}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>
    </AttendeePageShell>
  );
}
