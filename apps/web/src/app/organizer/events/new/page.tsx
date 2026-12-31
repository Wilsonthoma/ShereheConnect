'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  Clock,
  ShieldAlert,
  ArrowRight,
  MapPin,
  Copy,
  Check,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import {
  organizerEventsApi,
  type CreateEventPayload,
  type TicketTier,
} from '@/lib/eventsApi';
import { organizerApi } from '@/lib/organizerApi';
import { getToken } from '@/lib/auth';
import { toast } from '@/lib/toast';
import { Button, FullPageLoader } from '@/components/ui';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import {
  resolveLabel,
  type GeoCoords,
  type TranslateFn,
} from '@/lib/eventDetailHelpers';

const ImageUploader = dynamic(
  () =>
    import('@/components/ui/ImageUploader').then((m) => m.ImageUploader),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-32 w-full max-w-md items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-sm text-slate-500 dark:border-slate-600">
        Loading image upload...
      </div>
    ),
  },
);

const OrganizerLocationPicker = dynamic(
  () => import('@/components/events/OrganizerLocationPicker'),
  {
    ssr: false,
    loading: () => (
      <div className="h-72 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 animate-pulse" />
    ),
  },
);

const CATEGORIES = [
  'FESTIVAL', 'CONFERENCE', 'ENTERTAINMENT', 'SPORTS',
  'ARTS', 'COMMUNITY', 'EDUCATION', 'BUSINESS',
];

const FEATURE_OPTIONS = [
  { id: 'general', label: 'General Admission' },
  { id: 'standard', label: 'Standard Entry' },
  { id: 'vip', label: 'VIP Access' },
  { id: 'wifi', label: 'Free Wi-Fi' },
  { id: 'parking', label: 'Parking Available' },
  { id: 'drinks', label: 'Drinks Included' },
  { id: 'food', label: 'Food Available' },
  { id: 'accommodation', label: 'Accommodation Available' },
];

const GROUP_CATEGORIES = ['FAMILY', 'COUPLE', 'FRIENDS', 'TABLE'] as const;

type TierForm = TicketTier & {
  isGroupSubgroup?: boolean;
  groupCategory?: string;
  occupantsPerUnit?: number;
  pricingMode?: 'PER_OCCUPANT' | 'BUNDLE_FIXED';
};

interface NominatimReverseResponse {
  display_name?: string;
  name?: string;
  address?: {
    amenity?: string;
    building?: string;
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    city?: string;
    town?: string;
    county?: string;
  };
}

function toSafeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatPlaceName(
  data: NominatimReverseResponse,
  fallbackVenue?: string,
  fallbackCounty?: string,
): string {
  const addr = data.address;
  const primary =
    data.name ||
    addr?.amenity ||
    addr?.building ||
    addr?.road ||
    addr?.neighbourhood ||
    addr?.suburb;
  const area = addr?.city || addr?.town || addr?.county || fallbackCounty;

  if (primary && area && !primary.toLowerCase().includes(area.toLowerCase())) {
    return `${primary}, ${area}`;
  }
  if (primary) return primary;
  if (data.display_name) {
    return data.display_name.split(',').slice(0, 3).map((s) => s.trim()).join(', ');
  }
  return fallbackVenue?.trim() || fallbackCounty?.trim() || 'Pinned area';
}

function validateSchedule(startsAt: string, endsAt: string): Record<string, string> {
  const e: Record<string, string> = {};
  const nowMs = Date.now();
  const startMs = startsAt ? new Date(startsAt).getTime() : NaN;
  const endMs = endsAt ? new Date(endsAt).getTime() : NaN;

  if (!startsAt || Number.isNaN(startMs)) e.startsAt = 'Start date is required';
  else if (startMs < nowMs - 60_000) e.startsAt = 'Event start date cannot be in the past';

  if (!endsAt || Number.isNaN(endMs)) e.endsAt = 'End date is required';
  else if (endMs < nowMs - 60_000) e.endsAt = 'Event end date cannot be in the past';
  else if (!Number.isNaN(startMs) && endMs <= startMs) e.endsAt = 'End date must be after the start date';

  return e;
}

function validateTiers(tiers: TierForm[]): string | null {
  if (tiers.length === 0) return 'At least one tier required';
  if (tiers.some((t) => !t.name.trim())) return 'All tiers must have a name';
  if (tiers.some((t) => toSafeNumber(t.quantityTotal, 0) <= 0)) return 'Quantity must be > 0';
  return null;
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
      <div>
        <p className="font-bold text-sm text-slate-800 dark:text-slate-100">{label}</p>
        {description && <p className="text-xs text-slate-500 mt-0.5">{description}</p>}
      </div>
      <label className="relative inline-flex items-center cursor-pointer shrink-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="sr-only peer"
        />
        <div className="w-11 h-6 bg-slate-200 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gold" />
      </label>
    </div>
  );
}

