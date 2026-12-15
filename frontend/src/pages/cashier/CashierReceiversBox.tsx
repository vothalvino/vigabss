// Who receives one person's cash, on their cashier page. With nobody named,
// any supervisor may take a pickup from the cashier. Once people are named,
// only they (and the company's admin) take its cash, and the person can hand
// cash over to one of them without waiting for a supervisor.
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { authedFetch } from '@/api/client';

export interface CashierReceiver { user_id: number; name: string | null }

export function CashierReceiversBox({ userId, name, receivers, canEdit, onSaved }: {
  userId: number;
  name: string;
  receivers: CashierReceiver[];
  /** A supervisor, and not for their own cashier unless the company's admin. */
  canEdit: boolean;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<number[]>(receivers.map((r) => r.user_id));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const key = receivers.map((r) => r.user_id).join(',');
  useEffect(() => { setPicked(key ? key.split(',').map(Number) : []); }, [key]);

  const { data: candidates = [] } = useQuery({
    queryKey: ['cashier-receiver-candidates'],
    enabled: canEdit,
    queryFn: async () => {
      const res = await authedFetch('/api/v1/cash-reconciliation/receiver-candidates');
      if (!res.ok) throw new Error('failed to load receiver candidates');
      return ((await res.json()) as { data: CashierReceiver[] | null }).data ?? [];
    },
  });
  const choices = candidates.filter((c) => c.user_id !== userId);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await authedFetch(`/api/v1/cash-reconciliation/staff/${userId}/receivers`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiver_user_ids: picked }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        throw new Error(body.error?.message || t('cashierReceivers.failed'));
      }
      setMsg({ ok: true, text: t('cashierReceivers.saved') });
      onSaved();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : t('cashierReceivers.failed') });
    } finally {
      setBusy(false);
    }
  }
  const toggle = (id: number) => setPicked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));

  return (
    <section
      aria-label={t('cashierReceivers.title', { name })}
      style={{ background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: '16px 20px', marginBottom: 16 }}
    >
      <h2 style={{ fontSize: '1rem', margin: '0 0 4px' }}>{t('cashierReceivers.title', { name })}</h2>
      <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
        {receivers.length ? t('cashierReceivers.namedNote') : t('cashierReceivers.noneNote')}
      </p>
      {!canEdit && (
        <p style={{ margin: 0, fontWeight: 600 }}>
          {receivers.length ? receivers.map((r) => r.name || `#${r.user_id}`).join(', ') : t('cashierReceivers.anySupervisor')}
        </p>
      )}
      {canEdit && (
        <form onSubmit={save}>
          <div style={{ display: 'flex', gap: '6px 18px', flexWrap: 'wrap' }}>
            {choices.map((c) => (
              <label key={c.user_id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.9rem' }}>
                <input type="checkbox" checked={picked.includes(c.user_id)} onChange={() => toggle(c.user_id)} />
                {c.name || `#${c.user_id}`}
              </label>
            ))}
            {choices.length === 0 && <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{t('cashierReceivers.noCandidates')}</span>}
          </div>
          <button type="submit" className="btn btn-primary" style={{ marginTop: 10 }} disabled={busy}>{t('cashierReceivers.save')}</button>
        </form>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} style={{ margin: '8px 0 0', fontSize: '0.85rem', color: msg.ok ? 'var(--success)' : 'var(--danger)' }}>{msg.text}</p>}
    </section>
  );
}
