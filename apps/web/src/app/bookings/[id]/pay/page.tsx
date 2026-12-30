'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { CheckCircle2, Copy, Loader2, RefreshCw, RotateCcw, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui';
import { AttendeePageShell } from '@/components/layout/AttendeePageShell';
import { bookingsApi, BookingPaymentInfo, BookingRecord, PaymentEventRecord } from '@/lib/bookingsApi';
import { toast } from '@/lib/toast';

export default function BookingPaymentPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const bookingId = params?.id ?? '';
  const [booking, setBooking] = useState<BookingRecord | null>(null);
  const [paymentInfo, setPaymentInfo] = useState<BookingPaymentInfo | null>(null);
  const [events, setEvents] = useState<PaymentEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!bookingId) return;
    const [latest, centralInfo, paymentEvents] = await Promise.all([
      bookingsApi.getBookingById(bookingId),
      bookingsApi.getBookingPaymentInfo(bookingId),
      bookingsApi.getPaymentEvents(bookingId),
    ]);
    setBooking(latest);
    setPaymentInfo(centralInfo);
    setEvents(paymentEvents);
  }, [bookingId]);

  useEffect(() => {
    setLoading(true);
    load().catch((err) => setError(err?.message || 'Unable to load booking')).finally(() => setLoading(false));
  }, [load]);

  const refreshStatus = useCallback(async (manual = false) => {
    if (!bookingId) return;
    if (manual) setRefreshing(true);
    try {
      const latest = await bookingsApi.refreshBookingStatus(bookingId);
      setBooking(latest);
      if (latest.status === 'CONFIRMED' || latest.status === 'CHECKED_IN') {
        toast.success('Payment confirmed');
        router.replace(`/tickets?bookingId=${encodeURIComponent(bookingId)}`);
      }
    } catch (err: any) {
      if (err?.status === 401) router.replace('/login');
      else setError(err?.message || 'Unable to refresh status');
    } finally {
      if (manual) setRefreshing(false);
    }
  }, [bookingId, router]);

  useEffect(() => {
    if (!booking || booking.status === 'CONFIRMED' || booking.status === 'CANCELLED' || booking.status === 'EXPIRED') return;
    const interval = window.setInterval(() => void refreshStatus(false), 3000);
    return () => window.clearInterval(interval);
  }, [booking, refreshStatus]);

  const copy = async (value: string) => {
    await navigator.clipboard.writeText(value).catch(() => undefined);
    toast.info('Copied');
  };

  const verifyLegacy = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await bookingsApi.verifyMpesaSms(bookingId, smsText);
      await refreshStatus(true);
      toast.success('Payment submitted');
    } catch (err: any) {
      setError(err?.message || 'SMS verification failed');
    }
  };

  if (loading) return <AttendeePageShell><div className="p-10 text-center"><Loader2 className="w-8 h-8 animate-spin mx-auto" /></div></AttendeePageShell>;
  if (error && !booking) return <AttendeePageShell><div className="p-6 text-red-600">{error}</div></AttendeePageShell>;
  if (!booking) return null;

  const isLegacy = booking.event.paymentMode === 'LEGACY_ORGANIZER_TILL';
  const expired = booking.status === 'EXPIRED' || booking.status === 'CANCELLED';

  return (
    <AttendeePageShell>
      <div className="max-w-3xl mx-auto space-y-6 py-6">
        <Link href={`/events/${booking.eventId}`} className="text-sm text-coddy-blue">Back to event</Link>
        <div className="bg-white dark:bg-[#3A3A3A] rounded-2xl border p-5">
          <h1 className="text-xl font-bold">{booking.event.title}</h1>
          <p className="text-sm text-slate-500">{booking.ticketTier.name} × {booking.quantity}</p>
          <p className="mt-3 text-2xl font-bold">KES {booking.totalAmountKes.toLocaleString()}</p>
        </div>

        {expired ? (
          <div className="bg-white dark:bg-[#3A3A3A] rounded-2xl border p-5">
            <AlertCircle className="w-6 h-6 text-red-500" />
            <h2 className="font-bold mt-2">Hold expired or booking cancelled</h2>
            <Link href={`/events/${booking.eventId}`}><Button variant="primary" className="mt-4"><RotateCcw className="w-4 h-4 mr-2" />Reserve Again</Button></Link>
          </div>
        ) : isLegacy ? (
          <form onSubmit={verifyLegacy} className="bg-white dark:bg-[#3A3A3A] rounded-2xl border p-5 space-y-4">
            <h2 className="font-bold">Legacy M-Pesa verification</h2>
            <textarea value={smsText} onChange={(e) => setSmsText(e.target.value)} rows={4} className="w-full border rounded-xl p-3" placeholder="Paste your M-Pesa confirmation SMS" />
            {error && <p className="text-sm text-red-600">{error}</p>}
            <Button type="submit" variant="primary" disabled={!smsText.trim()} className="w-full">Verify Payment</Button>
          </form>
        ) : paymentInfo ? (
          <div className="bg-white dark:bg-[#3A3A3A] rounded-2xl border p-5 space-y-5">
            <h2 className="font-bold text-lg">Pay via M-Pesa</h2>
            {[
              ['Paybill', paymentInfo.paybill],
              ['Account number', paymentInfo.accountNumber],
              ['Amount', `KES ${paymentInfo.amountKes.toLocaleString()}`],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-800 p-3">
                <div><p className="text-xs text-slate-500">{label}</p><p className="font-bold">{value}</p></div>
                <Button type="button" variant="outline" size="sm" onClick={() => void copy(value)}><Copy className="w-4 h-4 mr-1" />Copy</Button>
              </div>
            ))}
            <ol className="list-decimal pl-5 space-y-2 text-sm">
              {paymentInfo.instructions.map((step) => <li key={step}>{step}</li>)}
            </ol>
            <div className="rounded-xl border p-4 flex items-center justify-between">
              <div>
                <p className="font-semibold">{booking.status === 'CONFIRMED' ? 'Payment confirmed' : 'Waiting for your payment...'}</p>
                <p className="text-sm text-slate-500">Status: {booking.status}</p>
              </div>
              {booking.status === 'CONFIRMED' ? <CheckCircle2 className="text-emerald-500" /> : <Loader2 className="animate-spin" />}
            </div>
            <Button type="button" variant="outline" isLoading={refreshing} onClick={() => void refreshStatus(true)} className="w-full">
              {!refreshing && <RefreshCw className="w-4 h-4 mr-2" />}I already paid, check now
            </Button>
          </div>
        ) : null}

        {events.length > 0 && (
          <div className="bg-white dark:bg-[#3A3A3A] rounded-2xl border p-5">
            <h2 className="font-bold mb-3">Payment timeline</h2>
            <div className="space-y-2">{events.map((item) => <p key={item.id} className="text-sm text-slate-600 dark:text-slate-300">{item.eventType} — {item.source} · {new Date(item.createdAt).toLocaleString()}</p>)}</div>
          </div>
        )}
      </div>
    </AttendeePageShell>
  );
}
