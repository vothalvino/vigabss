// =============================================================================
// VigaBSS 5.0 — Chargebacks (§2.5 Billing+)
// =============================================================================
// Page for chargeback management:
//   • Table: ID, Payment ID, Gateway, Gateway Dispute ID, Amount, Currency,
//     Status, Due By, Created At
//   • Status filter dropdown
//   • Due-by date highlighting (red if past due and status is received/evidence_submitted)
//   • "Manual Chargeback" button (requires chargebacks.create)
//   • Per-row "Update" button (requires chargebacks.update)
// =============================================================================

import { apiFetch } from '@/api/apiFetch';
import { RecordLink } from '@/components/RecordLink';
import { ClientPicker } from '@/components/ClientPicker';
import { useClientNames } from '@/api/clientNames';
import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useOrgCurrency } from '@/auth/useOrgCurrency';
import { styles } from './crudStyles';
import { CaseLink, ShownNotice, useShownId } from './billingCase';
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

interface ClientPayment { id: number; amount: string; currency: string | null; payment_date: string | null }

interface Chargeback {
  id: number;
  payment_id: number | null;
  /** The client of the payment (null when no payment is linked). */
  client_id?: number | null;
  gateway: string | null;
  gateway_dispute_id: string | null;
  amount: string;
  currency: string;
  status: string;
  due_by: string | null;
  reason_code: string | null;
  outcome_notes: string | null;
  /** The refund request that settles it, set by staff. */
  linked_refund_request_id?: number | null;
  /** A dispute about the same payment, when there is one. */
  dispute_id?: number | null;
  created_at: string;
}

