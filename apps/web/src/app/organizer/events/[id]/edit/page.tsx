'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  ArrowRight,
  MapPin,
  Copy,
  Check,
  RotateCcw,
  Loader2,
} from 'lucide-react';
import { organizerEventsApi, TicketTier } from '@/lib/eventsApi';
import { getToken } from '@/lib/auth';
import { toast } from '@/lib/toast';
import { Button, ImageUploader, FullPageLoader } from '@/components/ui';
import { KENYA_COUNTIES, lookupCounty } from '@/lib/kenya-counties';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import {
  resolveLabel,
  type GeoCoords,
  type TranslateFn,
} from '@/lib/eventDetailHelpers';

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
];

const GROUP_CATEGORIES = ['FAMILY', 'COUPLE', 'FRIENDS', 'TABLE'] as const;

type EditableTier = TicketTier & {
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

interface EventDetailResponse {
  title?: string;
  description?: string;
  category?: { code?: string | null } | null;
  coverImageUrl?: string | null;
  venueName?: string;
  address?: string;
  county?: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  startsAt: string;
  endsAt: string;
  maxAttendees?: number | null;
  totalTicketsAvailable?: number | null;
  allowGroupBookings?: boolean;
  isFeatured?: boolean;
  eventFeatures?: string[];
  ticketTiers?: Array<{
    id?: string;
    name: string;
    priceKes: number;
    quantityTotal: number;
    isGroupSubgroup?: boolean;
    groupCategory?: string | null;
    occupantsPerUnit?: number | null;
    pricingMode?: 'PER_OCCUPANT' | 'BUNDLE_FIXED' | null;
    quantitySold?: number;
    quantityReserved?: number;
    sortOrder?: number;
    isActive?: boolean;
  }>;
}

function toSafeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toLocalInput(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

  if (!startsAt || Number.isNaN(startMs)) e.startsAt = 'Required';
  else if (startMs < nowMs - 60_000) e.startsAt = 'Start date cannot be in the past';

  if (!endsAt || Number.isNaN(endMs)) e.endsAt = 'Required';
  else if (endMs < nowMs - 60_000) e.endsAt = 'End date cannot be in the past';
  else if (!Number.isNaN(startMs) && endMs <= startMs) e.endsAt = 'End date must be after start date';

  return e;
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
      <div>
        <p className="font-bold text-sm text-slate-800 dark:text-slate-100">{label}</p>
        <p className="text-xs text-slate-500">{description}</p>
      </div>
      <label className="relative inline-flex items-center cursor-pointer shrink-0">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="sr-only peer" />
        <div className="w-11 h-6 bg-slate-200 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-gold" />
      </label>
    </div>
  );
}

