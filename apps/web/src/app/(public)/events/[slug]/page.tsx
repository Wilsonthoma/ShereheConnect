'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  bookingsApi,
  BookingsApiError,
  type BookingRecord,
} from '@/lib/bookingsApi';
import { getToken } from '@/lib/auth';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button, FullPageLoader } from '@/components/ui';
import {
  ACTIVE_BOOKING_STATUSES,
  API_BASE_URL,
  calculateTierSubtotalKes,
  getAvailableCount,
  getEffectivePricingMode,
  getOccupantsPerUnit,
  isDuplicateBookingError,
  pickInitialTierId,
  resolveLabel,
  type AttendanceMode,
  type EventDetail,
  type OverviewTab,
  type SubgroupOption,
  type TranslateFn,
} from '@/lib/eventDetailHelpers';

const EventOverviewSection = dynamic(
  () => import('@/components/events/EventOverviewSection'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#3A3A3A] p-5 h-44 animate-pulse" />
    ),
  },
);

const TicketBookingPanel = dynamic(
  () => import('@/components/events/TicketBookingPanel'),
  {
    ssr: false,
    loading: () => (
      <div className="w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#3A3A3A] p-5 h-80 animate-pulse" />
    ),
  },
);

function parseJsonSafe(raw: string): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object'
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

const RESUME_PAYMENT_STATUSES = new Set<string>([
  'PENDING',
  'PENDING_VERIFICATION',
  'EXPIRED',
  'FAILED',
]);

const VERIFICATION_WINDOW_MS = 60_000;