interface ChargebacksResponse {
  data: Chargeback[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

const PAGE_SIZE = 25;
const CHARGEBACK_STATUSES = ['received', 'evidence_submitted', 'won', 'lost', 'accepted'] as const;
const OVERDUE_STATUSES = new Set(['received', 'evidence_submitted']);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function fmtDatetime(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtAmount(amount: string | null | undefined): string {
  if (!amount) return '—';
  const n = parseFloat(amount);
  if (Number.isNaN(n)) return amount;
  return new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
}

function isPastDue(dueBy: string | null): boolean {
  if (!dueBy) return false;
  return new Date(dueBy) < new Date();
}

// ---------------------------------------------------------------------------
// Status Badge
// ---------------------------------------------------------------------------

function ChargebackStatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    received:           { bg: 'var(--info-soft)', color: 'var(--info)' },
    evidence_submitted: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    won:                { bg: 'var(--success-soft)', color: 'var(--success)' },
    lost:               { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    accepted:           { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
  };
  const s = map[status] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{ background: s.bg, color: s.color, padding: '2px 8px', borderRadius: 12, fontSize: '0.72rem', fontWeight: 600 }}>
      {status.replace('_', ' ')}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Create Chargeback Modal
// ---------------------------------------------------------------------------

function CreateChargebackModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const { t } = useTranslation();
  // Prime from the active org's currency (mirrors RecordPaymentModal, #417) —
  // a hardcoded 'USD' here was SENT to the API, overriding the backend's
  // org-currency default for every UI-created chargeback.
  const orgCurrency = useOrgCurrency();
  const [paymentId, setPaymentId] = useState('');
  // The payment is chosen from the client's own payments, not typed as a number.
  const [clientId, setClientId] = useState<number | ''>('');
  const paymentsQ = useQuery({
    queryKey: ['chargeback-client-payments', clientId],
    enabled: clientId !== '',
    queryFn: async () => {
      const body = await apiFetch<{ data: ClientPayment[] }>(`/payments?client_id=${clientId}&limit=50&order_by=id&order=DESC`);
      return body.data ?? [];
    },
  });
  const [gateway, setGateway] = useState('');
  const [gatewayDisputeId, setGatewayDisputeId] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState(orgCurrency);
  const [reasonCode, setReasonCode] = useState('');
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = {
        amount: parseFloat(amount),
        currency: currency.trim() || orgCurrency,
      };
      if (paymentId.trim()) body.payment_id = parseInt(paymentId, 10);
      if (gateway.trim()) body.gateway = gateway.trim();
      if (gatewayDisputeId.trim()) body.gateway_dispute_id = gatewayDisputeId.trim();
      if (reasonCode.trim()) body.reason_code = reasonCode.trim();
      const { error: e } = await api.POST('/chargebacks', { body: body });
      if (e) throw new Error(extractApiError(e, 'Failed to create chargeback'));
    },
    onSuccess: () => { onCreated(); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : 'Failed to create chargeback'),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!amount) { setError('Amount is required.'); return; }
    mutation.mutate();
  }

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('chargebacks.newChargeback')}>
      <div style={{ ...modalBox, width: 480 }}>
        <h3 style={{ margin: '0 0 1rem' }}>{t('chargebacks.newChargeback')}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <ClientPicker
            value={clientId}
            required={false}
            onChange={(id) => { setClientId(id || ''); setPaymentId(''); }}
          />

          <label style={labelStyle} htmlFor="chargeback-payment">{t('chargebacks.form.payment')}</label>
          <select id="chargeback-payment" style={inputStyle} value={paymentId} disabled={clientId === ''}
            onChange={e => {
              setPaymentId(e.target.value);
              const chosen = (paymentsQ.data ?? []).find(p => String(p.id) === e.target.value);
              if (chosen && !amount) setAmount(String(Number(chosen.amount)));
            }}>
            <option value="">
              {clientId === '' ? t('chargebacks.form.pickClientFirst')
                : paymentsQ.isLoading ? t('common.loading')
                  : (paymentsQ.data ?? []).length === 0 ? t('chargebacks.form.noPayments') : t('chargebacks.form.choosePayment')}
            </option>
            {(paymentsQ.data ?? []).map(p => (
              <option key={p.id} value={p.id}>
                #{p.id} · {String(p.payment_date ?? '').slice(0, 10)} · {fmtAmount(p.amount)} {p.currency ?? ''}
              </option>
            ))}
          </select>

          <label style={labelStyle}>{t('chargebacks.form.gateway')}</label>
          <input style={inputStyle} type="text" value={gateway}
            onChange={e => setGateway(e.target.value)} />

          <label style={labelStyle}>{t('chargebacks.form.gatewayDisputeId')}</label>
          <input style={inputStyle} type="text" value={gatewayDisputeId}
            onChange={e => setGatewayDisputeId(e.target.value)} />

          <label style={labelStyle}>{t('chargebacks.form.amount')} *</label>
          <input style={inputStyle} type="number" min={0} step={0.01} value={amount} required
            onChange={e => setAmount(e.target.value)} />

          <label style={labelStyle}>{t('chargebacks.form.currency')}</label>
          <input style={inputStyle} type="text" maxLength={3} value={currency}
            onChange={e => setCurrency(e.target.value.toUpperCase())} />

          <label style={labelStyle}>{t('chargebacks.form.reasonCode')}</label>
          <input style={inputStyle} type="text" value={reasonCode}
            onChange={e => setReasonCode(e.target.value)} />

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('common.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? t('common.saving') : t('chargebacks.newChargeback')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Update Chargeback Modal
// ---------------------------------------------------------------------------

function UpdateChargebackModal({
  chargeback,
  onClose,
  onUpdated,
}: {
  chargeback: Chargeback;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<typeof CHARGEBACK_STATUSES[number]>(
    (chargeback.status as typeof CHARGEBACK_STATUSES[number]) ?? 'received',
  );
  const [outcomeNotes, setOutcomeNotes] = useState(chargeback.outcome_notes ?? '');
  const [dueBy, setDueBy] = useState(
    chargeback.due_by ? chargeback.due_by.slice(0, 10) : '',
  );
  const [error, setError] = useState('');
  // The refund request that settles this chargeback: one of the client's.
  const { user } = useAuth();
  const canPickRefund = can(user, 'refund_requests.view') && !!chargeback.client_id;
  const linkedBefore = chargeback.linked_refund_request_id ?? null;
  const [refundId, setRefundId] = useState<number | null>(linkedBefore);
  const refunds = useQuery({
    queryKey: ['chargebacks', 'refund-requests', chargeback.client_id],
    queryFn: () => apiFetch<{ data: { id: number; amount: string; status: string }[] }>(`/refund-requests?client_id=${chargeback.client_id}&limit=100&order_by=id&order=DESC`),
    enabled: canPickRefund,
  });
  const refundOptions = refunds.data?.data ?? [];

  const mutation = useMutation({
    mutationFn: async () => {
      const id = chargeback.id;
      const body: Record<string, unknown> = { status };
      if (refundId !== linkedBefore) body.linked_refund_request_id = refundId;
      if (outcomeNotes.trim()) body.outcome_notes = outcomeNotes.trim();
      if (dueBy) body.due_by = dueBy;
      const { error: e } = await api.PUT(
        '/chargebacks/{id}',
        { params: { path: { id } }, body: body },
      );
      if (e) throw new Error(extractApiError(e, 'Failed to update chargeback'));
    },
    onSuccess: () => { onUpdated(); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : 'Failed to update chargeback'),
  });

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('chargebacks.updateModal.title')}>
      <div style={{ ...modalBox, width: 440 }}>
        <h3 style={{ margin: '0 0 1rem' }}>{t('chargebacks.updateModal.title')}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={e => { e.preventDefault(); setError(''); mutation.mutate(); }}>
          <label style={labelStyle}>{t('chargebacks.updateModal.status')} *</label>
          <select style={inputStyle} value={status} onChange={e => setStatus(e.target.value as typeof CHARGEBACK_STATUSES[number])}>
            {CHARGEBACK_STATUSES.map(s => (
              <option key={s} value={s}>{t(`chargebacks.status.${s}`)}</option>
            ))}
          </select>

          <label style={labelStyle}>{t('chargebacks.updateModal.outcomeNotes')}</label>
          <textarea style={{ ...inputStyle, height: 80, resize: 'vertical' as const }} value={outcomeNotes}
            onChange={e => setOutcomeNotes(e.target.value)} />

          <label style={labelStyle}>{t('chargebacks.updateModal.dueBy')}</label>
          <input style={inputStyle} type="date" value={dueBy}
            onChange={e => setDueBy(e.target.value)} />

          {canPickRefund && (
            <>
              <label style={labelStyle} htmlFor="chargeback-refund">{t('chargebacks.updateModal.refundRequest')}</label>
              <select id="chargeback-refund" style={inputStyle} value={refundId ?? ''} onChange={e => setRefundId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">{t('chargebacks.updateModal.noRefundRequest')}</option>
                {linkedBefore !== null && !refundOptions.some(r => r.id === linkedBefore) && <option value={linkedBefore}>#{linkedBefore}</option>}
                {refundOptions.map(r => (
                  <option key={r.id} value={r.id}>#{r.id} · {fmtAmount(r.amount)} · {t(`refundRequests.status.${r.status}`)}</option>
                ))}
              </select>
              {refunds.isSuccess && refundOptions.length === 0 && <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-muted)' }}>{t('chargebacks.updateModal.noRefundRequests')}</p>}
            </>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('common.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? t('common.saving') : t('chargebacks.update')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ChargebackList
// ---------------------------------------------------------------------------

export function ChargebackList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();

  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [updatingItem, setUpdatingItem] = useState<Chargeback | null>(null);

  const canCreate = can(user, 'chargebacks.create');
  const canUpdate = can(user, 'chargebacks.update');
  const [shownId, clearShown] = useShownId();

  const { data, isLoading, isError } = useQuery({
    queryKey: ['chargebacks', page, statusFilter, shownId],
    queryFn: async () => {
      const query: Record<string, unknown> = { page, limit: PAGE_SIZE };
      if (statusFilter) query.status = statusFilter;
      if (shownId !== null) query.id = shownId;
      const res = await api.GET('/chargebacks', {
        params: { query: query },
      });
      if (res.error) throw new Error('Failed to load chargebacks');
      return res.data as unknown as ChargebacksResponse;
    },
  });

  const chargebacks = data?.data ?? [];
  const clientNames = useClientNames(chargebacks.map(cb => cb.client_id));
  const meta = data?.meta;
  const totalPages = meta?.totalPages ?? (meta ? Math.max(1, Math.ceil(meta.total / meta.limit)) : 1);

  const refresh = () => qc.invalidateQueries({ queryKey: ['chargebacks'] });

  const COLS = [
    t('chargebacks.columns.id'),
    t('chargebacks.columns.client'), t('chargebacks.columns.paymentId'),
    t('chargebacks.columns.gateway'),
    t('chargebacks.columns.gatewayDisputeId'),
    t('chargebacks.columns.amount'),
    t('chargebacks.columns.currency'),
    t('chargebacks.columns.status'),
    t('chargebacks.columns.related'),
    t('chargebacks.columns.dueBy'),
    t('chargebacks.columns.createdAt'),
    '',
  ];

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('chargebacks.title')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.chargebackList.total')}</span>}

        <select
          style={{ ...inputStyle, width: 200, marginLeft: 'auto' }}
          value={statusFilter}
          onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
        >
          <option value="">{t('chargebacks.columns.status')}{t('ui.chargebackList.all')}</option>
          {CHARGEBACK_STATUSES.map(s => (
            <option key={s} value={s}>{t(`chargebacks.status.${s}`)}</option>
          ))}
        </select>

        {canCreate && (
          <button type="button" style={styles.btnPrimary} onClick={() => setShowCreate(true)}>
            + {t('chargebacks.newChargeback')}
          </button>
        )}
      </div>

      {shownId !== null && <ShownNotice onClear={clearShown} />}
      <div style={styles.tableCard}>
        {isLoading ? (
          <p style={styles.msg}>{t('common.loading')}</p>
        ) : isError ? (
          <p style={styles.msgError}>{t('ui.chargebackList.failedToLoadChargebacks')}</p>
        ) : chargebacks.length === 0 ? (
          <p style={styles.msg}>{t('ui.chargebackList.noChargebacksFound')}</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>{COLS.map((h, i) => <th key={i} style={styles.th}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {chargebacks.map(cb => {
                    const overdue = OVERDUE_STATUSES.has(cb.status) && isPastDue(cb.due_by);
                    return (
                      <tr key={cb.id} style={styles.tr}>
                        <td style={styles.td}>#{cb.id}</td>
                        <td style={styles.td}><RecordLink kind="client" id={cb.client_id} name={cb.client_id ? clientNames.get(cb.client_id) : undefined} /></td>
                        <td style={{ ...styles.td, color: 'var(--text-muted)' }}><RecordLink kind="payment" id={cb.payment_id} /></td>
                        <td style={{ ...styles.td, color: 'var(--text-muted)' }}>{cb.gateway || '—'}</td>
                        <td style={{ ...styles.td, color: 'var(--text-muted)', fontFamily: 'monospace', fontSize: '0.78rem' }}>
                          {cb.gateway_dispute_id || '—'}
                        </td>
                        <td style={{ ...styles.td, fontVariantNumeric: 'tabular-nums' }}>{fmtAmount(cb.amount)}</td>
                        <td style={styles.td}>{cb.currency}</td>
                        <td style={styles.td}><ChargebackStatusBadge status={cb.status} /></td>
                        <td style={styles.td}>
                          <CaseLink kind="refund" id={cb.linked_refund_request_id} />
                          <CaseLink kind="dispute" id={cb.dispute_id} />
                          {!cb.linked_refund_request_id && !cb.dispute_id && <span style={{ color: 'var(--text-muted)' }}>—</span>}
                        </td>
                        <td style={{ ...styles.td, color: overdue ? 'var(--danger)' : 'var(--text-muted)', fontWeight: overdue ? 700 : 400 }}>
                          {fmt(cb.due_by)}
                        </td>
                        <td style={{ ...styles.td, color: 'var(--text-muted)' }}>{fmtDatetime(cb.created_at)}</td>
                        <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                          {canUpdate && (
                            <button
                              type="button"
                              style={{ padding: '3px 10px', background: 'var(--warning-soft)', color: 'var(--warning)', border: 'none', borderRadius: 5, cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600 }}
                              onClick={() => setUpdatingItem(cb)}
                            >
                              {t('chargebacks.update')}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                  {t('ui.chargebackList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.chargebackList.page')}{page} {t('ui.chargebackList.of')}{totalPages}</span>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>
                  {t('ui.chargebackList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showCreate && (
        <CreateChargebackModal onClose={() => setShowCreate(false)} onCreated={refresh} />
      )}
      {updatingItem !== null && (
        <UpdateChargebackModal
          chargeback={updatingItem}
          onClose={() => setUpdatingItem(null)}
          onUpdated={refresh}
        />
      )}
    </div>
  );
}
