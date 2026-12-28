'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui';
import { AttendeePageShell } from '@/components/layout/AttendeePageShell';
import {
  bookingsApi,
  BookingsApiError,
  type BookingRecord,
  type PaymentEventRecord,
} from '@/lib/bookingsApi';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import {
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
} from 'lucide-react';
import { toast } from '@/lib/toast';

type NormalizedPaymentMethodType = 'PAYBILL' | 'TILL' | 'PHONE';

interface OrganizerPaymentMethodInfo {
  methodType?: string | null;
  shortcode?: string | null;
  accountNumber?: string | null;
  phoneNumber?: string | null;
  displayLabel?: string | null;
}

interface BookingWithPayment extends Omit<BookingRecord, 'event'> {
  user?: {
    phone?: string | null;
  } | null;
  event?: Partial<BookingRecord['event']> & {
    id?: string;
    title?: string;
    slug?: string;
    startsAt?: string;
    venueName?: string | null;
    organizer?: {
      id?: string;
      businessName?: string | null;
      paymentMethod?: OrganizerPaymentMethodInfo | null;
      paymentMethods?: OrganizerPaymentMethodInfo[] | null;
    } | null;
  };
}

const MAX_HOLD_MS = 5 * 60 * 1000;
const POLL_INTERVAL_MS = 3000;

function normalizeMethodType(raw?: string | null): NormalizedPaymentMethodType {
  const upper = (raw || '').toUpperCase().trim().replace(/[\s-]+/g, '_');
  if (upper.includes('TILL') || upper.includes('BUY_GOODS')) return 'TILL';
  if (
    upper.includes('PHONE') ||
    upper.includes('POCHI') ||
    upper.includes('SEND_MONEY') ||
    upper.includes('STK') ||
    upper.includes('MOBILE') ||
    upper.includes('P2P')
  ) {
    return 'PHONE';
  }
  return 'PAYBILL';
}

function extractPaymentMethod(booking: BookingWithPayment | null) {
  const org = booking?.event?.organizer;
  const activeMethod =
    org?.paymentMethod ??
    (Array.isArray(org?.paymentMethods)
      ? org.paymentMethods.find((m) => Boolean(m))
      : undefined);

  const type = normalizeMethodType(activeMethod?.methodType);
  const envPaybill = process.env.NEXT_PUBLIC_MPESA_PAYBILL?.trim() || '400200';
  const envTill = process.env.NEXT_PUBLIC_MPESA_TILL?.trim() || '';
  const envPhone = process.env.NEXT_PUBLIC_MPESA_PHONE?.trim() || '';

  if (type === 'TILL') {
    return {
      type,
      numberOrCode:
        activeMethod?.shortcode?.trim() ||
        activeMethod?.accountNumber?.trim() ||
        envTill ||
        envPaybill,
      accountNumber: null,
      displayLabel: activeMethod?.displayLabel?.trim() || null,
    };
  }

  if (type === 'PHONE') {
    return {
      type,
      numberOrCode:
        activeMethod?.phoneNumber?.trim() ||
        activeMethod?.shortcode?.trim() ||
        envPhone ||
        envPaybill,
      accountNumber: null,
      displayLabel: activeMethod?.displayLabel?.trim() || null,
    };
  }

  return {
    type: 'PAYBILL' as const,
    numberOrCode:
      activeMethod?.shortcode?.trim() ||
      activeMethod?.phoneNumber?.trim() ||
      envPaybill,
    accountNumber:
      activeMethod?.accountNumber?.trim() ||
      booking?.user?.phone?.trim() ||
      booking?.attendee?.phone?.trim() ||
      booking?.bookingReference ||
      '',
    displayLabel: activeMethod?.displayLabel?.trim() || null,
  };
}

