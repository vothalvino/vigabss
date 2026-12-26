// =============================================================================
// VigaBSS 5.0 — Payment List
// =============================================================================
// Standalone page at /payments. Shows all payments across all clients with:
//   • Filtering by status, and by the collecting reseller (?reseller_id=, linked
//     from the reseller's Movements tab); a reseller collection carries a badge
//   • Paginated table (client name, client ID, amount, method, status, date, reference)
//   • "Record Payment" button opens an inline modal form
//   • Per-row "Allocations" button expands inline to show invoice allocations
//   • Per-row action buttons via shared <PaymentActionButtons>
//   • Gateway transaction status badge when available
// =============================================================================

import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, tokenStore, authedFetch } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useTableSort, SortableTh } from '@/components/SortableTh';
import { Pagination } from '@/components/Pagination';
import { RecordPaymentModal } from '@/components/RecordPaymentModal';
import {
  Payment,
  extractList,
  fetchAllocations,
  PaymentActionButtons,
} from './payments/PaymentActions';
import { useClientNames } from '@/api/clientNames';
import { formatDate } from '@/lib/dates';
import { formatMoney } from '@/lib/money';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';
import { ListFilters, EMPTY_LIST_FILTERS, listFilterKey, listFilterQuery, type ListFilterValue } from '@/components/ListFilters';

// ---------------------------------------------------------------------------
// Types (local to this file — list-level concerns)
// ---------------------------------------------------------------------------

