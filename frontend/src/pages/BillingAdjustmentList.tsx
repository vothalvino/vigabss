// =============================================================================
// VigaBSS 5.0 — Billing Adjustments (§2.5 Billing+)
// =============================================================================
// Read-mostly billing reports page for manual adjustments:
//   • Table: ID, client, what it is about, type, amount, the document it
//     issued, reason, approver, date
//   • A credit issues a credit note and a charge issues an invoice. The form
//     picks the client by search and the invoice from that client's own, and
//     shows what the client owes before and after.
//   • "Manual Adjustment" button (requires billing_adjustments.create)
// =============================================================================

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { apiFetch } from '@/api/apiFetch';
import { ClientPicker } from '@/components/ClientPicker';
import { formatMoney } from '@/lib/money';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { styles } from './crudStyles';
import { useCasePrefill, type CasePrefill } from './billingCase';
import {
  extractApiError,
  overlay,
  modalBox,
  errorBox,
  labelStyle,
  inputStyle,
  submitBtn,
  cancelBtn,
} from '@/components/ClientFormModal';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface BillingAdjustment {
  id: number;
  client_id: number;
  client_name?: string | null;
  entity_type: string;
  entity_id: number;
  entity_label?: string | null;
  adjustment_type: string;
  amount_delta: string;
  reason: string;
  approved_by: number | null;
  approved_by_name?: string | null;
  credit_note_id?: number | null;
  credit_note_number?: string | null;
  credit_note_status?: string | null;
  cfdi_status?: string | null;
  invoice_stamped?: boolean;
  invoice_id?: number | null;
  invoice_number?: string | null;
  created_by: number | null;
  created_at: string;
}

