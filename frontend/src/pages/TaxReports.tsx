// =============================================================================
// VigaBSS 5.0 — Tax Reports (§2.2B)
// =============================================================================
// Export billing records for a date range:
//   GET /billing/tax-reports?from=&to=&type=invoices|payments|credit_notes&format=csv|json
// =============================================================================

import { useState, useId } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { authedFetch } from '@/api/client';
import { localToday } from '@/lib/dates';
import { formatMoney } from '@/lib/money';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ReportType = 'invoices' | 'payments' | 'credit_notes';
type ReportFormat = 'csv' | 'json';

// ---------------------------------------------------------------------------
// API helper
// ---------------------------------------------------------------------------

const API = '/api/v1';

async function fetchTaxReport(
  from: string,
  to: string,
  type: ReportType,
  format: ReportFormat,
): Promise<{ blob: Blob; filename: string }> {
  const params = new URLSearchParams({ from, to, type, format });
  const res = await authedFetch(`${API}/billing/tax-reports?${params.toString()}`);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);

  const disposition = res.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^"]+)"?/);
  const filename = match ? match[1] : `tax-report-${from}-to-${to}.${format}`;

  const blob = await res.blob();
  return { blob, filename };
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

/** One exported row; which fields it has depends on the document type. */
type TaxRow = Record<string, string | number | null>;

async function fetchTaxRows(from: string, to: string, type: ReportType): Promise<TaxRow[]> {
  const params = new URLSearchParams({ from, to, type, format: 'json' });
  const res = await authedFetch(`${API}/billing/tax-reports?${params.toString()}`);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  const body = await res.json() as { data?: TaxRow[] };
  return body.data ?? [];
}

// The columns shown on screen for each document type, and which of them are money.
const COLUMNS: Record<ReportType, { key: string; money?: boolean; date?: boolean }[]> = {
  invoices: [{ key: 'invoice_number' }, { key: 'created_at', date: true }, { key: 'client_name' }, { key: 'client_tax_id' },
    { key: 'subtotal', money: true }, { key: 'tax_amount', money: true }, { key: 'total', money: true }, { key: 'status' }, { key: 'cfdi_uuid' }],
  payments: [{ key: 'payment_date', date: true }, { key: 'client_name' }, { key: 'client_tax_id' }, { key: 'payment_method' },
    { key: 'reference_number' }, { key: 'amount', money: true }],
  credit_notes: [{ key: 'credit_note_number' }, { key: 'created_at', date: true }, { key: 'client_name' }, { key: 'client_tax_id' },
    { key: 'tax_amount', money: true }, { key: 'total', money: true }, { key: 'status' }, { key: 'cfdi_uuid' }],
};
const SHOWN_ROWS = 200;

/** Sums of each money column, kept apart per currency: amounts are never added across currencies. */
function totalsByCurrency(rows: TaxRow[], type: ReportType): { currency: string; sums: Record<string, number> }[] {
  const money = COLUMNS[type].filter(c => c.money).map(c => c.key);
  const by = new Map<string, Record<string, number>>();
  for (const r of rows) {
    const currency = String(r.currency ?? '');
    const sums = by.get(currency) ?? Object.fromEntries(money.map(k => [k, 0]));
    for (const k of money) sums[k] += Number(r[k] ?? 0) || 0;
    by.set(currency, sums);
  }
  return [...by.entries()].map(([currency, sums]) => ({ currency, sums }));
}

