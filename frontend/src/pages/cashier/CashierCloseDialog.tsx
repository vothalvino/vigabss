// Closing a cashier, in two steps: count the drawer, then read what happened.
// Closing is only a count. The money stays in the drawer until it is handed
// to a receiver, and is counted again at the next opening.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { authedFetch } from '@/api/client';
import { formatMoney } from '@/lib/money';

interface Props {
  sessionId: number;
  /** What the drawer should hold; given only when it is the caller's own cashier. */
  expected?: number | null;
  onClose: () => void;
  /** The cashier is closed; lists should refresh. */
  onClosed: () => void;
}

interface Closed { status: string; counted_total: string | number | null; variance: string | number | null }

export function CashierCloseDialog({ sessionId, expected, onClose, onClosed }: Props) {
  const { t } = useTranslation();
  const [counted, setCounted] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Closed | null>(null);
  const title = t('cashReconciliation.close');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = Number(counted);
    if (counted.trim() === '' || !Number.isFinite(value) || value < 0) { setError(t('cashierClose.required')); return; }
    setBusy(true);
    setError('');
    try {
      const res = await authedFetch(`/api/v1/cash-reconciliation/sessions/${sessionId}/close`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ counted_total: value }),
      });
      const body = (await res.json().catch(() => ({}))) as { data?: Closed; error?: { message?: string } };
      if (!res.ok) throw new Error(body.error?.message || t('cashierClose.failed'));
      setDone(body.data ?? { status: 'closed', counted_total: value, variance: null });
      onClosed();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('cashierClose.failed'));
    } finally {
      setBusy(false);
    }
  }

  const variance = Number(done?.variance ?? 0);
  const matched = done?.status === 'approved';

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={title}>
      {done ? (
        <div style={box}>
          <h3 style={{ margin: '0 0 10px' }}>{t('cashierClose.doneTitle')}</h3>
          <p role="status" style={{ margin: '0 0 10px', fontWeight: 600, color: matched ? 'var(--success)' : 'var(--warning)' }}>
            {matched
              ? t('cashierClose.matched')
              : t(variance < 0 ? 'cashierClose.short' : 'cashierClose.over', { amount: formatMoney(Math.abs(variance)) })}
          </p>
          <p style={help}>{t('cashierClose.staysInDrawer', { amount: formatMoney(done.counted_total) })}</p>
          <p style={help}>{t('cashierClose.nextOpening')}</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
            <button type="button" className="btn btn-primary" onClick={onClose} autoFocus>{t('cashierClose.done')}</button>
          </div>
        </div>
      ) : (
        <form style={box} onSubmit={submit}>
          <h3 style={{ margin: '0 0 6px' }}>{title}</h3>
          <ol style={{ ...help, paddingLeft: 18 }}>
            <li>{t('cashierClose.step1')}</li>
            <li>{t('cashierClose.step2')}</li>
            <li>{t('cashierClose.step3')}</li>
          </ol>
          {expected !== null && expected !== undefined && (
            <p style={help}>{t('cashierClose.expected', { amount: formatMoney(expected) })}</p>
          )}
          <label htmlFor="cashier-close-count" style={label}>{t('cashierClose.counted')}</label>
          <input
            id="cashier-close-count" style={input} type="number" min="0" step="0.01" inputMode="decimal"
            value={counted} onChange={(e) => setCounted(e.target.value)} autoFocus
          />
          {error && <p role="alert" style={{ margin: '8px 0 0', color: 'var(--danger)', fontSize: '0.85rem' }}>{error}</p>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
            <button type="button" className="btn" onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('common.saving') : title}</button>
          </div>
        </form>
      )}
    </div>
  );
}

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16,
};
const box: React.CSSProperties = { background: 'var(--bg-card, #fff)', color: 'var(--text-primary, #111827)', borderRadius: 10, padding: 20, maxWidth: 460, width: '100%' };
const help: React.CSSProperties = { margin: '0 0 12px', color: 'var(--text-secondary)', fontSize: '0.875rem' };
const label: React.CSSProperties = { display: 'block', fontWeight: 600, fontSize: '0.85rem', marginBottom: 4 };
const input: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: 8, borderRadius: 6, border: '1px solid var(--border, #d1d5db)', font: 'inherit' };
