'use client';

import { useEffect, useState } from 'react';
import { payoutsApi, OrganizerPayout } from '@/lib/payoutsApi';
import { Button } from '@/components/ui';
import { toast } from '@/lib/toast';

export default function OrganizerPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [summary, setSummary] = useState<{ unsettledCount: number; unsettledGrossKes: number; nextEligibleAt: string | null } | null>(null);
  const [phone, setPhone] = useState('');

  useEffect(() => {
    Promise.all([payoutsApi.listMyPayouts(), payoutsApi.getMyPayoutSummary()])
      .then(([items, summary]) => { setPayouts(items); setSummary(summary); })
      .catch((err) => toast.error(err.message));
  }, []);

  const savePhone = async () => {
    try {
      await payoutsApi.updatePayoutPhone(phone);
      toast.success('Payout phone updated');
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6">
      <h1 className="heading-display text-2xl">Payouts</h1>
      <div className="grid md:grid-cols-2 gap-4">
        <div className="rounded-2xl border p-5">
          <p className="text-sm text-slate-500">Pending settlement</p>
          <p className="text-2xl font-bold">KES {(summary?.unsettledGrossKes ?? 0).toLocaleString()}</p>
          <p className="text-sm">{summary?.unsettledCount ?? 0} bookings</p>
          {summary?.nextEligibleAt && <p className="text-xs mt-2">Next eligible: {new Date(summary.nextEligibleAt).toLocaleString()}</p>}
        </div>
        <div className="rounded-2xl border p-5">
          <p className="font-semibold mb-2">M-Pesa payout number</p>
          <div className="flex gap-2">
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="2547XXXXXXXX" className="flex-1 rounded-xl border px-3" />
            <Button variant="primary" onClick={savePhone}>Save</Button>
          </div>
        </div>
      </div>
      <div className="rounded-2xl border overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left border-b"><th className="p-3">Date</th><th>Gross</th><th>Fee</th><th>Net</th><th>Status</th><th>Receipt</th></tr></thead>
          <tbody>{payouts.map((p) => <tr key={p.id} className="border-b"><td className="p-3">{new Date(p.createdAt).toLocaleDateString()}</td><td>KES {p.grossKes.toLocaleString()}</td><td>KES {p.feeKes.toLocaleString()}</td><td>KES {p.netKes.toLocaleString()}</td><td>{p.status}</td><td>{p.b2cReceipt || '-'}</td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
}