function getSafaricomSteps(type: NormalizedPaymentMethodType): string[] {
  if (type === 'TILL') {
    return [
      'Dial *334# or open the M-Pesa app.',
      'Select Lipa na M-Pesa -> Buy Goods and Services.',
      'Enter the Till Number and exact KES Amount, then enter your M-Pesa PIN.',
    ];
  }
  if (type === 'PHONE') {
    return [
      'Dial *334# or open the M-Pesa app.',
      'Select Send Money (or Pochi la Biashara if indicated by the label).',
      'Enter the Phone Number and exact KES Amount, then enter your M-Pesa PIN.',
    ];
  }
  return [
    'Dial *334# or open the M-Pesa app.',
    'Select Lipa na M-Pesa -> Pay Bill.',
    'Enter the Paybill Business Number, Account Number, and exact KES Amount, then enter your M-Pesa PIN.',
  ];
}

function formatCountdown(remainingMs: number): string {
  const clamped = Math.max(0, remainingMs);
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function isUnauthorizedError(err: unknown): boolean {
  if (err instanceof BookingsApiError) return err.status === 401;
  if (!err || typeof err !== 'object') return false;
  const record = err as { status?: number; message?: string };
  if (record.status === 401) return true;
  const msg = (record.message || '').toLowerCase();
  return msg.includes('unauthorized') || msg.includes('401');
}

const EVENT_LABELS: Record<string, string> = {
  BOOKING_CREATED: 'Booking created',
  SMS_PARSED: 'M-Pesa SMS parsed',
  SMS_PARSE_FAILED: 'Could not read SMS',
  DESTINATION_MISMATCH: 'Wrong recipient',
  AMOUNT_MISMATCH: 'Amount too low',
  CLAIM_PENDING_REVIEW: 'Awaiting reconciliation',
  LEDGER_MATCHED: 'Payment matched',
  LEDGER_SHORTCODE_MISMATCH: 'Ledger recipient mismatch',
  LEDGER_AMOUNT_MISMATCH: 'Ledger amount mismatch',
  BOOKING_CONFIRMED: 'Booking confirmed',
  BOOKING_CANCELLED: 'Booking cancelled',
  BOOKING_EXPIRED: 'Hold expired',
  TICKET_CHECKED_IN: 'Ticket checked in',
  SMS_REPLAY_SAME_BOOKING: 'SMS re-submitted',
  RECEIPT_ALREADY_CLAIMED: 'Receipt already claimed',
  RECEIPT_CLAIM_RACE_LOST: 'Receipt claimed concurrently',
};

function eventTone(eventType: string): string {
  if (eventType.includes('MISMATCH') || eventType.includes('FAILED') || eventType.includes('RACE_LOST') || eventType.includes('ALREADY_CLAIMED')) {
    return 'bg-red-500';
  }
  if (eventType === 'BOOKING_CONFIRMED' || eventType === 'LEDGER_MATCHED') {
    return 'bg-emerald-500';
  }
  if (eventType.includes('PENDING')) {
    return 'bg-amber-500';
  }
  return 'bg-slate-400';
}

interface PaymentTimelineProps {
  events: PaymentEventRecord[];
}

function PaymentTimeline({ events }: PaymentTimelineProps) {
  if (events.length === 0) return null;

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#3A3A3A] p-5 space-y-4">
      <div>
        <h3 className="font-bold text-slate-900 dark:text-white">
          Payment Timeline
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
          Full history of what happened to this payment.
        </p>
      </div>
      <div className="space-y-3">
        {events.map((event) => (
          <div key={event.id} className="flex gap-3">
            <div
              className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${eventTone(event.eventType)}`}
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
                {EVENT_LABELS[event.eventType] ?? event.eventType}
              </div>
              {event.reason && (
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                  {event.reason}
                </div>
              )}
              {event.receiptCode && (
                <div className="text-xs font-mono text-slate-400 dark:text-slate-500 mt-0.5">
                  {event.receiptCode}
                  {event.amountKes ? ` · KES ${event.amountKes}` : ''}
                </div>
              )}
              <div className="text-xs text-slate-400 dark:text-slate-500 mt-1">
                {new Date(event.createdAt).toLocaleString('en-KE', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

interface SmsVerificationCardProps {
  smsText: string;
  verifying: boolean;
  refreshing: boolean;
  isPendingVerification: boolean;
  claimedReceiptCode: string | null;
  syncError: string | null;
  errorMsg: string | null;
  onRefreshStatus: () => void;
  onSmsChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}

function MpesaSmsVerificationCardImpl({
  smsText,
  verifying,
  refreshing,
  isPendingVerification,
  claimedReceiptCode,
  syncError,
  errorMsg,
  onRefreshStatus,
  onSmsChange,
  onSubmit,
}: SmsVerificationCardProps) {
  return (
    <div className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-bold text-slate-900 dark:text-white">
            Paste M-Pesa Confirmation SMS
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Paste your M-Pesa confirmation message and verify immediately. You
            can also refresh status anytime until payment is confirmed.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          isLoading={refreshing}
          disabled={refreshing || verifying}
          onClick={onRefreshStatus}
          className="gap-1.5 rounded-xl shrink-0"
        >
          {!refreshing && <RefreshCw className="w-3.5 h-3.5" />}
          {refreshing ? 'Refreshing...' : 'Refresh Status'}
        </Button>
      </div>

      {isPendingVerification && (
        <div className="rounded-xl border border-[#29ABE2]/40 bg-[#E0F2FE]/60 dark:bg-[#2B2B2B] px-3.5 py-3 text-xs text-slate-800 dark:text-slate-100 flex items-start gap-2.5">
          <Clock className="w-4 h-4 text-[#1A8CC4] dark:text-[#29ABE2] shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold">
              Verification in progress — awaiting M-Pesa ledger reconciliation
            </p>
            <p className="text-slate-600 dark:text-slate-300">
              {claimedReceiptCode
                ? `Claimed code ${claimedReceiptCode} is locked to this booking. Status checks automatically until confirmed.`
                : 'Status checks automatically until the payment matches and is confirmed.'}
            </p>
          </div>
        </div>
      )}

      {syncError && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          {syncError}
        </div>
      )}

      <form onSubmit={onSubmit} className="space-y-4">
        <textarea
          rows={3}
          value={smsText}
          disabled={verifying}
          onChange={(e) => onSmsChange(e.target.value)}
          placeholder="Paste your M-Pesa confirmation SMS here..."
          className="w-full rounded-xl border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-[#2B2B2B] p-3 text-sm text-slate-900 dark:text-white focus:border-[#29ABE2] focus:outline-none resize-none disabled:opacity-60"
          required
        />

        {errorMsg && (
          <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 rounded-lg text-sm text-red-600 dark:text-red-400">
            {errorMsg}
          </div>
        )}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          isLoading={verifying}
          disabled={verifying || !smsText.trim()}
          className="w-full gap-2 py-3 bg-coddy-blue hover:bg-coddy-blue-hover text-white border-none font-bold rounded-xl"
        >
          {!verifying && <ShieldCheck className="w-5 h-5" />}
          {verifying
            ? 'Verifying Message...'
            : isPendingVerification
              ? 'Re-check or Update M-Pesa SMS'
              : 'Verify Payment & Proceed to Tickets'}
        </Button>
      </form>
    </div>
  );
}

const MpesaSmsVerificationCard = dynamic(
  () => Promise.resolve(MpesaSmsVerificationCardImpl),
  {
    ssr: false,
    loading: () => (
      <div className="bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 rounded-2xl p-5 h-48 animate-pulse" />
    ),
  },
);

export default function BookingPaymentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const bookingId = params?.id ?? '';
  const { language } = useLanguage();
  const isSw = language === 'sw';
  const localeTag = isSw ? 'sw-KE' : 'en-KE';

  const [booking, setBooking] = useState<BookingWithPayment | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [events, setEvents] = useState<PaymentEventRecord[]>([]);

  const [smsText, setSmsText] = useState('');
  const [claimedReceiptCode, setClaimedReceiptCode] = useState<string | null>(
    null,
  );
  const [verifying, setVerifying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [successMessage, setSuccessMessage] = useState(
    'Transaction & booking complete — proceed to your tickets page.',
  );

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyTimeoutRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(localeTag),
    [localeTag],
  );
  const formatKes = useCallback(
    (amount: number) => `KES ${numberFormatter.format(Math.max(0, amount))}`,
    [numberFormatter],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
    };
  }, []);

  const copyValue = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      if (copyTimeoutRef.current !== null) {
        window.clearTimeout(copyTimeoutRef.current);
      }
      copyTimeoutRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setCopiedField((prev) => (prev === key ? null : prev));
        }
      }, 2000);
    } catch {
      // Clipboard access denied or unavailable
    }
  }, []);

  const fetchPaymentEvents = useCallback(async () => {
    if (!bookingId) return;
    try {
      const list = await bookingsApi.getPaymentEvents(bookingId);
      if (mountedRef.current) setEvents(list);
    } catch {
      // Timeline is optional — don't fail the page if it 404s or errors
    }
  }, [bookingId]);

  const fetchLatestBooking = useCallback(
    async (mode: 'initial' | 'poll' | 'manual') => {
      if (!bookingId) return null;
      try {
        const latest = (
          mode === 'initial'
            ? await bookingsApi.getBookingById(bookingId)
            : await bookingsApi.refreshBookingStatus(bookingId)
        ) as BookingWithPayment;
        if (!mountedRef.current) return null;
        setBooking(latest);
        if (latest.claimedReceiptCode) {
          setClaimedReceiptCode(latest.claimedReceiptCode);
        }
        setError(null);
        setSyncError(null);
        return latest;
      } catch (err) {
        if (!mountedRef.current) return null;
        if (isUnauthorizedError(err)) {
          router.replace(
            `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
          );
          return null;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to sync booking status right now.';
        if (mode === 'initial') {
          setError(msg);
        } else {
          setSyncError(
            'Could not refresh booking status. You can still paste and verify your M-Pesa SMS.',
          );
        }
        return null;
      }
    },
    [bookingId, router],
  );

  useEffect(() => {
    setLoading(true);
    void Promise.all([fetchLatestBooking('initial'), fetchPaymentEvents()]).finally(() => {
      if (mountedRef.current) setLoading(false);
    });
  }, [fetchLatestBooking, fetchPaymentEvents]);

  const handleManualRefresh = useCallback(async () => {
    if (refreshing || verifying || success) return;
    setRefreshing(true);
    try {
      await Promise.all([fetchLatestBooking('manual'), fetchPaymentEvents()]);
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  }, [fetchLatestBooking, fetchPaymentEvents, refreshing, verifying, success]);

  useEffect(() => {
    if (success) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [success]);

  const holdDeadlineMs = useMemo(() => {
    const createdMs = booking?.createdAt
      ? new Date(booking.createdAt).getTime()
      : Date.now();
    const maxCapMs = Number.isNaN(createdMs)
      ? Date.now() + MAX_HOLD_MS
      : createdMs + MAX_HOLD_MS;
    if (booking?.expiresAt) {
      const expMs = new Date(booking.expiresAt).getTime();
      if (!Number.isNaN(expMs)) return Math.min(expMs, maxCapMs);
    }
    return maxCapMs;
  }, [booking?.createdAt, booking?.expiresAt]);

  const remainingMs = Math.max(0, holdDeadlineMs - nowMs);
  const isPendingVerification = booking?.status === 'PENDING_VERIFICATION';
  const isHoldExpired =
    !isPendingVerification &&
    (booking?.status === 'EXPIRED' ||
      booking?.status === 'CANCELLED' ||
      (booking?.status === 'PENDING' && remainingMs <= 0));

  // Poll while payment is unconfirmed and tab is visible; stop once confirmed
  useEffect(() => {
    if (!booking || success) return;
    if (booking.status === 'CONFIRMED') {
      setSuccess(true);
      const timer = window.setTimeout(() => {
        router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
      }, 1500);
      return () => window.clearTimeout(timer);
    }
    if (isHoldExpired || verifying) return;

    let intervalId: number | null = null;

    const pollOnce = async () => {
      if (document.visibilityState === 'hidden' || verifying) return;
      const updated = await fetchLatestBooking('poll');
      if (updated?.status === 'CONFIRMED') {
        if (intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
        setSuccess(true);
        window.setTimeout(() => {
          router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
        }, 1500);
      }
    };

    const startPolling = () => {
      if (intervalId === null) {
        intervalId = window.setInterval(pollOnce, POLL_INTERVAL_MS);
      }
    };

    const stopPolling = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void pollOnce();
        startPolling();
      } else {
        stopPolling();
      }
    };

    if (document.visibilityState === 'visible') {
      startPolling();
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    booking,
    bookingId,
    isHoldExpired,
    verifying,
    fetchLatestBooking,
    router,
    success,
  ]);

  const handleVerifySms = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!smsText.trim() || verifying || success) return;
    setVerifying(true);
    setErrorMsg(null);

    try {
      const res = await bookingsApi.verifyMpesaSms(bookingId, smsText);
      if (!mountedRef.current) return;

      if (res.receiptCode) {
        setClaimedReceiptCode(res.receiptCode);
      }

      if (res.status === 'PENDING_VERIFICATION') {
        setBooking((prev) =>
          prev
            ? {
                ...prev,
                status: 'PENDING_VERIFICATION',
                claimedReceiptCode: res.receiptCode ?? prev.claimedReceiptCode,
              }
            : prev,
        );
        toast.info(
          'Verification in progress',
          res.message ||
            'Receipt recorded. Waiting for M-Pesa ledger match before confirming tickets.',
        );
        void fetchPaymentEvents();
        return;
      }

      const nextMsg =
        res.message ||
        'Transaction & booking complete — proceed to your tickets page.';
      setSuccessMessage(nextMsg);
      setSuccess(true);
      toast.success('Transaction & booking complete', nextMsg);
      window.setTimeout(() => {
        router.push(
          res.redirectTo || `/tickets?bookingId=${encodeURIComponent(bookingId)}`,
        );
      }, 1500);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(err)) {
        router.replace(
          `/login?next=${encodeURIComponent(`/bookings/${bookingId}/pay`)}`,
        );
        return;
      }

      // Fix 1 + Fix 2 — 409 means the receipt is already claimed by another
      // booking (race condition the backend now handles cleanly). 400 means
      // the booking expired or was cancelled between renders.
      if (err instanceof BookingsApiError) {
        if (err.status === 409) {
          setErrorMsg(
            'This M-Pesa receipt has already been claimed by another booking. Use a different receipt or contact support.',
          );
          toast.error(
            'Receipt already claimed',
            'This M-Pesa receipt code belongs to another booking.',
          );
        } else if (err.status === 400) {
          setErrorMsg(err.message);
          // Refresh to show the current booking state (probably expired).
          void fetchLatestBooking('manual');
        } else {
          setErrorMsg(err.message);
        }
      } else {
        const message =
          err instanceof Error
            ? err.message
            : 'Failed to verify M-Pesa message. Please check the text and try again.';
        setErrorMsg(message);
      }
      // Refresh the event timeline to show what just happened
      void fetchPaymentEvents();
    } finally {
      if (mountedRef.current) setVerifying(false);
    }
  };

  const handleSmsChange = useCallback((value: string) => {
    setSmsText(value);
    setErrorMsg((prev) => (prev ? null : prev));
  }, []);

  const paymentInfo = useMemo(() => extractPaymentMethod(booking), [booking]);
  const safaricomSteps = useMemo(
    () => getSafaricomSteps(paymentInfo.type),
    [paymentInfo.type],
  );

  if (loading) {
    return (
      <AttendeePageShell maxWidthClass="max-w-2xl">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Loading payment instructions...
        </p>
      </AttendeePageShell>
    );
  }

  if (error || !booking) {
    return (
      <AttendeePageShell maxWidthClass="max-w-2xl">
        <div className="space-y-4">
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-600 dark:text-red-400">
            {error || 'Booking not found.'}
          </div>
          <div className="flex items-center gap-4">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleManualRefresh}
              isLoading={refreshing}
              className="gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </Button>
            <Link
              href="/events"
              className="text-sm font-semibold text-[#29ABE2] hover:text-[#1A8CC4]"
            >
              Back to events
            </Link>
          </div>
        </div>
      </AttendeePageShell>
    );
  }

  const backToEventHref = booking.event?.slug
    ? `/events/${encodeURIComponent(booking.event.slug)}`
    : '/events';

  if (success) {
    return (
      <AttendeePageShell maxWidthClass="max-w-md">
        <div className="py-8 flex justify-center items-center">
          <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-8 text-center space-y-4 w-full">
            <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/50 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
            </div>
            <h2 className="text-xl font-bold text-emerald-900 dark:text-emerald-100">
              Transaction &amp; Booking Complete
            </h2>
            <p className="text-sm text-emerald-700 dark:text-emerald-300">
              {successMessage}
            </p>
            <Loader2 className="w-6 h-6 animate-spin mx-auto text-emerald-600" />
          </div>
        </div>
      </AttendeePageShell>
    );
  }

  return (
    <AttendeePageShell maxWidthClass="max-w-2xl">
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#1A8CC4] dark:text-[#29ABE2]">
              Complete Ticket Payment
            </p>
            <h1 className="text-3xl font-bold text-slate-900 dark:text-white">
              {booking.event?.title || 'Event Ticket Payment'}
            </h1>
          </div>
          <Link
            href={backToEventHref}
            className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-[#29ABE2]"
          >
            Back to event
          </Link>
        </div>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#3A3A3A] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-700 pb-3.5">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Reservation Status
              </p>
              <span className="mt-1 inline-block rounded-full bg-slate-100 dark:bg-[#2B2B2B] px-3 py-1 text-xs font-semibold text-slate-800 dark:text-slate-100">
                {booking.status}
              </span>
            </div>

            <div className="text-right">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hold Countdown (5 min limit)
              </p>
              {isPendingVerification ? (
                <span className="mt-1 inline-block rounded-full bg-[#29ABE2]/15 px-3 py-1 text-xs font-bold text-[#1A8CC4] dark:text-[#29ABE2]">
                  Held for Verification
                </span>
              ) : isHoldExpired ? (
                <span className="mt-1 inline-block rounded-full bg-red-500/15 px-3 py-1 text-xs font-bold text-red-600 dark:text-red-400">
                  Expired · Hold Released
                </span>
              ) : (
                <span className="mt-1 inline-block font-mono text-lg font-bold text-amber-600 dark:text-amber-400">
                  {formatCountdown(remainingMs)}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 dark:bg-[#2B2B2B] p-3">
              <span className="text-slate-500 dark:text-slate-400 block">
                Tier
              </span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {booking.ticketTier.name}
              </span>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#2B2B2B] p-3">
              <span className="text-slate-500 dark:text-slate-400 block">
                Quantity
              </span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {booking.quantity}
              </span>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-[#2B2B2B] p-3 col-span-2 sm:col-span-1">
              <span className="text-slate-500 dark:text-slate-400 block">
                Total Amount
              </span>
              <span className="font-bold text-sm text-slate-900 dark:text-white">
                {formatKes(booking.totalAmountKes)}
              </span>
            </div>
          </div>

          {isHoldExpired ? (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 space-y-3 text-xs text-red-700 dark:text-red-300">
              <p className="font-semibold text-sm">
                Your 5-minute reservation expired and the held ticket capacity
                has been released.
              </p>
              <Link href={backToEventHref} className="inline-block">
                <Button
                  variant="primary"
                  size="sm"
                  className="bg-coddy-blue hover:bg-coddy-blue-hover text-white border-none rounded-full px-5 py-2 text-xs"
                >
                  Reserve Again
                </Button>
              </Link>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="rounded-xl border border-[#29ABE2]/40 bg-[#E0F2FE]/50 dark:bg-[#2B2B2B] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Pay via {paymentInfo.type}
                  </h2>
                  {paymentInfo.displayLabel && (
                    <span className="rounded-full bg-[#29ABE2]/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#1A8CC4] dark:text-[#29ABE2]">
                      {paymentInfo.displayLabel}
                    </span>
                  )}
                </div>

                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between rounded-lg bg-white dark:bg-[#3A3A3A] px-3 py-2 border border-slate-200 dark:border-slate-700">
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                        {paymentInfo.type === 'PAYBILL'
                          ? 'Paybill Business Number'
                          : paymentInfo.type === 'TILL'
                            ? 'Till Number'
                            : 'Phone Number'}
                      </span>
                      <span className="font-mono text-sm font-bold text-slate-900 dark:text-white">
                        {paymentInfo.numberOrCode}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        copyValue('target', paymentInfo.numberOrCode)
                      }
                      className="rounded-md px-2.5 py-1 h-auto text-[11px] font-semibold"
                    >
                      {copiedField === 'target' ? 'Copied' : 'Copy'}
                    </Button>
                  </div>

                  {paymentInfo.type === 'PAYBILL' &&
                    paymentInfo.accountNumber && (
                      <div className="flex items-center justify-between rounded-lg bg-white dark:bg-[#3A3A3A] px-3 py-2 border border-slate-200 dark:border-slate-700">
                        <div>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                            Account Number
                          </span>
                          <span className="font-mono text-sm font-bold text-[#1A8CC4] dark:text-[#29ABE2]">
                            {paymentInfo.accountNumber}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            copyValue(
                              'account',
                              paymentInfo.accountNumber || '',
                            )
                          }
                          className="rounded-md px-2.5 py-1 h-auto text-[11px] font-semibold"
                        >
                          {copiedField === 'account' ? 'Copied' : 'Copy'}
                        </Button>
                      </div>
                    )}

                  <div className="flex items-center justify-between rounded-lg bg-white dark:bg-[#3A3A3A] px-3 py-2 border border-slate-200 dark:border-slate-700">
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                        Amount (KES)
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {booking.totalAmountKes}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        copyValue('amount', String(booking.totalAmountKes))
                      }
                      className="rounded-md px-2.5 py-1 h-auto text-[11px] font-semibold"
                    >
                      {copiedField === 'amount' ? 'Copied' : 'Copy'}
                    </Button>
                  </div>
                </div>

                <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-300 pt-1">
                  {safaricomSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>

              <MpesaSmsVerificationCard
                smsText={smsText}
                verifying={verifying}
                refreshing={refreshing}
                isPendingVerification={isPendingVerification}
                claimedReceiptCode={claimedReceiptCode}
                syncError={syncError}
                errorMsg={errorMsg}
                onRefreshStatus={handleManualRefresh}
                onSmsChange={handleSmsChange}
                onSubmit={handleVerifySms}
              />
            </div>
          )}
        </section>

        {/* Fix 8 — payment timeline */}
        <PaymentTimeline events={events} />
      </div>
    </AttendeePageShell>
  );
}