export default function EventDetailPage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const slug = params?.slug ?? '';
  const { t, language } = useLanguage();

  const isSw = language === 'sw';
  const localeTag = isSw ? 'sw-KE' : 'en-KE';

  const tRef = useRef(t);
  const isSwRef = useRef(isSw);
  useEffect(() => {
    tRef.current = t;
    isSwRef.current = isSw;
  }, [t, isSw]);

  const tr = useCallback<TranslateFn>(
    (key, interpParams) => resolveLabel(t, isSw, key, interpParams),
    [t, isSw],
  );

  const numberFormatter = useMemo(
    () => new Intl.NumberFormat(localeTag),
    [localeTag],
  );

  const dateTimeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(localeTag, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
    [localeTag],
  );

  const formatKes = useCallback(
    (amount: number): string => {
      if (amount === 0) return tr('common.free');
      return `KES ${numberFormatter.format(amount)}`;
    },
    [numberFormatter, tr],
  );

  const formatDateTime = useCallback(
    (iso?: string | null): string => {
      if (!iso) return tr('common.tba');
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return iso;
      return dateTimeFormatter.format(date);
    },
    [dateTimeFormatter, tr],
  );

  const formatGroupCategoryLabel = useCallback(
    (category?: string | null): string => {
      switch (category) {
        case 'FAMILY':
          return tr('common.group.family');
        case 'COUPLE':
          return tr('common.group.couple');
        case 'FRIENDS':
          return tr('common.group.friends');
        case 'TABLE':
          return tr('common.group.table');
        default:
          return category || tr('common.group.bundle');
      }
    },
    [tr],
  );

  const [event, setEvent] = useState<EventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeOverviewTab, setActiveOverviewTab] =
    useState<OverviewTab>('OVERVIEW');

  const [existingBooking, setExistingBooking] = useState<BookingRecord | null>(
    null,
  );
  const [releasingBooking, setReleasingBooking] = useState(false);

  const [attendanceMode, setAttendanceMode] =
    useState<AttendanceMode>('INDIVIDUAL');
  const [selectedSubgroupKey, setSelectedSubgroupKey] = useState<string>('');
  const [selectedTierId, setSelectedTierId] = useState<string>('');
  const [quantity, setQuantity] = useState<number>(1);
  const [submitting, setSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState<string | null>(null);

  const tiers = useMemo(() => event?.ticketTiers ?? [], [event]);
  const individualTiers = useMemo(
    () => tiers.filter((tier) => !tier.isGroupSubgroup),
    [tiers],
  );
  const groupTiers = useMemo(
    () => tiers.filter((tier) => Boolean(tier.isGroupSubgroup)),
    [tiers],
  );

  const subgroupOptions = useMemo<SubgroupOption[]>(() => {
    return groupTiers.map((tier) => {
      const categoryLabel = tier.groupCategory
        ? formatGroupCategoryLabel(String(tier.groupCategory).toUpperCase())
        : tier.name;
      const label =
        tier.groupCategory && tier.name && tier.name !== categoryLabel
          ? `${categoryLabel} - ${tier.name}`
          : categoryLabel;

      return {
        key: tier.id,
        label,
        tierId: tier.id,
        category: tier.groupCategory,
        occupantsPerUnit: getOccupantsPerUnit(tier),
        pricingMode: getEffectivePricingMode(tier),
        priceKes: tier.priceKes,
        availableCount: getAvailableCount(tier),
        isActive: tier.isActive !== false,
      };
    });
  }, [groupTiers, formatGroupCategoryLabel]);

  const visibleTiers = useMemo(() => {
    if (attendanceMode === 'GROUP') {
      if (!selectedSubgroupKey) return groupTiers;
      return groupTiers.filter((tier) => tier.id === selectedSubgroupKey);
    }
    return individualTiers;
  }, [attendanceMode, selectedSubgroupKey, groupTiers, individualTiers]);

  const applyModeSelection = useCallback(
    (
      mode: AttendanceMode,
      preferredSubgroupKey = '',
      soloPool = individualTiers,
      subgroupsPool = subgroupOptions,
    ) => {
      setAttendanceMode(mode);
      setQuantity(1);
      setBookingError(null);

      if (mode === 'GROUP') {
        const activeSubgroup =
          subgroupsPool.find(
            (opt) =>
              opt.key === preferredSubgroupKey &&
              opt.isActive &&
              opt.availableCount > 0,
          ) ??
          subgroupsPool.find((opt) => opt.isActive && opt.availableCount > 0) ??
          subgroupsPool[0];

        if (activeSubgroup) {
          setSelectedSubgroupKey(activeSubgroup.key);
          setSelectedTierId(activeSubgroup.tierId);
        } else {
          setSelectedSubgroupKey('');
          setSelectedTierId('');
        }
      } else {
        setSelectedTierId(pickInitialTierId(soloPool));
      }
    },
    [individualTiers, subgroupOptions],
  );

  useEffect(() => {
    if (!slug) return;
    let active = true;
    const controller = new AbortController();

    async function loadEvent() {
      setLoading(true);
      setError(null);
      setExistingBooking(null);
      setBookingError(null);
      setQuantity(1);

      try {
        const res = await fetch(
          `${API_BASE_URL}/events/${encodeURIComponent(slug)}`,
          {
            credentials: 'include',
            signal: controller.signal,
          },
        );
        const text = await res.text();
        const data = parseJsonSafe(text);

        if (!res.ok) {
          const serverMessage =
            typeof data?.message === 'string' ? data.message : null;
          throw new Error(
            serverMessage ||
              resolveLabel(tRef.current, isSwRef.current, 'evt.detail.fetchFailed', {
                status: res.status,
              }),
          );
        }

        if (!active || controller.signal.aborted) return;

        const loadedEvent = (data?.event ?? data) as EventDetail | null;
        if (!loadedEvent?.id) {
          throw new Error(
            resolveLabel(tRef.current, isSwRef.current, 'evt.detail.loadError'),
          );
        }

        setEvent(loadedEvent);

        const loadedTiers = loadedEvent.ticketTiers ?? [];
        const soloTiers = loadedTiers.filter((item) => !item.isGroupSubgroup);
        const grpTiers = loadedTiers.filter((item) =>
          Boolean(item.isGroupSubgroup),
        );

        setAttendanceMode('INDIVIDUAL');
        setSelectedSubgroupKey(pickInitialTierId(grpTiers));
        setSelectedTierId(pickInitialTierId(soloTiers));

        const token = getToken();
        if (token && bookingsApi.listMyBookings) {
          try {
            const myBookingsRes = await bookingsApi.listMyBookings();
            if (!active || controller.signal.aborted) return;

            const list: BookingRecord[] = Array.isArray(myBookingsRes)
              ? myBookingsRes
              : Array.isArray(
                    (myBookingsRes as { items?: BookingRecord[] })?.items,
                  )
                ? (myBookingsRes as { items: BookingRecord[] }).items
                : [];

            const matchesForEvent = list.filter(
              (b) => b.event?.id === loadedEvent.id,
            );

            const blocking = matchesForEvent.find((b) =>
              ACTIVE_BOOKING_STATUSES.has(String(b.status).toUpperCase()),
            );
            if (blocking) {
              setExistingBooking(blocking);
            } else {
              const resumable = matchesForEvent
                .filter((b) =>
                  RESUME_PAYMENT_STATUSES.has(String(b.status).toUpperCase()),
                )
                .sort(
                  (a, b) =>
                    new Date(b.createdAt).getTime() -
                    new Date(a.createdAt).getTime(),
                )[0];
              if (resumable) {
                setExistingBooking(resumable);
              }
            }
          } catch {
            // Non-blocking; backend enforces duplicate booking constraints
          }
        }
      } catch (err) {
        if (
          !active ||
          controller.signal.aborted ||
          (err as Error)?.name === 'AbortError'
        ) {
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : resolveLabel(tRef.current, isSwRef.current, 'evt.detail.loadError'),
        );
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void loadEvent();
    return () => {
      active = false;
      controller.abort();
    };
  }, [slug]);

  const selectedTier = useMemo(
    () => visibleTiers.find((item) => item.id === selectedTierId) ?? null,
    [visibleTiers, selectedTierId],
  );

  const maxSelectable = useMemo(() => {
    if (!selectedTier) return 1;
    return Math.min(50, Math.max(1, getAvailableCount(selectedTier)));
  }, [selectedTier]);

  useEffect(() => {
    if (quantity > maxSelectable) {
      setQuantity(maxSelectable);
    }
  }, [maxSelectable, quantity]);

  const estimatedOccupants = useMemo(() => {
    if (!selectedTier) return quantity;
    return selectedTier.isGroupSubgroup
      ? getOccupantsPerUnit(selectedTier) * quantity
      : quantity;
  }, [selectedTier, quantity]);

  const totalKes = useMemo(() => {
    if (!selectedTier) return 0;
    return calculateTierSubtotalKes(selectedTier, quantity);
  }, [selectedTier, quantity]);

  const resumeAction = useMemo(() => {
    if (!existingBooking) return null;
    const status = String(existingBooking.status).toUpperCase();
    const href = `/bookings/${encodeURIComponent(existingBooking.id)}/pay`;

    const isTimedOutVerification =
      status === 'PENDING_VERIFICATION' &&
      (() => {
        const anchor = new Date(
          existingBooking.updatedAt || existingBooking.createdAt,
        ).getTime();
        return (
          Number.isFinite(anchor) && Date.now() - anchor > VERIFICATION_WINDOW_MS
        );
      })();

    if (status === 'PENDING_VERIFICATION') {
      return {
        href,
        label: isTimedOutVerification ? 'Re-Paste M-Pesa SMS' : 'View Verification',
        tone: isTimedOutVerification ? ('red' as const) : ('amber' as const),
        hint: isTimedOutVerification
          ? 'Verification timed out after 60s. Release this hold to start afresh, or open payment to re-paste.'
          : 'We are checking your M-Pesa message. Open to see live status.',
        canRelease: isTimedOutVerification,
      };
    }
    if (status === 'EXPIRED') {
      return {
        href,
        label: 'Verify Payment (Hold Expired)',
        tone: 'red' as const,
        hint: 'Your hold expired. Release to start afresh, or verify your M-Pesa SMS if you already paid.',
        canRelease: true,
      };
    }
    if (status === 'FAILED') {
      return {
        href,
        label: 'Retry Payment Verification',
        tone: 'red' as const,
        hint: 'The M-Pesa message could not be verified. Release to start afresh or try again.',
        canRelease: true,
      };
    }
    if (status === 'PENDING') {
      return {
        href,
        label: 'Complete Payment',
        tone: 'blue' as const,
        hint: 'Your booking is awaiting payment. Complete it to get your tickets.',
        canRelease: false,
      };
    }
    return null;
  }, [existingBooking]);

  async function handleReleaseExistingBooking() {
    if (!existingBooking || releasingBooking) return;
    setReleasingBooking(true);
    setBookingError(null);
    try {
      await bookingsApi.cancelBooking(existingBooking.id, {
        reason: 'Released expired or timed-out hold to start afresh',
      });
      setExistingBooking(null);
    } catch (err) {
      if (
        err instanceof BookingsApiError &&
        (err.status === 400 || err.status === 404 || err.status === 409)
      ) {
        setExistingBooking(null);
      } else {
        setBookingError(
          err instanceof Error
            ? err.message
            : 'Unable to release this reservation right now.',
        );
      }
    } finally {
      setReleasingBooking(false);
    }
  }

  async function handleBookTickets(e: FormEvent) {
    e.preventDefault();
    if (!event || !selectedTier || submitting) return;

    if (existingBooking) {
      setBookingError(
        tr('evt.detail.existingBookingNotice', {
          ref: existingBooking.bookingReference,
        }),
      );
      return;
    }

    setSubmitting(true);
    setBookingError(null);

    try {
      const booking: BookingRecord = await bookingsApi.createBooking({
        eventId: event.id,
        ticketTierId: selectedTier.id,
        quantity,
      });

      if (booking.status === 'CONFIRMED' && totalKes === 0) {
        router.push(`/tickets?bookingId=${encodeURIComponent(booking.id)}`);
        return;
      }

      router.push(`/bookings/${encodeURIComponent(booking.id)}/pay`);
    } catch (err) {
      const status =
        (err as { status?: number; statusCode?: number })?.status ??
        (err as { statusCode?: number })?.statusCode;
      const message =
        err instanceof Error ? err.message : tr('evt.detail.createFailed');

      if (
        status === 401 ||
        message.toLowerCase().includes('unauthorized') ||
        message.includes('401')
      ) {
        router.push(`/login?next=${encodeURIComponent(`/events/${slug}`)}`);
        return;
      }

      setBookingError(
        isDuplicateBookingError(message)
          ? tr('evt.detail.duplicateBookingError')
          : message,
      );
      setSubmitting(false);
    }
  }

  if (loading) {
    return <FullPageLoader message={tr('evt.detail.loading')} />;
  }

  if (error || !event) {
    return (
      <main className="min-h-screen bg-slate-50 dark:bg-[#2B2B2B] py-10 space-y-4 transition-colors">
        <div className="container-fluid space-y-4">
          <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm font-normal text-red-600 dark:text-red-400">
            {error || tr('evt.notFound')}
          </div>
          <Link
            href="/events"
            className="inline-block text-sm font-normal text-[#29ABE2] hover:text-[#1A8CC4]"
          >
            {tr('evt.browse')}
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#2B2B2B] transition-colors">
      <div className="container-fluid py-8 grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
        <section className="lg:col-span-2 w-full space-y-6">
          {event.coverImageUrl && (
            <div className="max-w-xl mx-auto overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#3A3A3A]">
              <img
                src={event.coverImageUrl}
                alt={event.title}
                loading="eager"
                decoding="async"
                className="w-full max-h-80 object-cover"
              />
            </div>
          )}

          <EventOverviewSection
            event={event}
            activeTab={activeOverviewTab}
            onSelectTab={setActiveOverviewTab}
            tr={tr}
            formatDateTime={formatDateTime}
          />
        </section>

        <aside className="lg:col-span-1 w-full space-y-4">
          {resumeAction && (
            <section
              className={`w-full rounded-2xl border p-4 space-y-3 ${
                resumeAction.tone === 'amber'
                  ? 'border-amber-400/60 bg-amber-50 dark:bg-amber-950/20'
                  : resumeAction.tone === 'red'
                    ? 'border-red-400/60 bg-red-50 dark:bg-red-950/20'
                    : 'border-[#29ABE2]/50 bg-[#E0F2FE]/70 dark:bg-[#29ABE2]/15'
              }`}
            >
              <div className="space-y-1">
                <p
                  className={`text-sm font-bold ${
                    resumeAction.tone === 'amber'
                      ? 'text-amber-800 dark:text-amber-200'
                      : resumeAction.tone === 'red'
                        ? 'text-red-800 dark:text-red-200'
                        : 'text-[#1A8CC4] dark:text-[#29ABE2]'
                  }`}
                >
                  You already have a booking for this event
                </p>
                <p
                  className={`text-xs ${
                    resumeAction.tone === 'amber'
                      ? 'text-amber-700 dark:text-amber-300'
                      : resumeAction.tone === 'red'
                        ? 'text-red-700 dark:text-red-300'
                        : 'text-[#1A8CC4] dark:text-[#29ABE2]'
                  }`}
                >
                  {resumeAction.hint}
                </p>
                <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                  {existingBooking?.bookingReference}
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Link
                  href={resumeAction.href}
                  className={`inline-flex items-center justify-center w-full rounded-full px-5 py-2.5 text-sm font-bold text-white transition-colors ${
                    resumeAction.tone === 'amber'
                      ? 'bg-amber-500 hover:bg-amber-600'
                      : resumeAction.tone === 'red'
                        ? 'bg-red-500 hover:bg-red-600'
                        : 'bg-coddy-blue hover:bg-coddy-blue-hover'
                  }`}
                >
                  {resumeAction.label}
                </Link>
                {resumeAction.canRelease && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    isLoading={releasingBooking}
                    disabled={releasingBooking || submitting}
                    onClick={handleReleaseExistingBooking}
                    className="w-full rounded-full"
                  >
                    {releasingBooking ? 'Releasing…' : 'Release & Start Afresh'}
                  </Button>
                )}
              </div>
            </section>
          )}

          <TicketBookingPanel
            tiers={tiers}
            individualTiers={individualTiers}
            groupTiers={groupTiers}
            subgroupOptions={subgroupOptions}
            selectedSubgroupKey={selectedSubgroupKey}
            visibleTiers={visibleTiers}
            attendanceMode={attendanceMode}
            selectedTier={selectedTier}
            quantity={quantity}
            maxSelectable={maxSelectable}
            estimatedOccupants={estimatedOccupants}
            totalKes={totalKes}
            existingBooking={existingBooking}
            submitting={submitting}
            bookingError={bookingError}
            tr={tr}
            formatKes={formatKes}
            formatGroupCategoryLabel={formatGroupCategoryLabel}
            onSelectAttendanceMode={(mode) => applyModeSelection(mode)}
            onSelectSingleSubgroup={(opt) =>
              applyModeSelection('GROUP', opt.key)
            }
            onSelectTierId={setSelectedTierId}
            onChangeQuantity={setQuantity}
            onClearBookingError={() => setBookingError(null)}
            onSubmit={handleBookTickets}
          />
        </aside>
      </div>
    </main>
  );
}