interface PaymentsResponse {
  data: Payment[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface PaymentAllocation {
  id: number;
  payment_id: number;
  invoice_id: number;
  amount: string;
}

// The payment_transactions columns plus the joined gateway name (FE-19).
interface GatewayTransaction {
  id: number;
  payment_id: number | null;
  gateway_name: string | null;
  gateway_provider: string | null;
  gateway_status: string;
  gateway_reference_id: string | null;
  amount: string;
  currency: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Fetch helpers (list-specific)
// ---------------------------------------------------------------------------

const API_BASE = '/api/v1';

async function fetchPayments(page: number, pageSize: number, statusFilter: string, orderBy: string, order: string, resellerId: number | null, filters: ListFilterValue, collectedBy = ''): Promise<PaymentsResponse> {
  const query: Record<string, string | number> = { page, limit: pageSize, order_by: orderBy, order, ...listFilterQuery(filters) };
  if (statusFilter) query.status = statusFilter;
  if (resellerId) query.reseller_id = resellerId;
  if (!resellerId && collectedBy) query.collected_by = collectedBy;
  const res = await api.GET('/payments', { params: { query: query } });
  if (res.error) throw new Error('Failed to load payments');
  return res.data;
}

async function fetchGatewayTransactions(paymentId: number): Promise<GatewayTransaction[]> {
  const token = tokenStore.getAccess();
  // Filter by the payment itself: the first 50 of the client's transactions
  // could leave out the ones this payment produced.
  const params = new URLSearchParams({ payment_id: String(paymentId), limit: '50' });
  const res = await authedFetch(`${API_BASE}/payment-transactions?${params}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return [];
  const body = await res.json() as unknown;
  return extractList<GatewayTransaction>(body);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(dateStr: string | null | undefined): string {
  // Calendar dates must not shift a day in the browser's zone (FE-10).
  return formatDate(dateStr);
}

const STATUS_COLORS: StatusColors = {
  pending:   { bg: '#ede9fe', color: '#5b21b6' },
  completed: { bg: 'var(--success-soft)', color: 'var(--success)' },
  failed:    { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  refunded:  { bg: 'var(--info-soft)', color: 'var(--info)' },
  cancelled: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
};

function GatewayBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    pending:    { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    succeeded:  { bg: 'var(--success-soft)', color: 'var(--success)' },
    disputed:   { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    cancelled:  { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
    authorized: { bg: 'var(--success-soft)', color: 'var(--success)' },
    captured:   { bg: 'var(--success-soft)', color: 'var(--success)' },
    settled:    { bg: 'var(--success-soft)', color: 'var(--success)' },
    failed:     { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    declined:   { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    refunded:   { bg: 'var(--info-soft)', color: 'var(--info)' },
    voided:     { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
  };
  const s = map[status] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{
      background: s.bg, color: s.color,
      padding: '2px 8px', borderRadius: 12,
      fontSize: '0.7rem', fontWeight: 600, textTransform: 'capitalize',
      border: '1px solid rgba(0,0,0,.06)',
    }}>
      GW: {status}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Inline Allocations Drawer
// ---------------------------------------------------------------------------

interface AllocationsRowProps {
  paymentId: number;
  currency: string;
}

function AllocationsRow({ paymentId, currency }: AllocationsRowProps) {
  const { t } = useTranslation();
  const { data: allocs = [], isLoading } = useQuery({
    queryKey: ['payment-allocs', paymentId],
    queryFn: () => fetchAllocations(paymentId),
  });

  if (isLoading) {
    return (
      <tr>
        <td colSpan={9} style={{ padding: '8px 20px', background: 'var(--bg-subtle)', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          {t('ui.paymentList.loadingAllocations')}
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td colSpan={9} style={{ padding: '8px 20px 12px', background: 'var(--bg-subtle)' }}>
        {allocs.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>{t('ui.paymentList.noInvoiceAllocations')}</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
              <tr>
                {['Invoice', 'Allocated Amount'].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '4px 8px', color: 'var(--text-muted)', fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {allocs.map((a: PaymentAllocation) => (
                <tr key={a.id}>
                  <td style={{ padding: '4px 8px' }}>
                    <Link
                      to={`/invoices/${a.invoice_id}`}
                      style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}
                    >
                      {t('ui.paymentList.invoice')}{a.invoice_id}
                    </Link>
                  </td>
                  <td style={{ padding: '4px 8px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatMoney(a.amount, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Gateway Status Row
// ---------------------------------------------------------------------------

interface GatewayRowProps {
  paymentId: number;
}

function GatewayRow({ paymentId }: GatewayRowProps) {
  const { t } = useTranslation();
  const { data: txns = [], isLoading } = useQuery({
    queryKey: ['gateway-txns', paymentId],
    queryFn: () => fetchGatewayTransactions(paymentId),
  });

  const linked = txns.filter((t: GatewayTransaction) => t.payment_id === paymentId);

  if (isLoading) {
    return (
      <tr>
        <td colSpan={9} style={{ padding: '8px 20px', background: 'var(--bg-subtle)', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          {t('ui.paymentList.loadingGatewayTransactions')}
        </td>
      </tr>
    );
  }

  return (
    <tr>
      <td colSpan={9} style={{ padding: '8px 20px 12px', background: 'var(--bg-subtle)' }}>
        {linked.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
            {t('ui.paymentList.noGatewayTransactionsLinkedTo')}
          </p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
            <thead>
              <tr>
                {['Gateway', 'Gateway Txn ID', 'Amount', 'Status', 'Date'].map(h => (
                  <th key={h} style={{ textAlign: 'left', padding: '4px 8px', color: 'var(--text-muted)', fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {linked.map((t: GatewayTransaction) => (
                <tr key={t.id}>
                  <td style={{ padding: '4px 8px', textTransform: 'capitalize' }}>{t.gateway_name || t.gateway_provider || '—'}</td>
                  <td style={{ padding: '4px 8px', fontFamily: 'monospace', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                    {t.gateway_reference_id || '—'}
                  </td>
                  <td style={{ padding: '4px 8px', fontVariantNumeric: 'tabular-nums' }}>
                    {formatMoney(t.amount, t.currency)}
                  </td>
                  <td style={{ padding: '4px 8px' }}><GatewayBadge status={t.gateway_status} /></td>
                  <td style={{ padding: '4px 8px', color: 'var(--text-muted)' }}>{fmt(t.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Payment Row
// ---------------------------------------------------------------------------

interface PaymentRowProps {
  payment: Payment;
  idx: number;
  clientName: string | null;
  onChanged: () => void;
}

function PaymentRow({ payment, idx, clientName, onChanged }: PaymentRowProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState<'none' | 'alloc' | 'gateway'>('none');

  function toggleExpand(mode: 'alloc' | 'gateway') {
    setExpanded(prev => (prev === mode ? 'none' : mode));
  }

  return (
    <>
      <tr style={{ borderBottom: '1px solid var(--border)', background: idx % 2 === 0 ? 'var(--bg-card)' : 'var(--bg-body)' }}>
        {/* Client name */}
        <td style={{ padding: '10px 14px' }}>
          <Link to={`/clients/${payment.client_id}`} style={{ color: 'var(--text-secondary)', textDecoration: 'none' }}>
            {clientName ?? String(payment.client_id)}
          </Link>
          {payment.reseller_name && (
            <span style={resellerBadge} title={t('paymentList.collectedByReseller', { name: payment.reseller_name })}>
              {t('paymentList.resellerBadge', { name: payment.reseller_name })}
            </span>
          )}
        </td>
        {/* Payment ID — narrow. The client is the linked name beside it. */}
        <td style={{ padding: '10px 8px', color: 'var(--text-muted)', fontSize: '0.8rem', whiteSpace: 'nowrap', width: 40 }}>
          {payment.id}
        </td>
        {/* Amount */}
        <td style={{ padding: '10px 14px', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: 'var(--text-primary)' }}>
          {formatMoney(payment.amount, payment.currency)}
        </td>
        {/* Method */}
        <td style={{ padding: '10px 14px', textTransform: 'capitalize', color: 'var(--text-secondary)' }}>
          {payment.payment_method?.replace('_', ' ') || '—'}
        </td>
        {/* Status */}
        <td style={{ padding: '10px 14px' }}>
          <StatusBadge status={payment.status} colors={STATUS_COLORS} />
        </td>
        {/* Date */}
        <td style={{ padding: '10px 14px', color: 'var(--text-muted)' }}>
          {fmt(payment.payment_date || payment.created_at)}
        </td>
        {/* Reference */}
        <td style={{ padding: '10px 14px', color: 'var(--text-muted)', fontSize: '0.8rem', maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {payment.reference_number || '—'}
        </td>
        {/* Actions */}
        <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', minWidth: 330 }}>
            <button
              style={{ ...actionBtn, ...actionBtnLabeled, background: expanded === 'alloc' ? '#ede9fe' : 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              onClick={() => toggleExpand('alloc')}
              title={t('ui.paymentList.showInvoiceAllocations')}
              aria-label={t('ui.paymentList.showInvoiceAllocations')}
            >
              📎 <span>{t('paymentActions.short.invoices')}</span>
            </button>
            <button
              style={{ ...actionBtn, ...actionBtnLabeled, background: expanded === 'gateway' ? '#d1fae5' : 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
              onClick={() => toggleExpand('gateway')}
              title={t('ui.paymentList.showGatewayTransactions')}
              aria-label={t('ui.paymentList.showGatewayTransactions')}
            >
              🔗 <span>{t('paymentActions.short.gateway')}</span>
            </button>
            <PaymentActionButtons payment={payment} onChanged={onChanged} compact />
          </div>
        </td>
      </tr>

      {expanded === 'alloc' && (
        <AllocationsRow paymentId={payment.id} currency={payment.currency} />
      )}
      {expanded === 'gateway' && (
        <GatewayRow paymentId={payment.id} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

const STATUS_OPTIONS = ['', 'pending', 'completed', 'failed', 'refunded', 'cancelled'];

export function PaymentList() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [statusFilter, setStatusFilter] = useState('');
  const [filters, setFilters] = useState<ListFilterValue>(EMPTY_LIST_FILTERS);
  const { user } = useAuth();
  const [showRecord, setShowRecord] = useState(false);
  const sort = useTableSort('created_at', 'DESC');
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const resellerParam = Number(params.get('reseller_id'));
  const resellerId = Number.isInteger(resellerParam) && resellerParam > 0 ? resellerParam : null;
  // Who collected it: a reseller or a collector. Kept in the address, so a
  // link from a reseller's page lands on its payments.
  // Staff, or "system" for payments nobody recorded (a gateway, an import).
  const [collectedBy, setCollectedBy] = useState('');
  const collectors = useQuery({
    queryKey: ['payment-collectors'],
    queryFn: async () => {
      const { data: body, error } = await api.GET('/payments/collectors');
      if (error) throw new Error('collectors');
      return body?.data ?? null;
    },
    staleTime: 60_000,
    retry: false,
  });
  // One choice: a point goes in the address (reseller_id), anyone else in state.
  const collectedValue = resellerId ? `reseller:${resellerId}` : collectedBy;
  const chooseCollector = (value: string) => {
    const next = new URLSearchParams(params);
    if (value.startsWith('reseller:')) { next.set('reseller_id', value.slice(9)); setCollectedBy(''); }
    else { next.delete('reseller_id'); setCollectedBy(value); }
    setParams(next, { replace: true });
    setPage(1);
  };

  const { data, isLoading, isError } = useQuery({
    queryKey: ['payments', page, pageSize, statusFilter, sort.sortBy, sort.sortDir, resellerId, listFilterKey(filters), collectedBy],
    queryFn: () => fetchPayments(page, pageSize, statusFilter, sort.order_by, sort.order, resellerId, filters, collectedBy),
    placeholderData: prev => prev,
  });

  // Names for the clients on this page (FE-04).
  const clientMap = useClientNames(extractList<Payment>(data).map(p => p.client_id));

  function handleFilterChange(newStatus: string) {
    setStatusFilter(newStatus);
    setPage(1);
  }

  function onRowChanged() {
    qc.invalidateQueries({ queryKey: ['payments'] });
  }

  return (
    <div style={{ padding: '1.5rem' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: '1rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 700 }}>💳 {t('paymentList.title')}</h1>
        {can(user, 'payments.create') && (
          <button onClick={() => setShowRecord(true)} style={submitBtn}>
            {t('paymentList.recordPayment')}
          </button>
        )}
      </div>

      {/* Status Filters */}
      <div style={{ display: 'flex', gap: 8, marginBottom: '1rem', flexWrap: 'wrap' }}>
        {STATUS_OPTIONS.map(s => (
          <button
            key={s || 'all'}
            onClick={() => handleFilterChange(s)}
            style={{
              padding: '4px 12px', borderRadius: 20, border: '1px solid var(--border-strong)',
              background: statusFilter === s ? 'var(--accent)' : 'var(--bg-card)',
              color: statusFilter === s ? '#fff' : 'var(--text-secondary)',
              cursor: 'pointer', fontSize: '0.8rem', fontWeight: 500,
            }}
          >
            {s ? s.charAt(0).toUpperCase() + s.slice(1) : t('ticketList.all')}
          </button>
        ))}
      </div>

      <ListFilters
        value={filters}
        dateLabel={t('listFilters.paymentDate')}
        extraActive={Boolean(collectedValue)}
        onChange={(next) => { setFilters(next); setPage(1); if (next === EMPTY_LIST_FILTERS && collectedValue) chooseCollector(''); }}
      >
        {collectors.data && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <label htmlFor="payment-collected-by" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>{t('listFilters.collectedBy')}</label>
            <select
              id="payment-collected-by"
              value={collectedValue}
              onChange={e => chooseCollector(e.target.value)}
              style={{ padding: '6px 8px', borderRadius: 6, border: '1px solid var(--border-strong)', background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: '0.85rem' }}
            >
              <option value="">{t('listFilters.anyone')}</option>
              {(collectors.data.staff ?? []).length > 0 && (
                <optgroup label={t('listFilters.staff')}>
                  {collectors.data.staff?.map(u => <option key={u.id} value={`staff:${u.id}`}>{u.name}</option>)}
                </optgroup>
              )}
              {(collectors.data.points ?? []).some(p => p.kind !== 'collector') && (
                <optgroup label={t('listFilters.resellers')}>
                  {collectors.data.points?.filter(p => p.kind !== 'collector').map(p => <option key={p.id} value={`reseller:${p.id}`}>{p.name}</option>)}
                </optgroup>
              )}
              {(collectors.data.points ?? []).some(p => p.kind === 'collector') && (
                <optgroup label={t('listFilters.collectors')}>
                  {collectors.data.points?.filter(p => p.kind === 'collector').map(p => <option key={p.id} value={`reseller:${p.id}`}>{p.name}</option>)}
                </optgroup>
              )}
              {collectors.data.system && <option value="system">{t('listFilters.system')}</option>}
              {resellerId && !(collectors.data.points ?? []).some(p => p.id === resellerId) && <option value={`reseller:${resellerId}`}>{`#${resellerId}`}</option>}
            </select>
          </div>
        )}
      </ListFilters>

      {resellerId && (
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: '1rem' }}>
          <span style={resellerBadge}>
            {t('paymentList.resellerFilter', { name: extractList<Payment>(data).find(p => p.reseller_name)?.reseller_name ?? `#${resellerId}` })}
          </span>
          <button type="button" style={{ ...actionBtn, width: 'auto', padding: '0 10px', background: 'var(--bg-subtle)' }}
            onClick={() => { const p = new URLSearchParams(params); p.delete('reseller_id'); setParams(p, { replace: true }); setPage(1); }}>
            {t('paymentList.clearResellerFilter')}
          </button>
        </div>
      )}