export default function EditEventPage() {
  const params = useParams();
  const router = useRouter();
  const id = params?.id as string;
  const { t, language } = useLanguage();
  const isSw = language === 'sw';
  const tr = useCallback<TranslateFn>(
    (key, interpParams) => resolveLabel(t, isSw, key, interpParams),
    [t, isSw],
  );

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [step, setStep] = useState(1);
  const [copiedPin, setCopiedPin] = useState(false);

  const [pinnedCoords, setPinnedCoords] = useState<GeoCoords | null>(null);
  const [pinnedPlaceName, setPinnedPlaceName] = useState<string | null>(null);
  const [resolvingPlace, setResolvingPlace] = useState(false);

  const [form, setForm] = useState({
    title: '',
    description: '',
    categoryId: 'FESTIVAL',
    coverImageUrl: '',
    venueName: '',
    address: '',
    county: 'Nairobi',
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
        quantityTotal: 100,
        isGroupSubgroup: false,
        groupCategory: 'FRIENDS',
        occupantsPerUnit: 1,
        pricingMode: 'PER_OCCUPANT',
      },
    ] as EditableTier[],
  });

  const [errors, setErrors] = useState<Record<string, string>>({});

  const minDateTimeValue = useMemo(() => toLocalInput(new Date().toISOString()), [step, form.startsAt]);

  useEffect(() => {
    const load = async () => {
      const token = getToken();
      if (!token || !id) {
        setLoading(false);
        return;
      }
      try {
        const event = (await organizerEventsApi.detail(token, id)) as EventDetailResponse;
        const latNum = event.latitude != null ? Number(event.latitude) : NaN;
        const lngNum = event.longitude != null ? Number(event.longitude) : NaN;

        if (Number.isFinite(latNum) && Number.isFinite(lngNum) && Math.abs(latNum) <= 90 && Math.abs(lngNum) <= 180) {
          setPinnedCoords({ lat: latNum, lng: lngNum });
        }
        if (event.address?.trim()) {
          setPinnedPlaceName(event.address.trim());
        }

        setForm({
          title: event.title ?? '',
          description: event.description ?? '',
          categoryId: event.category?.code ?? 'FESTIVAL',
          coverImageUrl: event.coverImageUrl ?? '',
          venueName: event.venueName ?? '',
          address: event.address ?? '',
          county: event.county ?? 'Nairobi',
          startsAt: toLocalInput(event.startsAt),
          endsAt: toLocalInput(event.endsAt),
          maxAttendees: event.maxAttendees ? String(event.maxAttendees) : '',
          totalTicketsAvailable: event.totalTicketsAvailable ? String(event.totalTicketsAvailable) : '',
          allowGroupBookings: Boolean(event.allowGroupBookings),
          isFeatured: Boolean(event.isFeatured),
          eventFeatures: event.eventFeatures ?? [],
          ticketTiers: event.ticketTiers?.length
            ? event.ticketTiers.map((t) => ({
                id: t.id,
                name: t.name ?? '',
                priceKes: toSafeNumber(t.priceKes, 0),
                quantityTotal: toSafeNumber(t.quantityTotal, 0),
                isGroupSubgroup: Boolean(t.isGroupSubgroup),
                groupCategory: t.groupCategory || 'FRIENDS',
                occupantsPerUnit: Math.max(1, toSafeNumber(t.occupantsPerUnit, 1)),
                pricingMode: t.pricingMode || (t.isGroupSubgroup ? 'BUNDLE_FIXED' : 'PER_OCCUPANT'),
                quantitySold: t.quantitySold ?? 0,
                quantityReserved: t.quantityReserved ?? 0,
                sortOrder: t.sortOrder ?? 0,
                isActive: t.isActive ?? true,
              }))
            : [
                {
                  name: 'Regular',
                  priceKes: 0,
                  quantityTotal: 100,
                  isGroupSubgroup: false,
                  groupCategory: 'FRIENDS',
                  occupantsPerUnit: 1,
                  pricingMode: 'PER_OCCUPANT',
                },
              ],
        });
      } catch (err: unknown) {
        toast.error('Failed to load event', err instanceof Error ? err.message : undefined);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [id]);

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
        setPinnedPlaceName(form.address.trim() || form.venueName.trim() || form.county.trim() || 'Pinned area');
      })
      .finally(() => {
        if (!controller.signal.aborted) setResolvingPlace(false);
      });

    return () => controller.abort();
  }, [pinnedCoords, form.venueName, form.county, form.address]);

  const updateForm = (field: string, value: unknown) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: '' }));
  };

  const handleLocationChange = useCallback(
    (coords: GeoCoords, suggestedVenueName?: string) => {
      setPinnedCoords(coords);
      setCopiedPin(false);
      setErrors((prev) => ({ ...prev, location: '' }));
      if (suggestedVenueName && !form.venueName.trim()) {
        setForm((prev) => ({ ...prev, venueName: suggestedVenueName }));
      }
    },
    [form.venueName],
  );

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

  const toggleFeature = (featId: string) =>
    setForm((prev) => ({
      ...prev,
      eventFeatures: prev.eventFeatures.includes(featId)
        ? prev.eventFeatures.filter((f) => f !== featId)
        : [...prev.eventFeatures, featId],
    }));

  const updateTier = <K extends keyof EditableTier>(index: number, field: K, value: EditableTier[K]) => {
    setForm((prev) => ({
      ...prev,
      ticketTiers: prev.ticketTiers.map((t, i) => (i === index ? { ...t, [field]: value } : t)),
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
      if (!form.title.trim()) e.title = 'Required';
      if (!form.description.trim()) e.description = 'Required';
      if (!form.coverImageUrl) e.coverImageUrl = 'Required';
    }
    if (s === 2) {
      if (!form.venueName.trim()) e.venueName = 'Required';
      if (!form.address.trim()) e.address = 'Required';
      Object.assign(e, validateSchedule(form.startsAt, form.endsAt));
    }
    if (s === 3) {
      if (form.ticketTiers.some((t) => !t.name.trim())) e.ticketTiers = 'Required';
      else if (form.ticketTiers.some((t) => toSafeNumber(t.quantityTotal, 0) <= 0)) e.ticketTiers = 'Quantity must be greater than 0';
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
    if (!token) return;

    setSaving(true);
    try {
      const resolvedCoords = pinnedCoords ?? lookupCounty(form.county) ?? { lat: -1.2921, lng: 36.8219 };
      const payload: Record<string, unknown> = {
        title: form.title.trim(),
        description: form.description.trim(),
        categoryId: form.categoryId,
        coverImageUrl: form.coverImageUrl,
        venueName: form.venueName.trim(),
        address: pinnedPlaceName || form.address.trim(),
        county: form.county,
        latitude: Number(resolvedCoords.lat.toFixed(6)),
        longitude: Number(resolvedCoords.lng.toFixed(6)),
        startsAt: new Date(form.startsAt).toISOString(),
        endsAt: new Date(form.endsAt).toISOString(),
        maxAttendees: form.maxAttendees ? parseInt(form.maxAttendees, 10) : undefined,
        totalTicketsAvailable: form.totalTicketsAvailable ? parseInt(form.totalTicketsAvailable, 10) : undefined,
        allowGroupBookings: form.allowGroupBookings,
        isFeatured: form.isFeatured,
        eventFeatures: form.eventFeatures,
        ticketTiers: form.ticketTiers.map((t, i) => {
          const isGroup = Boolean(form.allowGroupBookings && t.isGroupSubgroup);
          const occupants = isGroup ? Math.max(1, toSafeNumber(t.occupantsPerUnit, 1)) : 1;
          return {
            id: t.id,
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
      };

      await organizerEventsApi.update(token, id, payload);
      toast.success('Event updated!', 'Your changes have been saved.');
      router.push(`/organizer/events/${id}`);
    } catch (err: unknown) {
      toast.error('Save failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <FullPageLoader message="Loading event..." />;

  const inputCls = (field: string) =>
    `w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 outline-none transition-colors border ${
      errors[field] ? 'border-red-500' : 'border-slate-200 dark:border-slate-700 focus:border-gold'
    }`;

  return (
    <div className="space-y-6 max-w-4xl pb-20">
      <Button type="button" variant="ghost" size="sm" onClick={() => router.push('/organizer/events')} className="inline-flex items-center gap-2 text-sm text-slate-500 hover:text-gold px-2 py-1 h-auto">
        <ArrowLeft className="w-4 h-4" /> Back
      </Button>

      <div>
        <h1 className="heading-display text-2xl md:text-3xl text-slate-800 dark:text-slate-100 mb-1">Edit Event</h1>
        <p className="text-sm text-slate-500">Update details for your event.</p>
      </div>

      <div className="flex items-center gap-3 mb-8">
        {[1, 2, 3].map((s) => (
          <div key={s} className="flex items-center gap-3 flex-1">
            <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold ${step >= s ? 'bg-brand-gradient text-white' : 'bg-slate-200 dark:bg-slate-700 text-slate-500'}`}>
              {s}
            </div>
            <span className={`text-xs font-semibold ${step >= s ? 'text-slate-800 dark:text-slate-100' : 'text-slate-400'}`}>
              {s === 1 ? 'Basic Info' : s === 2 ? 'Venue & Time' : 'Tickets & Extras'}
            </span>
            {s < 3 && <div className={`flex-1 h-0.5 ${step > s ? 'bg-brand-gradient' : 'bg-slate-200 dark:bg-slate-700'}`} />}
          </div>
        ))}
      </div>

      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6 md:p-8 space-y-5">
        {step === 1 && (
          <>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Event Title *</label>
              <input type="text" value={form.title} onChange={(e) => updateForm('title', e.target.value)} className={inputCls('title')} />
              {errors.title && <p className="text-xs font-semibold text-red-500 mt-1">{errors.title}</p>}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Category *</label>
              <select value={form.categoryId} onChange={(e) => updateForm('categoryId', e.target.value)} className={inputCls('categoryId')}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Cover Image *</label>
              <ImageUploader value={form.coverImageUrl} onChange={(url: string) => updateForm('coverImageUrl', url)} />
              {errors.coverImageUrl && <p className="text-xs font-semibold text-red-500 mt-1">{errors.coverImageUrl}</p>}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Description *</label>
              <textarea value={form.description} onChange={(e) => updateForm('description', e.target.value)} rows={4} className={`${inputCls('description')} resize-none`} />
              {errors.description && <p className="text-xs font-semibold text-red-500 mt-1">{errors.description}</p>}
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Venue Name *</label>
              <input type="text" value={form.venueName} onChange={(e) => updateForm('venueName', e.target.value)} className={inputCls('venueName')} />
              {errors.venueName && <p className="text-xs font-semibold text-red-500 mt-1">{errors.venueName}</p>}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Address *</label>
              <input type="text" value={form.address} onChange={(e) => updateForm('address', e.target.value)} className={inputCls('address')} />
              {errors.address && <p className="text-xs font-semibold text-red-500 mt-1">{errors.address}</p>}
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">County *</label>
              <select value={form.county} onChange={(e) => updateForm('county', e.target.value)} className={inputCls('county')}>
                {KENYA_COUNTIES.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
              </select>
            </div>

            <div className="space-y-3">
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
                        setErrors((prev) => ({ ...prev, location: '' }));
                      }}
                      className="h-7 px-2 text-xs gap-1 text-slate-600 dark:text-slate-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Clear
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  No map location pinned yet. Click or drag on the map to update the venue area.
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Starts At *</label>
                <input type="datetime-local" min={minDateTimeValue} value={form.startsAt} onChange={(e) => updateForm('startsAt', e.target.value)} className={inputCls('startsAt')} />
                {errors.startsAt && <p className="text-xs font-semibold text-red-500 mt-1">{errors.startsAt}</p>}
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Ends At *</label>
                <input type="datetime-local" min={form.startsAt || minDateTimeValue} value={form.endsAt} onChange={(e) => updateForm('endsAt', e.target.value)} className={inputCls('endsAt')} />
                {errors.endsAt && <p className="text-xs font-semibold text-red-500 mt-1">{errors.endsAt}</p>}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Max Attendees (Optional)</label>
                <input type="text" inputMode="numeric" value={form.maxAttendees} onChange={(e) => updateForm('maxAttendees', e.target.value.replace(/[^0-9]/g, ''))} className={inputCls('maxAttendees')} />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">Total Tickets Available (Optional)</label>
                <input type="text" inputMode="numeric" value={form.totalTicketsAvailable} onChange={(e) => updateForm('totalTicketsAvailable', e.target.value.replace(/[^0-9]/g, ''))} className={inputCls('totalTicketsAvailable')} />
              </div>
            </div>
          </>
        )}

        {step === 3 && (
          <div className="space-y-8">
            <div className="space-y-4">
              <ToggleRow
                label="Allow Group Bookings & Subgroups"
                description="Enable group subgroups (Couple, Friends, Table, Family) with custom per-subgroup prices."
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
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Add subgroup packages with custom prices:</span>
                  <div className="flex flex-wrap items-center gap-2">
                    {GROUP_CATEGORIES.map((gc) => (
                      <Button key={gc} type="button" variant="outline" size="sm" onClick={() => addGroupCategoryTier(gc)} className="text-xs font-semibold px-2.5 py-1 h-auto rounded-lg">
                        <Plus className="w-3 h-3 mr-1" /> {gc}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <ToggleRow label="Featured Event" description="Highlight this event to stand out." checked={form.isFeatured} onChange={(val) => updateForm('isFeatured', val)} />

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
              <div className="flex items-center justify-between mb-2">
                <div>
                  <h3 className="font-bold text-lg text-slate-800 dark:text-slate-100">Individual Tiers &amp; Group Subgroups</h3>
                  <p className="text-xs text-slate-500">Set each tier or subgroup&apos;s own KES price (0 for free) and available seats/units.</p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    updateForm('ticketTiers', [
                      ...form.ticketTiers,
                      { name: '', priceKes: 0, quantityTotal: 50, isGroupSubgroup: false, groupCategory: 'FRIENDS', occupantsPerUnit: 1, pricingMode: 'PER_OCCUPANT' },
                    ])
                  }
                  className="text-xs font-semibold px-3 py-1.5 h-auto rounded-lg"
                >
                  <Plus className="w-3.5 h-3.5 mr-1" /> Add Tier
                </Button>
              </div>

              {errors.ticketTiers && <p className="text-xs font-semibold text-red-500">{errors.ticketTiers}</p>}

              {form.ticketTiers.map((tier, index) => {
                const isGroup = Boolean(form.allowGroupBookings && tier.isGroupSubgroup);
                const occupants = Math.max(1, toSafeNumber(tier.occupantsPerUnit, 1));
                const safePrice = toSafeNumber(tier.priceKes, 0);
                const safeQty = toSafeNumber(tier.quantityTotal, 0);

                return (
                  <div key={tier.id ?? index} className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 space-y-3">
                    <div className="flex justify-between items-center">
                      <span className="text-xs font-bold text-slate-500 uppercase">
                        {isGroup ? `Subgroup ${index + 1} (${tier.groupCategory || 'GROUP'})` : `Individual Tier ${index + 1}`}
                      </span>
                      {form.ticketTiers.length > 1 && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => updateForm('ticketTiers', form.ticketTiers.filter((_, i) => i !== index))} aria-label={`Remove ticket tier ${index + 1}`} className="text-red-500 hover:text-red-600 p-1.5 h-auto min-w-0">
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">{isGroup ? 'Subgroup Name *' : 'Tier Name *'}</label>
                        <input type="text" value={tier.name ?? ''} onChange={(e) => updateTier(index, 'name', e.target.value)} className={inputCls('tierName')} />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          {isGroup && (tier.pricingMode || 'BUNDLE_FIXED') === 'BUNDLE_FIXED' ? 'Subgroup Package Price (KES) *' : 'Price Per Person (KES) *'}
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={String(safePrice)}
                          onChange={(e) => updateTier(index, 'priceKes', toSafeNumber(e.target.value.replace(/[^0-9]/g, ''), 0))}
                          className={inputCls('tierPrice')}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                          {isGroup ? 'Available Seats / Capacity *' : 'Total Quantity *'}
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={String(safeQty)}
                          onChange={(e) => updateTier(index, 'quantityTotal', toSafeNumber(e.target.value.replace(/[^0-9]/g, ''), 0))}
                          className={inputCls('tierQty')}
                        />
                      </div>
                    </div>

                    {isGroup && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Group Category</label>
                          <select value={tier.groupCategory || 'FRIENDS'} onChange={(e) => updateTier(index, 'groupCategory', e.target.value)} className={inputCls('groupCategory')}>
                            {GROUP_CATEGORIES.map((gc) => <option key={gc} value={gc}>{gc}</option>)}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">Occupants Per Package ({occupants})</label>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={String(occupants)}
                            onChange={(e) => updateTier(index, 'occupantsPerUnit', Math.max(1, toSafeNumber(e.target.value.replace(/[^0-9]/g, ''), 1)))}
                            className={inputCls('occupantsPerUnit')}
                          />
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
              <Save className="w-4 h-4" /> {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}