interface AdjustmentsResponse {
  data: BillingAdjustment[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

const PAGE_SIZE = 25;
const ADJUSTMENT_TYPES = ['correction', 'discount', 'outage_credit', 'late_fee_waiver', 'write_off', 'other'] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtDelta(delta: string | null | undefined): string {
  if (!delta) return '—';
  const n = parseFloat(delta);
  if (Number.isNaN(n)) return delta;
  const formatted = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
  return n < 0 ? `-${formatted}` : `+${formatted}`;
}

// ---------------------------------------------------------------------------
// Create Adjustment Modal
// ---------------------------------------------------------------------------

type Subject = typeof FORM_SUBJECTS[number];
type AdjustmentType = typeof ADJUSTMENT_TYPES[number];

interface InvoiceRow {
  id: number;
  invoice_number?: string | null;
  issue_date?: string | null;
  total?: string | null;
  currency?: string | null;
  status?: string | null;
}

interface RecordOption { id: number; label: string }

interface Preview {
  balance: number | null;
  currency: string | null;
  mixed_currency: boolean;
  outage_bonus_percent: number;
  invoice: null | {
    id: number; total: number; open_amount: number; creditable: number; currency: string;
    stamped: boolean; will_stamp: boolean; will_stamp_write_off: boolean;
  };
}

/** What saving returns about the document the adjustment issued. */
export interface AdjustmentResult {
  cfdi?: { state: string; error: string | null };
  credit_note?: { credit_note_number: string } | null;
}

// An adjustment is about an invoice or the account; these can only be credits.
const FORM_SUBJECTS = ['invoice', 'balance'] as const;
const CREDIT_ONLY: readonly AdjustmentType[] = ['late_fee_waiver', 'discount', 'write_off', 'outage_credit'];
const CREDITABLE = ['issued', 'sent', 'overdue', 'paid'];

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The client's invoices that can carry an adjustment, newest first. */
async function fetchInvoices(clientId: number): Promise<RecordOption[]> {
  const res = await apiFetch<{ data: InvoiceRow[] }>(`/invoices?client_id=${clientId}&limit=100&order_by=id&order=DESC`);
  return (res.data ?? []).filter(row => !row.status || CREDITABLE.includes(row.status)).map(row => {
    const date = (row.issue_date || '').slice(0, 10);
    return { id: row.id, label: [row.invoice_number || `#${row.id}`, date, formatMoney(row.total, row.currency)].filter(Boolean).join(' · ') };
  });
}

async function fetchPreview(clientId: number, invoiceId: string): Promise<Preview> {
  const res = await apiFetch<{ data: Preview }>(`/billing-adjustments/preview?client_id=${clientId}${invoiceId ? `&invoice_id=${invoiceId}` : ''}`);
  return res.data;
}

/** The credit for days without service: their share of the invoice, plus the bonus. */
export function outageCredit(total: number, daysOut: number, daysInPeriod: number, bonusPercent: number): number {
  if (!(total > 0) || !(daysOut > 0) || !(daysInPeriod > 0)) return 0;
  const share = total * Math.min(daysOut, daysInPeriod) / daysInPeriod;
  return round2(share * (1 + bonusPercent / 100));
}

function CreateAdjustmentModal({ prefill, onClose, onCreated }: { prefill?: CasePrefill | null; onClose: () => void; onCreated: (result: AdjustmentResult) => void }) {
  const { t } = useTranslation();
  const [clientId, setClientId] = useState<number | ''>(prefill ? prefill.clientId : '');
  const [subject, setSubject] = useState<Subject>('invoice');
  const [recordId, setRecordId] = useState(prefill?.invoiceId ? String(prefill.invoiceId) : '');
  const [adjustmentType, setAdjustmentType] = useState<AdjustmentType>('correction');
  const [chosenDirection, setDirection] = useState<'credit' | 'charge'>('credit');
  const [amount, setAmount] = useState('');
  const [daysOut, setDaysOut] = useState('');
  const [daysInPeriod, setDaysInPeriod] = useState('30');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const needsRecord = subject === 'invoice';
  const creditOnly = CREDIT_ONLY.includes(adjustmentType);
  const direction = creditOnly ? 'credit' : chosenDirection;
  const records = useQuery({
    queryKey: ['billing-adjustments', 'invoices', clientId],
    queryFn: () => fetchInvoices(clientId as number),
    enabled: needsRecord && clientId !== '',
  });
  const subjectReady = clientId !== '' && (!needsRecord || recordId !== '');
  const preview = useQuery({
    queryKey: ['billing-adjustments', 'preview', clientId, needsRecord ? recordId : ''],
    queryFn: () => fetchPreview(clientId as number, needsRecord ? recordId : ''),
    enabled: subjectReady,
  });
  const info = subjectReady ? preview.data : undefined;
  const value = parseFloat(amount);
  const money = (n: number) => formatMoney(n, info?.invoice?.currency ?? info?.currency);
  const overCredit = direction === 'credit' && !!info?.invoice && value > info.invoice.creditable + 0.005;
  const suggested = adjustmentType === 'outage_credit' && info?.invoice
    ? Math.min(info.invoice.creditable, outageCredit(info.invoice.total, parseFloat(daysOut), parseFloat(daysInPeriod), info.outage_bonus_percent))
    : 0;

  const mutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        client_id: clientId,
        entity_type: subject,
        adjustment_type: adjustmentType,
        // Positive is a credit to the client, negative a charge.
        amount_delta: direction === 'credit' ? Math.abs(value) : -Math.abs(value),
        reason: reason.trim(),
      };
      if (needsRecord) body.entity_id = parseInt(recordId, 10);
      const { data, error: e } = await api.POST('/billing-adjustments', { body: body });
      if (e) throw new Error(extractApiError(e, t('billingAdjustments.form.failed')));
      return (data as { data?: AdjustmentResult } | undefined)?.data ?? {};
    },
    onSuccess: (result: AdjustmentResult) => { onCreated(result); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : t('billingAdjustments.form.failed')),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (clientId === '' || (needsRecord && !recordId) || !(value > 0) || !reason.trim()) {
      setError(t('billingAdjustments.form.required'));
      return;
    }
    if (overCredit) {
      setError(t('billingAdjustments.form.overCredit', { amount: money(info!.invoice!.creditable) }));
      return;
    }
    mutation.mutate();
  }

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('billingAdjustments.newAdjustment')}>
      <div style={{ ...modalBox, width: 520, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 1rem' }}>{t('billingAdjustments.newAdjustment')}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <ClientPicker
            value={clientId}
            initialName={prefill ? (prefill.clientName ?? `#${prefill.clientId}`) : undefined}
            onChange={(id) => { setClientId(id > 0 ? id : ''); setRecordId(''); }}
          />

          <label style={labelStyle} htmlFor="adj-subject">{t('billingAdjustments.form.about')} *</label>
          <select id="adj-subject" style={inputStyle} value={subject}
            onChange={e => { setSubject(e.target.value as Subject); setRecordId(''); }}>
            {FORM_SUBJECTS.map(et => (
              <option key={et} value={et}>{t(`billingAdjustments.entityType.${et}`)}</option>
            ))}
          </select>

          {needsRecord && (
            <>
              <label style={labelStyle} htmlFor="adj-record">{t('billingAdjustments.entityType.invoice')} *</label>
              {clientId === '' ? (
                <p style={hintStyle}>{t('billingAdjustments.form.pickClientFirst')}</p>
              ) : records.isLoading ? (
                <p style={hintStyle}>{t('common.loading')}</p>
              ) : records.isError ? (
                <p style={{ ...hintStyle, color: 'var(--danger)' }}>{t('billingAdjustments.form.recordsFailed')}</p>
              ) : (records.data ?? []).length === 0 ? (
                <p style={hintStyle}>{t('billingAdjustments.form.noRecords')}</p>
              ) : (
                <select id="adj-record" style={inputStyle} value={recordId} required onChange={e => setRecordId(e.target.value)}>
                  <option value="">{t('billingAdjustments.form.chooseRecord')}</option>
                  {(records.data ?? []).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              )}
            </>
          )}

          <label style={labelStyle} htmlFor="adj-type">{t('billingAdjustments.form.adjustmentType')} *</label>
          <select id="adj-type" style={inputStyle} value={adjustmentType} onChange={e => setAdjustmentType(e.target.value as AdjustmentType)}>
            {ADJUSTMENT_TYPES.map(at => (
              <option key={at} value={at}>{t(`billingAdjustments.adjustmentType.${at}`)}</option>
            ))}
          </select>

          {!creditOnly && (
            <>
              <label style={labelStyle} htmlFor="adj-direction">{t('billingAdjustments.form.direction')} *</label>
              <select id="adj-direction" style={inputStyle} value={direction} onChange={e => setDirection(e.target.value as 'credit' | 'charge')}>
                <option value="credit">{t('billingAdjustments.form.credit')}</option>
                <option value="charge">{t('billingAdjustments.form.charge')}</option>
              </select>
            </>
          )}

          {adjustmentType === 'outage_credit' && needsRecord && (
            <div style={helperBox}>
              <div style={{ display: 'flex', gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle} htmlFor="adj-days-out">{t('billingAdjustments.outage.daysOut')}</label>
                  <input id="adj-days-out" style={inputStyle} type="number" min={0} step={0.5} value={daysOut} onChange={e => setDaysOut(e.target.value)} />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle} htmlFor="adj-days-period">{t('billingAdjustments.outage.daysInPeriod')}</label>
                  <input id="adj-days-period" style={inputStyle} type="number" min={1} value={daysInPeriod} onChange={e => setDaysInPeriod(e.target.value)} />
                </div>
              </div>
              {info?.invoice && suggested > 0 ? (
                <p style={{ ...hintStyle, marginBottom: 0 }}>
                  {t('billingAdjustments.outage.suggested', { amount: money(suggested), percent: info.outage_bonus_percent })}{' '}
                  <button type="button" style={linkBtn} onClick={() => setAmount(suggested.toFixed(2))}>{t('billingAdjustments.outage.use')}</button>
                </p>
              ) : (
                <p style={{ ...hintStyle, marginBottom: 0 }}>{t('billingAdjustments.outage.hint')}</p>
              )}
            </div>
          )}

          <label style={labelStyle} htmlFor="adj-amount">{t('billingAdjustments.form.amount')} *</label>
          <input id="adj-amount" style={inputStyle} type="number" step={0.01} min={0.01} value={amount} required
            onChange={e => setAmount(e.target.value)} />

          <label style={labelStyle} htmlFor="adj-reason">{t('billingAdjustments.form.reason')} *</label>
          <textarea id="adj-reason" style={{ ...inputStyle, height: 80, resize: 'vertical' as const }} value={reason} required
            onChange={e => setReason(e.target.value)} />

          {info && (
            <div style={helperBox} role="status">
              {info.invoice && (
                <p style={previewLine}>
                  {t('billingAdjustments.preview.invoice', { open: money(info.invoice.open_amount), creditable: money(info.invoice.creditable) })}
                </p>
              )}
              {info.mixed_currency || info.balance === null ? (
                <p style={previewLine}>{t('billingAdjustments.preview.mixedCurrency')}</p>
              ) : (
                <p style={previewLine}>
                  {t('billingAdjustments.preview.now', { amount: formatMoney(info.balance, info.currency) })}
                  {value > 0 && ` ${t('billingAdjustments.preview.after', {
                    amount: formatMoney(round2(info.balance + (direction === 'credit' ? -value : value)), info.currency),
                  })}`}
                </p>
              )}
              <p style={previewLine}>
                {direction === 'charge'
                  ? t('billingAdjustments.preview.charge')
                  : !info.invoice
                    ? t('billingAdjustments.preview.accountCredit')
                    : !info.invoice.stamped
                      ? t('billingAdjustments.preview.creditNote')
                      : (adjustmentType === 'write_off' ? info.invoice.will_stamp_write_off : info.invoice.will_stamp)
                        ? t('billingAdjustments.preview.egreso')
                        : t('billingAdjustments.preview.noEgreso')}
              </p>
              {overCredit && (
                <p style={{ ...previewLine, color: 'var(--danger)' }}>
                  {t('billingAdjustments.form.overCredit', { amount: money(info.invoice!.creditable) })}
                </p>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('common.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? t('common.saving') : t('billingAdjustments.newAdjustment')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const hintStyle: React.CSSProperties = { margin: '0 0 0.75rem', fontSize: '0.875rem', color: 'var(--text-secondary)' };
const helperBox: React.CSSProperties = {
  margin: '0.75rem 0', padding: '10px 12px', border: '1px solid var(--border, #e5e7eb)', borderRadius: 6,
};
const previewLine: React.CSSProperties = { margin: '0 0 0.25rem', fontSize: '0.875rem' };
const linkBtn: React.CSSProperties = {
  background: 'none', border: 'none', padding: 0, color: 'var(--primary, #2563eb)', cursor: 'pointer', textDecoration: 'underline', font: 'inherit',
};

// ---------------------------------------------------------------------------
// The document an adjustment issued
// ---------------------------------------------------------------------------

function IssuedDocument({ adj }: { adj: BillingAdjustment }) {
  const { t } = useTranslation();
  if (adj.invoice_number) return <Link to="/invoices">{adj.invoice_number}</Link>;
  if (!adj.credit_note_number) return <span style={{ color: 'var(--text-muted)' }}>{t('billingAdjustments.document.none')}</span>;
  const cancelled = adj.credit_note_status === 'cancelled';
  return (
    <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <Link to="/credit-notes">{adj.credit_note_number}</Link>
      {cancelled && <Badge tone="neutral">{t('billingAdjustments.document.cancelled')}</Badge>}
      {!cancelled && adj.cfdi_status === 'vigente' && <Badge tone="success">{t('billingAdjustments.document.stamped')}</Badge>}
      {!cancelled && adj.invoice_stamped && adj.cfdi_status !== 'vigente' && (
        <Badge tone="warning">{t('billingAdjustments.document.notStamped')}</Badge>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// BillingAdjustmentList
// ---------------------------------------------------------------------------

export function BillingAdjustmentList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState('');

  const canCreate = can(user, 'billing_adjustments.create');
  // Arriving from a dispute opens the form with its client and invoice chosen.
  const prefill = useCasePrefill();
  const [showCreate, setShowCreate] = useState(prefill !== null && canCreate);
  const [usePrefill, setUsePrefill] = useState(prefill !== null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['billing-adjustments', page],
    queryFn: async () => {
      const res = await api.GET('/billing-adjustments', {
        params: { query: { page, limit: PAGE_SIZE } as never },
      });
      if (res.error) throw new Error('Failed to load billing adjustments');
      return res.data as unknown as AdjustmentsResponse;
    },
  });

  const adjustments = data?.data ?? [];
  const meta = data?.meta;
  const totalPages = meta?.totalPages ?? (meta ? Math.max(1, Math.ceil(meta.total / meta.limit)) : 1);

  const created = (result: AdjustmentResult) => {
    qc.invalidateQueries({ queryKey: ['billing-adjustments'] });
    // The credit stands either way; say so when its CFDI did not go through.
    setNotice(result.cfdi?.state === 'pending'
      ? t('billingAdjustments.cfdiPendingNotice', { number: result.credit_note?.credit_note_number ?? '', error: result.cfdi.error ?? '' })
      : '');
  };

  const COLS = [
    t('billingAdjustments.columns.id'),
    t('billingAdjustments.columns.client'),
    t('billingAdjustments.columns.about'),
    t('billingAdjustments.columns.adjustmentType'),
    t('billingAdjustments.columns.amount'),
    t('billingAdjustments.columns.document'),
    t('billingAdjustments.columns.reason'),
    t('billingAdjustments.columns.approvedBy'),
    t('billingAdjustments.columns.createdAt'),
  ];

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('billingAdjustments.title')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.billingAdjustmentList.total')}</span>}

        {canCreate && (
          <button type="button" style={{ ...styles.btnPrimary, marginLeft: 'auto' }} onClick={() => setShowCreate(true)}>
            + {t('billingAdjustments.newAdjustment')}
          </button>
        )}
      </div>
      {notice && (
        <div role="alert" style={{ ...errorBox, display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ flex: 1 }}>{notice}</span>
          <button type="button" style={cancelBtn} onClick={() => setNotice('')}>{t('common.close')}</button>
        </div>
      )}

      <div style={styles.tableCard}>
        {isLoading ? (
          <p style={styles.msg}>{t('common.loading')}</p>
        ) : isError ? (
          <p style={styles.msgError}>{t('ui.billingAdjustmentList.failedToLoadBillingAdjustments')}</p>
        ) : adjustments.length === 0 ? (
          <p style={styles.msg}>{t('ui.billingAdjustmentList.noBillingAdjustmentsFound')}</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>{COLS.map((h, i) => <th key={i} style={styles.th}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {adjustments.map(adj => {
                    const delta = parseFloat(adj.amount_delta);
                    const deltaColor = Number.isNaN(delta) ? 'var(--text-secondary)' : delta < 0 ? 'var(--danger)' : 'var(--success)';
                    return (
                      <tr key={adj.id} style={styles.tr}>
                        <td style={styles.td}>#{adj.id}</td>
                        <td style={styles.td}>
                          <Link to={`/clients/${adj.client_id}`}>{adj.client_name || `#${adj.client_id}`}</Link>
                        </td>
                        <td style={styles.td}>
                          {t(`billingAdjustments.entityType.${adj.entity_type}`)}
                          {adj.entity_type !== 'balance' && ` ${adj.entity_label || `#${adj.entity_id}`}`}
                        </td>
                        <td style={styles.td}>{t(`billingAdjustments.adjustmentType.${adj.adjustment_type}`)}</td>
                        <td style={{ ...styles.td, fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: deltaColor }}>
                          {fmtDelta(adj.amount_delta)}
                        </td>
                        <td style={styles.td}><IssuedDocument adj={adj} /></td>
                        <td style={{ ...styles.td, maxWidth: 200, color: 'var(--text-secondary)' }} title={adj.reason}>
                          {adj.reason.length > 50 ? adj.reason.slice(0, 50) + '…' : adj.reason}
                        </td>
                        <td style={{ ...styles.td, color: 'var(--text-muted)' }}>{adj.approved_by_name || (adj.approved_by ? `#${adj.approved_by}` : '—')}</td>
                        <td style={{ ...styles.td, color: 'var(--text-muted)' }}>{fmt(adj.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                  {t('ui.billingAdjustmentList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.billingAdjustmentList.page')}{page} {t('ui.billingAdjustmentList.of')}{totalPages}</span>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>
                  {t('ui.billingAdjustmentList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showCreate && (
        <CreateAdjustmentModal prefill={usePrefill ? prefill : null} onClose={() => { setShowCreate(false); setUsePrefill(false); }} onCreated={created} />
      )}
    </div>
  );
}