      {/* Table */}
      {isLoading && <p style={{ color: 'var(--text-muted)' }}>{t('paymentList.loading')}</p>}
      {isError && <p style={{ color: 'var(--accent)' }}>{t('paymentList.error')}</p>}
      {data && (
        <>
          <div style={{ background: 'var(--bg-card)', borderRadius: 8, boxShadow: '0 0 0 1px var(--border)', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}>
                  <SortableTh label={t('paymentList.table.client')} col="client_id" sort={sort} />
                  <th style={{ padding: '10px 8px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap', width: 40, fontSize: '0.875rem' }}>
                    {t('paymentList.table.paymentId')}
                  </th>
                  <SortableTh label={t('paymentList.table.amount')} col="amount" sort={sort} />
                  <SortableTh label={t('paymentList.table.method')} col="payment_method" sort={sort} />
                  <SortableTh label={t('paymentList.table.status')} col="status" sort={sort} />
                  <SortableTh label={t('paymentList.table.date')} col="payment_date" sort={sort} />
                  <th style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{t('paymentList.table.reference')}</th>
                  <th style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{t('paymentList.table.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {data.data.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-muted)' }}>
                      {t('paymentList.noPayments')}
                    </td>
                  </tr>
                )}
                {data.data.map((payment, idx) => (
                  <PaymentRow
                    key={payment.id}
                    payment={payment}
                    idx={idx}
                    clientName={clientMap.get(payment.client_id) ?? null}
                    onChanged={onRowChanged}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <Pagination
            page={page}
            totalPages={data?.meta?.totalPages ?? 1}
            total={data?.meta?.total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          />
        </>
      )}

      {/* Record Payment Modal — no locked client here, so it shows its own picker. */}
      {showRecord && (
        <RecordPaymentModal
          onClose={() => setShowRecord(false)}
          onRecorded={() => qc.invalidateQueries({ queryKey: ['payments'] })}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared styles
// ---------------------------------------------------------------------------

const submitBtn: React.CSSProperties = {
  background: 'var(--accent)', color: '#fff', border: 'none',
  padding: '7px 18px', borderRadius: 6, cursor: 'pointer',
  fontWeight: 600, fontSize: '0.875rem',
};
const resellerBadge: React.CSSProperties = {
  display: 'inline-block', marginLeft: 6, padding: '1px 8px', borderRadius: 10,
  background: 'var(--accent-soft)', color: 'var(--accent)', fontSize: '0.72rem', fontWeight: 600,
};
const actionBtnLabeled: React.CSSProperties = { width: 'auto', padding: '0 8px', gap: 4, fontSize: '0.78rem', whiteSpace: 'nowrap' };
const actionBtn: React.CSSProperties = {
  width: 28, height: 28, padding: 0, border: 'none', borderRadius: 5,
  cursor: 'pointer', fontSize: '0.9rem', fontWeight: 600,
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
  lineHeight: 1,
};