export default function CreateEventPage() {
  const router = useRouter();
  const { t, language } = useLanguage();
  const isSw = language === 'sw';
  const tr = useCallback<TranslateFn>(
    (key, interpParams) => resolveLabel(t, isSw, key, interpParams),
    [t, isSw],
  );

  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(1);
  const [copiedPin, setCopiedPin] = useState(false);

  const [gateLoading, setGateLoading] = useState(true);
  const [isAllowed, setIsAllowed] = useState(false);
  const [kycStatus, setKycStatus] = useState<string | null>(null);
  const [gateError, setGateError] = useState<string | null>(null);

  const [pinnedCoords, setPinnedCoords] = useState<GeoCoords | null>(null);
  const [pinnedPlaceName, setPinnedPlaceName] = useState<string | null>(null);
  const [resolvingPlace, setResolvingPlace] = useState(false);

  const [form, setForm] = useState({
    title: '',
    description: '',
    categoryId: 'FESTIVAL',
    coverImageUrl: '',
    venueName: '',
    county: '',
    startsAt: '',
    endsAt: '',
    maxAttendees: '',
    totalTicketsAvailable: '',
    allowGroupBookings: false,
    isFeatured: false,
    eventFeatures: [] as string[],
    ticketTiers: [
      {
        name: 'Regular',
        priceKes: 0,
        quantityTotal: 50,
        isGroupSubgroup: false,
        groupCategory: 'FRIENDS',
        occupantsPerUnit: 1,
        pricingMode: 'PER_OCCUPANT',
      },
    ] as TierForm[],
  });

  const [errors, setErrors] = useState<Record<string, string>>({});

  const minDateTimeValue = useMemo(() => toLocalInput(new Date()), [step, form.startsAt]);

  useEffect(() => {
    organizerApi
      .getVerificationStatus()
      .then(({ kycStatus: status }) => {
        setKycStatus(status);
        if (status === 'VERIFIED') setIsAllowed(true);
      })
      .catch((error: unknown) => {
        setGateError(
          error instanceof Error
            ? error.message
            : 'Could not check organizer verification status.',
        );
      })
      .finally(() => setGateLoading(false));
  }, []);

  useEffect(() => {
    if (!pinnedCoords) {
      setPinnedPlaceName(null);
      setResolvingPlace(false);
      return;
    }

    const controller = new AbortController();
    setResolvingPlace(true);

    const url = new URL('https://nominatim.openstreetmap.org/reverse');
    url.searchParams.set('lat', String(pinnedCoords.lat));
    url.searchParams.set('lon', String(pinnedCoords.lng));
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('addressdetails', '1');

    fetch(url.toString(), {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? (res.json() as Promise<NominatimReverseResponse>) : Promise.reject()))
      .then((data) => setPinnedPlaceName(formatPlaceName(data, form.venueName, form.county)))
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setPinnedPlaceName(form.venueName.trim() || form.county.trim() || 'Pinned area');
      })
      .finally(() => {
        if (!controller.signal.aborted) setResolvingPlace(false);
      });

    return () => controller.abort();
  }, [pinnedCoords, form.venueName, form.county]);

  const updateForm = (field: string, value: unknown) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: '' }));
  };

  const handleLocationChange = useCallback((coords: GeoCoords) => {
    setPinnedCoords(coords);
    setCopiedPin(false);
    setErrors((prev) => ({ ...prev, location: '', venueName: '' }));
  }, []);

  const handleCopyPlace = async () => {
    const label = pinnedPlaceName || form.venueName.trim() || 'Pinned area';
    try {
      await navigator.clipboard.writeText(label);
      setCopiedPin(true);
      toast.success('Copied location', label);
      setTimeout(() => setCopiedPin(false), 2000);
    } catch {
      toast.error('Copy failed', 'Could not copy location name.');
    }
  };

  const toggleFeature = (id: string) =>
    setForm((prev) => ({
      ...prev,
      eventFeatures: prev.eventFeatures.includes(id)
        ? prev.eventFeatures.filter((f) => f !== id)
        : [...prev.eventFeatures, id],
    }));

  const updateTier = <K extends keyof TierForm>(index: number, field: K, value: TierForm[K]) => {
    setForm((prev) => ({
      ...prev,
      ticketTiers: prev.ticketTiers.map((t, i) => (i === index ? { ...t, [field]: value } : t)),
    }));
    setErrors((prev) => ({ ...prev, ticketTiers: '' }));
  };

  const addTier = () => {
    setForm((prev) => ({
      ...prev,
      ticketTiers: [
        ...prev.ticketTiers,
        {
          name: '',
          priceKes: 0,
          quantityTotal: 50,
          isGroupSubgroup: false,
          groupCategory: 'FRIENDS',
          occupantsPerUnit: 1,
          pricingMode: 'PER_OCCUPANT',
        },
      ],
    }));
    setErrors((prev) => ({ ...prev, ticketTiers: '' }));
  };

  const addGroupCategoryTier = (category: string) => {
    const occupants = category === 'COUPLE' ? 2 : category === 'TABLE' ? 6 : 4;
    setForm((prev) => ({
      ...prev,
      allowGroupBookings: true,
      ticketTiers: [
        ...prev.ticketTiers,
        {
          name: `${category.charAt(0) + category.slice(1).toLowerCase()} Package`,
          priceKes: 0,
          quantityTotal: 10,
          isGroupSubgroup: true,
          groupCategory: category,
          occupantsPerUnit: occupants,
          pricingMode: 'BUNDLE_FIXED',
        },
      ],
    }));
    setErrors((prev) => ({ ...prev, ticketTiers: '' }));
  };

  const validateStep = (s: number): Record<string, string> => {
    const e: Record<string, string> = {};
    if (s === 1) {
      if (!form.title.trim()) e.title = 'Title is required';
      if (!form.description.trim()) e.description = 'Description is required';
      if (!form.coverImageUrl) e.coverImageUrl = 'Cover image is required';
    }
    if (s === 2) {
      if (!form.venueName.trim()) e.venueName = 'Venue name is required';
      if (!pinnedCoords) e.location = 'Please pin the event location on the map';
      Object.assign(e, validateSchedule(form.startsAt, form.endsAt));
    }
    if (s === 3) {
      const tierErr = validateTiers(form.ticketTiers);
      if (tierErr) e.ticketTiers = tierErr;
    }
    return e;
  };

  const handleContinue = () => {
    const e = validateStep(step);
    setErrors(e);
    if (Object.keys(e).length > 0) return toast.error('Missing details', Object.values(e)[0]);
    setStep((s) => s + 1);
  };

  const handleSave = async () => {
    const e = { ...validateStep(2), ...validateStep(3) };
    setErrors(e);
    if (Object.keys(e).length > 0) return toast.error('Invalid form', Object.values(e)[0]);

    const token = getToken();
    if (!token) {
      toast.error('Session expired', 'Please log in.');
      return router.replace(`/login?next=${encodeURIComponent('/organizer/events/new')}`);
    }

    setSaving(true);
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim(),
        categoryId: form.categoryId,
        coverImageUrl: form.coverImageUrl,
        venueName: form.venueName.trim(),
        address: pinnedPlaceName || form.venueName.trim(),
        county: form.county.trim() || 'Nairobi',
        latitude: Number(pinnedCoords!.lat.toFixed(6)),
        longitude: Number(pinnedCoords!.lng.toFixed(6)),
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        maxAttendees: form.maxAttendees ? parseInt(form.maxAttendees, 10) : undefined,
        totalTicketsAvailable: form.totalTicketsAvailable
          ? parseInt(form.totalTicketsAvailable, 10)
          : undefined,
        allowGroupBookings: form.allowGroupBookings,
        isFeatured: form.isFeatured,
        eventFeatures: form.eventFeatures,
        ticketTiers: form.ticketTiers.map((t, i) => {
          const isGroup = Boolean(form.allowGroupBookings && t.isGroupSubgroup);
          const occupants = isGroup ? Math.max(1, toSafeNumber(t.occupantsPerUnit, 1)) : 1;
          return {
            name: t.name.trim(),
            priceKes: Math.max(0, toSafeNumber(t.priceKes, 0)),
            quantityTotal: Math.max(1, toSafeNumber(t.quantityTotal, 1)),
            isGroupSubgroup: isGroup,
            groupCategory: isGroup ? t.groupCategory || 'FRIENDS' : null,
            occupantsPerUnit: occupants,
            pricingMode: isGroup ? t.pricingMode || 'BUNDLE_FIXED' : 'PER_OCCUPANT',
            sortOrder: i,
            isActive: true,
          };
        }),
      } satisfies CreateEventPayload;

      const event = await organizerEventsApi.create(token, payload);
      toast.success('Event created!', 'Redirecting...');
      router.push(`/organizer/events/${event.id}`);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      toast.error('Save failed', message);
    } finally {
      setSaving(false);
    }
  };

  const inputCls = (field: string) =>
    `w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none transition-colors border ${
      errors[field] ? 'border-red-500' : 'border-slate-200 dark:border-slate-700 focus:border-gold'
    }`;

  if (gateLoading) return <FullPageLoader message="Checking event access..." />;
  if (gateError) {
    return (
      <div
        role="alert"
        className="mx-auto mt-10 max-w-2xl rounded-2xl border border-red-200 bg-white p-8 text-center dark:border-red-900 dark:bg-slate-900"
      >
        <h2 className="heading-display text-2xl text-slate-900 dark:text-white">
          Could not check event access
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
          {gateError}
        </p>
        <Button
          type="button"
          variant="outline"
          className="mt-5"
          onClick={() => window.location.reload()}
        >
          Retry
        </Button>
      </div>
    );
  }
  if (!isAllowed) {
    return (
      <div className="max-w-2xl mx-auto mt-10">
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center">
          <div
            className={`w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 ${
              kycStatus === 'PENDING' ? 'bg-blue-100 text-blue-500' : 'bg-red-100 text-red-500'
            }`}
          >
            {kycStatus === 'PENDING' ? <Clock className="w-8 h-8" /> : <ShieldAlert className="w-8 h-8" />}
          </div>
          <h2 className="heading-display text-2xl mb-2">
            {kycStatus === 'PENDING' ? 'Verification Pending' : 'Verification Required'}
          </h2>
          <p className="text-sm text-slate-500 mb-6">
            {kycStatus === 'PENDING'
              ? 'Your KYC documents are being reviewed.'
              : 'You must complete KYC before you can create events.'}
          </p>
          {kycStatus !== 'PENDING' && (
            <Link href="/organizer/onboarding">
              <Button variant="primary" size="md" className="gap-2 px-6 py-3 rounded-full bg-brand-gradient text-white border-none">
                Complete Onboarding <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
          )}
        </div>
      </div>
    );
  }

  const existingGroupCategories = form.ticketTiers
    .filter((t) => t.isGroupSubgroup)
    .map((t) => t.groupCategory);

  return (
    <div className="space-y-6 max-w-4xl pb-20">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => router.push('/organizer/events')}
        className="gap-2 text-sm text-slate-500 hover:text-gold px-2 py-1 h-auto"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </Button>

      <h1 className="heading-display text-2xl md:text-3xl text-slate-800 dark:text-slate-100">
        Create Event
      </h1>

      <div className="flex items-center gap-3 mb-8">
        {[1, 2, 3].map((s) => (
          <div key={s} className="flex items-center gap-3 flex-1">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${
                step >= s ? 'bg-brand-gradient text-white' : 'bg-slate-200 text-slate-500'
              }`}
            >
              {s}
            </div>
            <span className={`text-xs font-semibold ${step >= s ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400'}`}>
              {s === 1 ? 'Basic Info' : s === 2 ? 'Venue & Time' : 'Tickets & Extras'}
            </span>
            {s < 3 && (
              <div className={`flex-1 h-0.5 ${step > s ? 'bg-brand-gradient' : 'bg-slate-200 dark:bg-slate-700'}`} />
            )}
          </div>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 md:p-8 space-y-6">
        {step === 1 && (
          <>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Event Title *</label>
              <input type="text" value={form.title} onChange={(e) => updateForm('title', e.target.value)} placeholder="e.g., Nairobi Jazz & Food Festival" className={inputCls('title')} />
              {errors.title && <p className="text-xs font-semibold text-red-500 mt-1">{errors.title}</p>}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Category *</label>
              <select value={form.categoryId} onChange={(e) => updateForm('categoryId', e.target.value)} className={inputCls('categoryId')}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Cover Image *</label>
              <ImageUploader value={form.coverImageUrl} onChange={(url: string) => updateForm('coverImageUrl', url)} />
              {errors.coverImageUrl && <p className="text-xs font-semibold text-red-500 mt-1">{errors.coverImageUrl}</p>}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Description *</label>
              <textarea value={form.description} onChange={(e) => updateForm('description', e.target.value)} rows={4} placeholder="Write a clear overview of the event..." className={`${inputCls('description')} resize-none`} />
              {errors.description && <p className="text-xs font-semibold text-red-500 mt-1">{errors.description}</p>}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Venue Name *</label>
                <input type="text" value={form.venueName} onChange={(e) => updateForm('venueName', e.target.value)} placeholder="e.g., KICC, Nairobi" className={inputCls('venueName')} />
                {errors.venueName && <p className="text-xs font-semibold text-red-500 mt-1">{errors.venueName}</p>}
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">County *</label>
                <input type="text" value={form.county} onChange={(e) => updateForm('county', e.target.value)} placeholder="e.g., Nairobi" className={inputCls('county')} />
              </div>
            </div>

            <div className="pt-2 space-y-3">
              <OrganizerLocationPicker value={pinnedCoords} venueName={form.venueName} onChange={handleLocationChange} tr={tr} />

              {pinnedCoords ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-emerald-950 dark:border-emerald-800/70 dark:bg-emerald-950/30 dark:text-emerald-100">
                  <div className="flex items-start gap-2.5">
                    {resolvingPlace ? (
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    )}
                    <div className="text-xs space-y-0.5">
                      <p className="font-bold">
                        {resolvingPlace ? 'Finding place name...' : pinnedPlaceName || form.venueName.trim() || 'Pinned area'}
                      </p>
                      <p className="text-[11px] text-emerald-800 dark:text-emerald-200">
                        Venue: {form.venueName.trim() || 'Not specified'}
                        {form.county.trim() ? ` · ${form.county.trim()}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={resolvingPlace} onClick={() => void handleCopyPlace()} className="h-7 px-2.5 text-xs gap-1">
                      {copiedPin ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedPin ? 'Copied' : 'Copy Place'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setPinnedCoords(null);
                        setPinnedPlaceName(null);
                        setErrors((prev) => ({ ...prev, location: 'Please pin the event location on the map' }));
                      }}
                      className="h-7 px-2 text-xs gap-1 text-slate-600 dark:text-slate-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Clear
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No map location pinned yet. Click or drag on the map to select the venue area.
                </p>
              )}
              {errors.location && <p className="text-xs font-semibold text-red-500">{errors.location}</p>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Starts At *</label>
                <input type="datetime-local" min={minDateTimeValue} value={form.startsAt} onChange={(e) => updateForm('startsAt', e.target.value)} className={inputCls('startsAt')} />
                {errors.startsAt && <p className="text-xs font-semibold text-red-500 mt-1">{errors.startsAt}</p>}
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Ends At *</label>
                <input type="datetime-local" min={form.startsAt || minDateTimeValue} value={form.endsAt} onChange={(e) => updateForm('endsAt', e.target.value)} className={inputCls('endsAt')} />
                {errors.endsAt && <p className="text-xs font-semibold text-red-500 mt-1">{errors.endsAt}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Max Attendees (Optional)</label>
                <input type="text" inputMode="numeric" value={form.maxAttendees} onChange={(e) => updateForm('maxAttendees', e.target.value.replace(/[^0-9]/g, ''))} placeholder="e.g., 100" className={inputCls('maxAttendees')} />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1.5">Total Tickets Available (Optional)</label>
                <input type="text" inputMode="numeric" value={form.totalTicketsAvailable} onChange={(e) => updateForm('totalTicketsAvailable', e.target.value.replace(/[^0-9]/g, ''))} placeholder="e.g., 100" className={inputCls('totalTicketsAvailable')} />
              </div>
            </div>
          </>
        )}

        {step === 3 && (
          <div className="space-y-8">
            <div className="space-y-4">
              <ToggleRow
                label="Allow Group Bookings"
                checked={form.allowGroupBookings}
                onChange={(enabled) =>
                  setForm((prev) => ({
                    ...prev,
                    allowGroupBookings: enabled,
                    ticketTiers: enabled
                      ? prev.ticketTiers
                      : prev.ticketTiers.map((t) =>
                          t.isGroupSubgroup
                            ? { ...t, isGroupSubgroup: false, occupantsPerUnit: 1, pricingMode: 'PER_OCCUPANT' }
                            : t,
                        ),
                  }))
                }
              />

              {form.allowGroupBookings && (
                <div className="p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-3">
                  <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                    Add subgroup packages with custom prices:
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {GROUP_CATEGORIES.map((gc) => {
                      const added = existingGroupCategories.includes(gc);
                      return (
                        <Button
                          key={gc}
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={added}
                          onClick={() => addGroupCategoryTier(gc)}
                          className="text-xs font-semibold px-3 py-1.5 h-auto rounded-lg"
                        >
                          {!added && <Plus className="w-3 h-3 mr-1" />} {gc}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}

              <Button type="button" variant="secondary" size="sm" onClick={addTier} className="w-full text-xs font-semibold py-2 h-auto rounded-lg">
                <Plus className="w-4 h-4 mr-1" /> Add Individual Ticket Tier
              </Button>

              <ToggleRow label="Featured Event" checked={form.isFeatured} onChange={(val) => updateForm('isFeatured', val)} />

              <div>
                <p className="font-bold text-sm text-slate-800 dark:text-slate-100 mb-3">Event Features</p>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                  {FEATURE_OPTIONS.map((opt) => (
                    <label key={opt.id} className="flex items-center gap-2 cursor-pointer p-2 rounded hover:bg-slate-50 dark:hover:bg-slate-800">
                      <input type="checkbox" checked={form.eventFeatures.includes(opt.id)} onChange={() => toggleFeature(opt.id)} className="w-4 h-4 accent-gold rounded" />
                      <span className="text-sm text-slate-700 dark:text-slate-300">{opt.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="space-y-4 pt-6 border-t border-slate-100 dark:border-slate-800">
              {errors.ticketTiers && <p className="text-xs font-semibold text-red-500">{errors.ticketTiers}</p>}
              {form.ticketTiers.map((tier, index) => {
                const isGroup = Boolean(form.allowGroupBookings && tier.isGroupSubgroup);
                const occupants = Math.max(1, toSafeNumber(tier.occupantsPerUnit, 1));
                const safePrice = toSafeNumber(tier.priceKes, 0);
                const safeQty = toSafeNumber(tier.quantityTotal, 0);

                return (
                  <div key={index} className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-sm space-y-4">
                    <div className="flex justify-between items-center pb-3 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-sm font-bold text-slate-800 dark:text-slate-100">
                        {isGroup ? `${tier.groupCategory} Package` : `Individual Tier ${index + 1}`}
                      </span>
                      {form.ticketTiers.length > 1 && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setForm((prev) => ({ ...prev, ticketTiers: prev.ticketTiers.filter((_, i) => i !== index) }))} className="text-red-500 hover:text-red-600 p-1.5 h-auto min-w-0">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          {isGroup ? 'Subgroup Name' : 'Tier Name'}
                        </label>
                        <input type="text" value={tier.name ?? ''} onChange={(e) => updateTier(index, 'name', e.target.value)} className={inputCls('tierName')} />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          {isGroup && (tier.pricingMode || 'BUNDLE_FIXED') === 'BUNDLE_FIXED' ? 'Package Price (KES)' : 'Price Per Person (KES)'}
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={String(safePrice)}
                          onChange={(e) => updateTier(index, 'priceKes', toSafeNumber(e.target.value.replace(/[^0-9]/g, ''), 0))}
                          className={inputCls('priceKes')}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          {isGroup ? 'Available Packages' : 'Quantity Available'}
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={String(safeQty)}
                          onChange={(e) => updateTier(index, 'quantityTotal', toSafeNumber(e.target.value.replace(/[^0-9]/g, ''), 0))}
                          className={inputCls('quantityTotal')}
                        />
                      </div>
                    </div>

                    {isGroup && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                            Occupants Per Package ({occupants})
                          </label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={String(occupants)}
                            onChange={(e) =>
                              updateTier(index, 'occupantsPerUnit', Math.max(1, toSafeNumber(e.target.value.replace(/[^0-9]/g, ''), 1)))
                            }
                            className={inputCls('occupantsPerUnit')}
                          />
                        </div>
                        <div className="flex items-end pb-2">
                          <p className="text-xs text-slate-500">Fixed <strong>{tier.groupCategory}</strong> package.</p>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between gap-4 pt-6 border-t border-slate-100 dark:border-slate-800">
          {step > 1 ? (
            <Button type="button" variant="outline" size="md" onClick={() => setStep((s) => s - 1)}>Previous</Button>
          ) : <div />}

          {step < 3 ? (
            <Button type="button" variant="primary" size="md" onClick={handleContinue} className="gap-2 bg-brand-gradient text-white border-none">
              Continue <ArrowRight className="w-4 h-4" />
            </Button>
          ) : (
            <Button type="button" variant="primary" size="md" isLoading={saving} disabled={saving} onClick={() => void handleSave()} className="gap-2 bg-brand-gradient text-white border-none">
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Create Event'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}