const card: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: '24px',
  maxWidth: 560,
};
const row: React.CSSProperties = { display: 'flex', gap: 16, marginBottom: 16, flexWrap: 'wrap' };
const fieldGroup: React.CSSProperties = { flex: 1, minWidth: 160 };
const labelStyle: React.CSSProperties = { display: 'block', fontWeight: 600, marginBottom: 4, fontSize: 14 };
const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: '1px solid var(--border-strong)',
  borderRadius: 6,
  fontSize: 14,
  boxSizing: 'border-box' as const,
};
const selectStyle: React.CSSProperties = { ...inputStyle };
const exportBtn: React.CSSProperties = {
  padding: '9px 22px',
  background: '#1a5276',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function TaxReports() {
  const fieldId = useId();
  const { t } = useTranslation();

  const today = localToday();
  const firstOfYear = `${new Date().getFullYear()}-01-01`;

  const [from, setFrom] = useState(firstOfYear);
  const [to, setTo] = useState(today);
  const [type, setType] = useState<ReportType>('invoices');
  const [format, setFormat] = useState<ReportFormat>('csv');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What is on screen, with the choices it was loaded for.
  const [shown, setShown] = useState<{ rows: TaxRow[]; type: ReportType; from: string; to: string } | null>(null);
  const [showing, setShowing] = useState(false);

  const handleShow = async () => {
    setError(null);
    setShowing(true);
    try {
      setShown({ rows: await fetchTaxRows(from, to, type), type, from, to });
    } catch {
      setError(t('taxReports.showError'));
    } finally {
      setShowing(false);
    }
  };

  const handleExport = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { blob, filename } = await fetchTaxReport(from, to, type, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('taxReports.exportError'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ padding: '24px 32px' }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>
        {t('taxReports.title')}
      </h1>
      <p style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 24 }}>
        {t('taxReports.description')}
      </p>

      <form onSubmit={handleExport} style={card}>
        {error && (
          <div style={{
            padding: '10px 14px',
            borderRadius: 6,
            marginBottom: 16,
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
            fontSize: 14,
          }}>
            {error}
          </div>
        )}

        <div style={row}>
          <div style={fieldGroup}>
            <label htmlFor={`${fieldId}-1`} style={labelStyle}>{t('taxReports.from')}</label>
            <input id={`${fieldId}-1`}
              style={inputStyle}
              type="date"
              value={from}
              required
              onChange={e => setFrom(e.target.value)}
            />
          </div>
          <div style={fieldGroup}>
            <label htmlFor={`${fieldId}-2`} style={labelStyle}>{t('taxReports.to')}</label>
            <input id={`${fieldId}-2`}
              style={inputStyle}
              type="date"
              value={to}
              required
              onChange={e => setTo(e.target.value)}
            />
          </div>
        </div>

        <div style={row}>
          <div style={fieldGroup}>
            <label htmlFor={`${fieldId}-3`} style={labelStyle}>{t('taxReports.type')}</label>
            <select id={`${fieldId}-3`}
              style={selectStyle}
              value={type}
              onChange={e => setType(e.target.value as ReportType)}
            >
              <option value="invoices">{t('taxReports.typeInvoices')}</option>
              <option value="payments">{t('taxReports.typePayments')}</option>
              <option value="credit_notes">{t('taxReports.typeCreditNotes')}</option>
            </select>
          </div>
          <div style={fieldGroup}>
            <label htmlFor={`${fieldId}-4`} style={labelStyle}>{t('taxReports.format')}</label>
            <select id={`${fieldId}-4`}
              style={selectStyle}
              value={format}
              onChange={e => setFormat(e.target.value as ReportFormat)}
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button type="button" style={exportBtn} disabled={showing || !from || !to} onClick={() => { void handleShow(); }}>
            {showing ? t('common.loading') : t('taxReports.show')}
          </button>
          <button type="submit" style={{ ...exportBtn, background: 'var(--bg-card)', color: 'var(--text)', border: '1px solid var(--border-strong)' }} disabled={loading}>
            {loading ? t('common.loading') : t('taxReports.export')}
          </button>
        </div>
      </form>

      {shown && (
        <section style={{ marginTop: 24 }} aria-label={t('taxReports.resultLabel')}>
          <h2 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 4px' }}>
            {t(`taxReports.resultTitle.${shown.type}`)} · {shown.from} → {shown.to}
          </h2>
          {shown.rows.length === 0 ? (
            <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>{t('taxReports.noData')}</p>
          ) : (
            <>
              <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: '0 0 12px' }}>{t('taxReports.recordCount', { count: shown.rows.length })}</p>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
                {totalsByCurrency(shown.rows, shown.type).flatMap(({ currency, sums }) => Object.entries(sums).map(([key, sum]) => (
                  <div key={`${currency}-${key}`} style={{ ...card, padding: '12px 16px', maxWidth: 'none', minWidth: 150 }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t(`taxReports.columns.${key}`)}{currency ? ` (${currency})` : ''}</div>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>{formatMoney(sum, currency || undefined)}</div>
                  </div>
                )))}
              </div>
              <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: 8 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr>
                      {COLUMNS[shown.type].map(c => (
                        <th key={c.key} style={{ textAlign: c.money ? 'right' : 'left', padding: '8px 12px', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{t(`taxReports.columns.${c.key}`)}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.rows.slice(0, SHOWN_ROWS).map((r, i) => (
                      <tr key={String(r.id ?? i)}>
                        {COLUMNS[shown.type].map(c => {
                          const v = r[c.key];
                          const text = v === null || v === undefined || v === '' ? '—'
                            : c.money ? formatMoney(v, r.currency ? String(r.currency) : undefined)
                              : c.date ? String(v).slice(0, 10) : String(v);
                          return <td key={c.key} style={{ textAlign: c.money ? 'right' : 'left', padding: '7px 12px', borderBottom: '1px solid var(--border)', whiteSpace: 'nowrap' }}>{text}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {shown.rows.length > SHOWN_ROWS && (
                <p style={{ color: 'var(--text-muted)', fontSize: 13, marginTop: 8 }}>{t('taxReports.firstRows', { shown: SHOWN_ROWS, total: shown.rows.length })}</p>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
