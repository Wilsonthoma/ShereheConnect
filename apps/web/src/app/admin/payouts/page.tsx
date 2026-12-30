'use client';

import { useEffect, useState } from 'react';
import { payoutsApi, OrganizerPayout } from '@/lib/payoutsApi';
import { Button } from '@/components/ui';
import { toast } from '@/lib/toast';

export default function AdminPayoutsPage() {
  const [payouts, setPayouts] = useState<OrganizerPayout[]>([]);
  const [settings, setSettings] = useState<any[]>([]);
  const load = () => Promise.all([payoutsApi.listAllPayouts(), payoutsApi.getSettings()])
    .then(([items, rows]) => { setPayouts(items); setSettings(rows); })
    .catch((err) => toast.error(err.message));
  useEffect(() => { void load(); }, []);

  const run = async () => {
    if (!window.confirm('Run payouts now?')) return;
    try { await payoutsApi.runPayouts(); toast.success('Payout run started'); await load(); } catch (err: any) { toast.error(err.message); }
  };
  const retry = async (id: string) => {
    try { await payoutsApi.retryPayout(id); toast.success('Payout retry submitted'); await load(); } catch (err: any) { toast.error(err.message); }
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between"><h1 className="heading-display text-2xl">Payout Administration</h1><Button variant="primary" onClick={run}>Run payouts now</Button></div>
      <div className="rounded-2xl border overflow-x-auto">
        <table className="w-full text-sm"><thead><tr className="border-b"><th className="p-3 text-left">Organizer</th><th>Gross</th><th>Fee</th><th>Net</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>{payouts.map((p: any) => <tr key={p.id} className="border-b"><td className="p-3">{p.organizer?.businessName || p.organizerId}</td><td>KES {p.grossKes.toLocaleString()}</td><td>KES {p.feeKes.toLocaleString()}</td><td>KES {p.netKes.toLocaleString()}</td><td>{p.status}</td><td>{p.status === 'FAILED' && <Button variant="outline" size="sm" onClick={() => void retry(p.id)}>Retry</Button>}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="rounded-2xl border p-5 space-y-3">
        <h2 className="font-bold">Platform settings</h2>
        {settings.map((setting) => (
          <form key={setting.key} className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); const value = (e.currentTarget.elements.namedItem(setting.key) as HTMLInputElement).value; await payoutsApi.setSetting(setting.key, value); toast.success('Setting saved'); await load(); }}>
            <label className="w-72 text-sm">{setting.key}</label>
            <input name={setting.key} defaultValue={setting.value} className="rounded border px-3" />
            <Button type="submit" variant="outline" size="sm">Save</Button>
          </form>
        ))}
      </div>
    </div>
  );
}
