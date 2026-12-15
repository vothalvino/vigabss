// Cash after it leaves a cashier, on the Cashier page.
//  - For a person cash was handed to: the hand-overs waiting for them
//    (confirm, or reject when the amount is wrong), what they hold, and
//    "record a bank deposit".
//  - For supervisors: what every receiver holds and has not deposited.
// Nothing renders for a person who received nothing and supervises nobody.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { authedFetch } from '@/api/client';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/dates';
import {
  CASHIER_ATTENTION_KEY, CASHIER_STAFF_KEY, MY_CASHIER_KEY, RECEIVED_CASH_KEY, useReceivedCash,
} from '@/components/cashierReminderData';

interface Holding {
  user_id: number; name: string | null; received_total: number; deposited_total: number; holding: number;
  waiting: number; waiting_total: number; last_deposit_on: string | null;
}

async function send(res: Response): Promise<void> {
  if (res.ok) return;
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  throw new Error(json.error?.message || 'failed');
}
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function ReceivedCashBox({ supervisor }: { supervisor: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const mine = useReceivedCash().data;
  const { data: everyone = [] } = useQuery({
    queryKey: [...RECEIVED_CASH_KEY, 'everyone'],
    enabled: supervisor,
    queryFn: async () => {
      const res = await authedFetch('/api/v1/cash-reconciliation/receivers');
      if (!res.ok) throw new Error('failed to load receivers');
      return ((await res.json()) as { data: Holding[] | null }).data ?? [];
    },
  });
  const [depositing, setDepositing] = useState(false);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function run(action: () => Promise<void>, done: string) {
    setBusy(true);
    setMsg(null);
    try {
      await action();
      setMsg({ ok: true, text: done });
      await Promise.all([RECEIVED_CASH_KEY, MY_CASHIER_KEY, CASHIER_STAFF_KEY, CASHIER_ATTENTION_KEY]
        .map((queryKey) => qc.invalidateQueries({ queryKey })));
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error && err.message !== 'failed' ? err.message : t('receivedCash.failed') });
    } finally {
      setBusy(false);
    }
  }
  const confirm = (id: number) => run(
    async () => send(await authedFetch(`/api/v1/cash-reconciliation/pickups/${id}/confirm`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })),
    t('receivedCash.confirmed'),
  );
  const reject = (id: number) => run(
    async () => send(await authedFetch(`/api/v1/cash-reconciliation/pickups/${id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })),
    t('receivedCash.rejected'),
  );
  function deposit(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) { setMsg({ ok: false, text: t('receivedCash.amountRequired') }); return; }
    if (!reference.trim()) { setMsg({ ok: false, text: t('receivedCash.referenceRequired') }); return; }
    void run(async () => {
      await send(await authedFetch('/api/v1/cash-reconciliation/deposits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: value, deposited_on: date, reference: reference.trim(), ...(note.trim() ? { note: note.trim() } : {}) }),
      }));
      setAmount(''); setReference(''); setNote(''); setDepositing(false);
    }, t('receivedCash.deposited'));
  }

  const pending = mine?.pending ?? [];
  const holding = mine?.holding ?? 0;
  const showMine = pending.length > 0 || holding > 0 || (mine?.deposits.length ?? 0) > 0;
  const others = everyone.filter((r) => r.holding > 0 || r.waiting > 0);
  if (!showMine && !(supervisor && others.length > 0)) return null;

  return (
    <section aria-label={t('receivedCash.title')} style={card}>
      <h2 style={{ fontSize: '1rem', margin: '0 0 4px' }}>{t('receivedCash.title')}</h2>
      <p style={muted}>{t('receivedCash.help')}</p>

      {pending.length > 0 && (
        <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }} aria-label={t('receivedCash.waitingTitle')}>
          {pending.map((p) => (
            <li key={p.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderTop: '1px solid var(--border)' }}>
              <span>{t('receivedCash.waitingLine', { name: p.from_name || `#${p.from_user_id}`, amount: formatMoney(p.amount) })}</span>
              {p.note && <span style={{ color: 'var(--text-muted)' }}>“{p.note}”</span>}
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void confirm(p.id)}>
                {t('receivedCash.confirm', { amount: formatMoney(p.amount) })}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => void reject(p.id)}>{t('cashReconciliation.pickups.reject')}</button>
            </li>
          ))}
        </ul>
      )}
      {pending.length > 0 && <p style={{ ...muted, marginTop: 4 }}>{t('receivedCash.rejectHint')}</p>}

      {showMine && (
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
          <div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('receivedCash.youHold')}</div>
            <div style={{ fontSize: '1.4rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }} data-testid="received-holding">{formatMoney(holding)}</div>
          </div>
          {holding > 0 && !depositing && (
            <button type="button" className="btn btn-primary" onClick={() => { setDepositing(true); setAmount(String(holding)); setMsg(null); }}>
              {t('receivedCash.recordDeposit')}
            </button>
          )}
        </div>
      )}

      {depositing && (
        <form onSubmit={deposit} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 10 }}>
          <label style={col}>
            <span style={bold}>{t('receivedCash.amount')}</span>
            <input type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus style={field} />
          </label>
          <label style={col}>
            <span style={bold}>{t('receivedCash.date')}</span>
            <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} style={field} />
          </label>
          <label style={{ ...col, flex: '1 1 200px' }}>
            <span style={bold}>{t('receivedCash.reference')}</span>
            <input type="text" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={200} style={field} />
          </label>
          <label style={{ ...col, flex: '1 1 160px' }}>
            <span style={bold}>{t('cashReconciliation.notes')}</span>
            <input type="text" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} style={field} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>{t('receivedCash.recordDeposit')}</button>
          <button type="button" className="btn" onClick={() => { setDepositing(false); setMsg(null); }}>{t('common.cancel')}</button>
        </form>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} style={{ margin: '8px 0 0', fontSize: '0.85rem', color: msg.ok ? 'var(--success)' : 'var(--danger)' }}>{msg.text}</p>}

      {(mine?.deposits.length ?? 0) > 0 && (
        <>
          <h3 style={sub}>{t('receivedCash.depositsTitle')}</h3>
          <table style={table}>
            <thead><tr>{[t('receivedCash.date'), t('receivedCash.amount'), t('receivedCash.reference')].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>
              {mine?.deposits.map((d) => (
                <tr key={d.id}>
                  <td style={td}>{formatDate(d.deposited_on)}</td>
                  <td style={{ ...td, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(d.amount)}</td>
                  <td style={td}>{d.reference}{d.note ? ` · ${d.note}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {supervisor && others.length > 0 && (
        <>
          <h3 style={sub}>{t('receivedCash.everyoneTitle')}</h3>
          <table style={table} aria-label={t('receivedCash.everyoneTitle')}>
            <thead>
              <tr>{[t('receivedCash.columns.person'), t('receivedCash.columns.holding'), t('receivedCash.columns.waiting'), t('receivedCash.columns.lastDeposit')].map((h) => <th key={h} style={th}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {others.map((r) => (
                <tr key={r.user_id}>
                  <td style={td}>{r.name || `#${r.user_id}`}</td>
                  <td style={{ ...td, fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{formatMoney(r.holding)}</td>
                  <td style={{ ...td, fontVariantNumeric: 'tabular-nums' }}>{r.waiting > 0 ? formatMoney(r.waiting_total) : '—'}</td>
                  <td style={td}>{r.last_deposit_on ? formatDate(r.last_deposit_on) : t('receivedCash.never')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

const card: React.CSSProperties = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: '16px 20px', marginBottom: 16 };
const muted: React.CSSProperties = { margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' };
const sub: React.CSSProperties = { fontSize: '0.9rem', margin: '16px 0 6px' };
const col: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 2, fontSize: '0.85rem' };
const bold: React.CSSProperties = { fontWeight: 600 };
const field: React.CSSProperties = { padding: '5px 8px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', font: 'inherit' };
const table: React.CSSProperties = { width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' };
const th: React.CSSProperties = { textAlign: 'left', padding: '4px 8px', color: 'var(--text-muted)', fontWeight: 600 };
const td: React.CSSProperties = { padding: '4px 8px', borderTop: '1px solid var(--border)' };
