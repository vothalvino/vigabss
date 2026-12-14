// =============================================================================
// VigaBSS 5.0 — Billing Adjustments (§2.5 Billing+)
// =============================================================================
// Read-mostly billing reports page for manual adjustments:
//   • Table: ID, client, what it is about, type, amount, reason, approver, date
//   • The form picks the client by search and the record from that client's own
//   • "Manual Adjustment" button (requires billing_adjustments.create)
// =============================================================================

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { NotAppliedNotice } from '@/components/NotAppliedNotice';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { apiFetch } from '@/api/apiFetch';
import { ClientPicker } from '@/components/ClientPicker';
import { formatMoney } from '@/lib/money';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { styles } from './crudStyles';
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
  created_by: number | null;
  created_at: string;
}

interface AdjustmentsResponse {
  data: BillingAdjustment[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

const PAGE_SIZE = 25;
const ENTITY_TYPES = ['invoice', 'payment', 'credit_note', 'balance'] as const;
const ADJUSTMENT_TYPES = ['late_fee_waiver', 'discount', 'correction', 'write_off', 'other'] as const;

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

type Subject = typeof ENTITY_TYPES[number];

interface RecordOption { id: number; label: string }

interface SubjectRow {
  id: number;
  invoice_number?: string | null;
  credit_note_number?: string | null;
  reference_number?: string | null;
  issue_date?: string | null;
  payment_date?: string | null;
  total?: string | null;
  amount?: string | null;
  currency?: string | null;
}

const RECORD_PATHS: Record<Exclude<Subject, 'balance'>, string> = {
  invoice: 'invoices',
  payment: 'payments',
  credit_note: 'credit-notes',
};

/** The client's own invoices, payments or credit notes, newest first. */
async function fetchRecords(subject: Exclude<Subject, 'balance'>, clientId: number): Promise<RecordOption[]> {
  const res = await apiFetch<{ data: SubjectRow[] }>(`/${RECORD_PATHS[subject]}?client_id=${clientId}&limit=100&order_by=id&order=DESC`);
  return (res.data ?? []).map(row => {
    const name = row.invoice_number || row.credit_note_number || row.reference_number || `#${row.id}`;
    const date = (row.issue_date || row.payment_date || '').slice(0, 10);
    const money = formatMoney(row.total ?? row.amount, row.currency);
    return { id: row.id, label: [name, date, money].filter(Boolean).join(' · ') };
  });
}

function CreateAdjustmentModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useTranslation();
  const [clientId, setClientId] = useState<number | ''>('');
  const [subject, setSubject] = useState<Subject>('invoice');
  const [recordId, setRecordId] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<typeof ADJUSTMENT_TYPES[number]>('correction');
  const [direction, setDirection] = useState<'credit' | 'charge'>('credit');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const needsRecord = subject !== 'balance';
  const records = useQuery({
    queryKey: ['billing-adjustments', 'records', subject, clientId],
    queryFn: () => fetchRecords(subject as Exclude<Subject, 'balance'>, clientId as number),
    enabled: needsRecord && clientId !== '',
  });

  const mutation = useMutation({
    mutationFn: async () => {
      const value = Math.abs(parseFloat(amount));
      const body: Record<string, unknown> = {
        client_id: clientId,
        entity_type: subject,
        adjustment_type: adjustmentType,
        // Positive is a credit to the client, negative a charge.
        amount_delta: direction === 'credit' ? value : -value,
        reason: reason.trim(),
      };
      if (needsRecord) body.entity_id = parseInt(recordId, 10);
      const { error: e } = await api.POST('/billing-adjustments', { body: body });
      if (e) throw new Error(extractApiError(e, t('billingAdjustments.form.failed')));
    },
    onSuccess: () => { onCreated(); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : t('billingAdjustments.form.failed')),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const value = parseFloat(amount);
    if (clientId === '' || (needsRecord && !recordId) || !(value > 0) || !reason.trim()) {
      setError(t('billingAdjustments.form.required'));
      return;
    }
    mutation.mutate();
  }

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('billingAdjustments.newAdjustment')}>
      <div style={{ ...modalBox, width: 500 }}>
        <h3 style={{ margin: '0 0 1rem' }}>{t('billingAdjustments.newAdjustment')}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <ClientPicker
            value={clientId}
            onChange={(id) => { setClientId(id > 0 ? id : ''); setRecordId(''); }}
          />

          <label style={labelStyle} htmlFor="adj-subject">{t('billingAdjustments.form.about')} *</label>
          <select id="adj-subject" style={inputStyle} value={subject}
            onChange={e => { setSubject(e.target.value as Subject); setRecordId(''); }}>
            {ENTITY_TYPES.map(et => (
              <option key={et} value={et}>{t(`billingAdjustments.entityType.${et}`)}</option>
            ))}
          </select>

          {needsRecord && (
            <>
              <label style={labelStyle} htmlFor="adj-record">{t(`billingAdjustments.entityType.${subject}`)} *</label>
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
          <select id="adj-type" style={inputStyle} value={adjustmentType} onChange={e => setAdjustmentType(e.target.value as typeof ADJUSTMENT_TYPES[number])}>
            {ADJUSTMENT_TYPES.map(at => (
              <option key={at} value={at}>{t(`billingAdjustments.adjustmentType.${at}`)}</option>
            ))}
          </select>

          <label style={labelStyle} htmlFor="adj-direction">{t('billingAdjustments.form.direction')} *</label>
          <select id="adj-direction" style={inputStyle} value={direction} onChange={e => setDirection(e.target.value as 'credit' | 'charge')}>
            <option value="credit">{t('billingAdjustments.form.credit')}</option>
            <option value="charge">{t('billingAdjustments.form.charge')}</option>
          </select>

          <label style={labelStyle} htmlFor="adj-amount">{t('billingAdjustments.form.amount')} *</label>
          <input id="adj-amount" style={inputStyle} type="number" step={0.01} min={0.01} value={amount} required
            onChange={e => setAmount(e.target.value)} />

          <label style={labelStyle} htmlFor="adj-reason">{t('billingAdjustments.form.reason')} *</label>
          <textarea id="adj-reason" style={{ ...inputStyle, height: 80, resize: 'vertical' as const }} value={reason} required
            onChange={e => setReason(e.target.value)} />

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

// ---------------------------------------------------------------------------
// BillingAdjustmentList
// ---------------------------------------------------------------------------

export function BillingAdjustmentList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);

  const canCreate = can(user, 'billing_adjustments.create');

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

  const refresh = () => qc.invalidateQueries({ queryKey: ['billing-adjustments'] });

  const COLS = [
    t('billingAdjustments.columns.id'),
    t('billingAdjustments.columns.client'),
    t('billingAdjustments.columns.about'),
    t('billingAdjustments.columns.adjustmentType'),
    t('billingAdjustments.columns.amount'),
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
      <NotAppliedNotice detail={t('notApplied.billingAdjustments')} />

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
        <CreateAdjustmentModal onClose={() => setShowCreate(false)} onCreated={refresh} />
      )}
    </div>
  );
}
