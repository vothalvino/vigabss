// A discount on an invoice or a quote: an amount or a percent of the subtotal,
// with a reason that is always asked for. The server adds it as a line with a
// negative price and records who gave it.
import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { useMutation } from '@/api/useMutation';
import { styles as crudStyles } from '@/pages/crudStyles';

/** What a discount line carries beyond an ordinary line. */
export interface DiscountLine { id: number; discount_reason?: string | null; discount_by_name?: string | null }

/** Under a discount line's text: who gave it. */
export function DiscountGivenBy({ line }: { line: DiscountLine }) {
  const { t } = useTranslation();
  if (!line.discount_reason) return null;
  return (
    <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
      {line.discount_by_name ? t('documentDiscount.givenBy', { name: line.discount_by_name }) : t('documentDiscount.given')}
    </div>
  );
}

export function DocumentDiscountForm({ kind, id, onDone }: { kind: 'invoices' | 'quotes'; id: number | string; onDone?: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'amount' | 'percent'>('amount');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const single = kind === 'invoices' ? 'invoice' : 'quote';

  const give = useMutation({
    mutationFn: () => apiFetch(`/${kind}/${id}/discounts`, {
      method: 'POST',
      body: JSON.stringify({ [mode]: Number(value), reason: reason.trim(), label: t('documentDiscount.label') }),
    }),
    onSuccess: () => {
      setOpen(false); setValue(''); setReason(''); setError('');
      qc.invalidateQueries({ queryKey: [single, String(id)] });
      qc.invalidateQueries({ queryKey: [`${single}-items`, String(id)] });
      qc.invalidateQueries({ queryKey: [kind] });
      onDone?.();
    },
    onError: (err: Error) => setError(err.message),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || (mode === 'percent' && n >= 100)) { setError(t('documentDiscount.badValue')); return; }
    if (reason.trim().length < 3) { setError(t('documentDiscount.needReason')); return; }
    setError('');
    give.mutate();
  }

  if (!open) {
    return (
      <div style={{ marginTop: '0.75rem' }}>
        <button type="button" style={crudStyles.btnSecondary} onClick={() => setOpen(true)}>{t('documentDiscount.open')}</button>
      </div>
    );
  }
  return (
    <form onSubmit={submit} style={{ marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
      <label style={{ fontSize: '0.8rem' }}>{t('documentDiscount.kind')}
        <select style={{ ...crudStyles.input, display: 'block', marginTop: 4 }} value={mode} onChange={e => setMode(e.target.value as 'amount' | 'percent')}>
          <option value="amount">{t('documentDiscount.amount')}</option>
          <option value="percent">{t('documentDiscount.percent')}</option>
        </select>
      </label>
      <label style={{ fontSize: '0.8rem' }}>{mode === 'amount' ? t('documentDiscount.amountBeforeTax') : t('documentDiscount.percentOfSubtotal')}
        <input style={{ ...crudStyles.input, display: 'block', marginTop: 4, width: 130 }} type="number" min="0" step="0.01" required value={value} onChange={e => setValue(e.target.value)} />
      </label>
      <label style={{ fontSize: '0.8rem', flex: 1, minWidth: 200 }}>{t('documentDiscount.reason')}
        <input style={{ ...crudStyles.input, display: 'block', marginTop: 4, width: '100%', boxSizing: 'border-box' }} required maxLength={200} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('documentDiscount.reasonHint')} />
      </label>
      <button type="submit" style={crudStyles.btnPrimary} disabled={give.isPending}>{give.isPending ? t('documentDiscount.saving') : t('documentDiscount.give')}</button>
      <button type="button" style={crudStyles.btnSecondary} onClick={() => { setOpen(false); setError(''); }}>{t('documentDiscount.cancel')}</button>
      {error && <p role="alert" style={{ color: 'var(--danger)', margin: 0, flexBasis: '100%', fontSize: '0.85rem' }}>{error}</p>}
      <p style={{ margin: 0, flexBasis: '100%', fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('documentDiscount.note')}</p>
    </form>
  );
}
