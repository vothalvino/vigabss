// =============================================================================
// VigaBSS 5.0 — Credit Note Management
// =============================================================================
// Standalone page at /credit-notes. Lists credit notes with:
//   • Status filter
//   • Paginated table (number, client, reason, total, status)
//   • "New Credit Note" create modal, per-row Edit and Delete (soft-delete).
// All mutations go through the typed `api` client + React Query.
// =============================================================================

import { useState, useId } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { api, authedFetch } from '@/api/client';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { useOrgCurrency } from '@/auth/useOrgCurrency';
import {
  styles,
  modalStyles,
  fmtMoney,
  capitalize,
} from './crudStyles';
import { ClientPicker } from '@/components/ClientPicker';
import { useClientNames } from '@/api/clientNames';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';
import { useTranslation } from 'react-i18next';
import { ListFilters, EMPTY_LIST_FILTERS, listFilterKey, listFilterQuery, type ListFilterValue } from '@/components/ListFilters';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CreditNote {
  id: number;
  client_id: number;
  invoice_id: number | null;
  credit_note_number: string | null;
  reason: string | null;
  subtotal: string | number | null;
  tax_rate: string | number | null;
  tax_amount: string | number | null;
  total: string | number | null;
  currency: string | null;
  notes: string | null;
  status: string;
  issue_date?: string | null;
  // Set by the list endpoint when a LIVE CFDI (draft / vigente / cancel_pending)
  // exists for this note — the same statuses that make the stamp route 409.
  cfdi_document_id?: number | null;
  cfdi_uuid?: string | null;
  cfdi_sat_status?: string | null;
}

interface CreditNotesResponse {
  data: CreditNote[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface CreditNoteBody {
  client_id: number;
  invoice_id?: number;
  credit_note_number?: string;
  reason?: string;
  subtotal?: number;
  tax_rate?: number;
  tax_amount?: number;
  total?: number;
  notes?: string;
  status?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 25;
const STATUSES = ['draft', 'issued', 'applied', 'cancelled'];
const STATUS_FILTER_OPTIONS = ['', ...STATUSES];

/**
 * Statuses the edit form may offer for a note currently in `current`. Mirrors
 * the backend transition guard (CREDIT_NOTE_STATUS_TRANSITION): an issued or
 * applied note has posted its ledger credit and cannot go back to draft, and
 * cancelled is terminal. A new note (no current status) may start anywhere.
 * A note whose CFDI de Egreso is still live cannot be cancelled (422
 * CFDI_STAMPED): its CFDI is cancelled at SAT first.
 */
export function allowedCreditNoteStatuses(current?: string | null, hasLiveCfdi = false): string[] {
  if (!current) return STATUSES;
  if (current === 'cancelled') return ['cancelled'];
  const open = hasLiveCfdi ? STATUSES.filter(s => s !== 'cancelled') : STATUSES;
  if (current === 'draft') return open;
  return open.filter(s => s !== 'draft');
}
const REASONS = [
  'billing_error',
  'service_interruption',
  'overpayment',
  'promotional_credit',
  'contract_cancellation',
  'other',
];

export function reasonLabel(reason: string): string {
  return reason.split('_').map(capitalize).join(' ');
}

// ---------------------------------------------------------------------------
// Fetch / mutate helpers
// ---------------------------------------------------------------------------

async function fetchCreditNotes(page: number, statusFilter: string, filters: ListFilterValue): Promise<CreditNotesResponse> {
  const query: Record<string, string | number> = { page, limit: DEFAULT_PAGE_SIZE, ...listFilterQuery(filters) };
  if (statusFilter) query.status = statusFilter;
  const res = await api.GET('/credit-notes', { params: { query: query } });
  if (res.error) throw new Error('Failed to load credit notes');
  return res.data;
}

// Surface the backend's own message (e.g. the totals-consistency 422) instead
// of a generic failure string.
function apiErrorMessage(err: unknown, fallback: string): string {
  const msg = (err as { error?: { message?: string } })?.error?.message;
  return msg || fallback;
}

async function createCreditNote(body: CreditNoteBody): Promise<void> {
  const res = await api.POST('/credit-notes', { body: body as never });
  // The generated type declares no error member (typed `never`) — widen it.
  const err = (res as { error?: unknown }).error;
  if (err) throw new Error(apiErrorMessage(err, 'Failed to create credit note'));
}

async function updateCreditNote(id: number, body: Partial<CreditNoteBody>): Promise<void> {
  const res = await api.PUT('/credit-notes/{id}', {
    params: { path: { id } },
    body: body,
  });
  // The generated PUT type has no error member (typed `never`) — widen it.
  const err = (res as { error?: unknown }).error;
  if (err) throw new Error(apiErrorMessage(err, 'Failed to update credit note'));
}

async function deleteCreditNote(id: number): Promise<void> {
  const res = await api.DELETE('/credit-notes/{id}', { params: { path: { id } } });
  if (res.error) throw new Error('Failed to delete credit note');
}

interface CreditedInvoice {
  id: number;
  invoice_number: string | null;
  subtotal: string | number | null;
  tax_rate: string | number | null;
  tax_amount: string | number | null;
  total: string | number | null;
  currency: string | null;
  client_id: number;
  status?: string | null;
}

async function fetchClientInvoices(clientId: number): Promise<CreditedInvoice[]> {
  const res = await apiFetch<{ data: CreditedInvoice[] }>(`/invoices?client_id=${clientId}&limit=100&order_by=id&order=DESC`);
  return Array.isArray(res.data) ? res.data : [];
}

const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/**
 * Split a credit AMOUNT at an invoice's tax rate.
 *
 * The amount an operator thinks in is the tax-INCLUSIVE figure the client is
 * being credited — crediting a 1160 invoice in full is 1160, not 1000.
 *
 * The tax is taken out of the gross and the subtotal is then derived FROM the
 * tax, which makes subtotal + tax === total true by construction at any rate.
 * Rounding each independently is NOT equivalent in general — it disagrees at
 * 12% on a 0.14 credit, for instance — though I could find no divergence at
 * the rates VigaBSS actually uses (16%, 8%, 0%) for any amount up to 20,000.
 * The construction is kept because the backend rejects an inconsistent triple
 * outright (#530), so "correct by construction" beats "correct at the rates we
 * happen to use today". The invariant is swept in the tests rather than left
 * as a claim here.
 */
// Local, not added to the shared crudStyles.modalStyles — this box exists only
// on the credit-note modal.
const prefillBox: React.CSSProperties = {
  padding: '0.6rem 0.75rem',
  marginBottom: '0.75rem',
  borderRadius: 6,
  border: '1px solid var(--border)',
  background: 'var(--bg-subtle)',
  fontSize: '0.85rem',
};

export function splitCreditAmount(grossAmount: number, taxRate: number) {
  const gross = Math.round(grossAmount * 100) / 100;
  const rate = taxRate > 1 ? taxRate / 100 : taxRate;      // tolerate "16" for 16%
  const tax = Math.round((gross - gross / (1 + rate)) * 100) / 100;
  const subtotal = Math.round((gross - tax) * 100) / 100;
  return { subtotal, tax, total: gross, rate };
}

interface StampResult {
  cfdi_document_id: number;
  uuid: string | null;
  sat_status: string;
  stamped: boolean;
  stamp_error?: string;
}

// Converts the credit note into a CFDI de Egreso and submits it to the org's
// PAC. 200 with stamped:false + stamp_error = the CFDI was created (draft, XML
// stored) but the PAC call failed — retryable from /cfdi.
async function stampCreditNote(id: number): Promise<StampResult> {
  const res = await authedFetch(`/api/v1/credit-notes/${id}/stamp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const resBody = await res.json().catch(() => ({})) as { data?: StampResult; error?: { message?: string } };
  if (!res.ok) throw new Error(resBody.error?.message ?? 'Failed to stamp credit note');
  return resBody.data as StampResult;
}

// ---------------------------------------------------------------------------
// Status badge
// ---------------------------------------------------------------------------

const STATUS_COLORS: StatusColors = {
  draft:     { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
  issued:    { bg: 'var(--info-soft)', color: 'var(--info)' },
  applied:   { bg: 'var(--success-soft)', color: 'var(--success)' },
  cancelled: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
};

// ---------------------------------------------------------------------------
// Credit note form modal (create + edit)
// ---------------------------------------------------------------------------

interface CreditNoteModalProps {
  creditNote: CreditNote | null;
  /** Name of the client already chosen (edit, or a locked client). */
  clientName?: string;
  onClose: () => void;
  onSaved: () => void;
  /** Pin the credit note to one client (e.g. opened from that client's page):
   *  pre-selects the client and disables the selector on create. */
  lockedClientId?: number;
}

export function CreditNoteModal({ creditNote, clientName, onClose, onSaved, lockedClientId }: CreditNoteModalProps) {
  const { t } = useTranslation();
  const isEdit = creditNote !== null;
  const [form, setForm] = useState({
    client_id: creditNote?.client_id != null
      ? String(creditNote.client_id)
      : lockedClientId != null ? String(lockedClientId) : '',
    invoice_id: creditNote?.invoice_id != null ? String(creditNote.invoice_id) : '',
    credit_note_number: creditNote?.credit_note_number ?? '',
    reason: creditNote?.reason ?? 'billing_error',
    // What the client gets, tax included. The subtotal and the tax are worked
    // out from it, so they can never disagree with the total.
    amount: creditNote?.total != null ? money(Number(creditNote.total)) : '',
    // Tax percent, typed only for a note with no invoice; null = not typed yet.
    tax_percent: creditNote?.tax_rate != null ? String(Number(creditNote.tax_rate) * 100) : null as string | null,
    notes: creditNote?.notes ?? '',
    status: creditNote?.status ?? 'draft',
  });
  const [error, setError] = useState('');

  function setField(name: string, value: unknown) {
    setForm(prev => ({ ...prev, [name]: value }));
  }

  // The client's invoices, to choose from. Typing an invoice number by hand
  // meant knowing the internal id.
  const clientId = Number(form.client_id) || null;
  const invoicesQ = useQuery({
    queryKey: ['credit-note-client-invoices', clientId],
    queryFn: () => fetchClientInvoices(clientId as number),
    enabled: clientId != null,
    staleTime: 60_000,
  });
  const invoices = (invoicesQ.data ?? []).filter(i => !['draft', 'cancelled', 'void'].includes(String(i.status)) || String(i.id) === form.invoice_id);
  const sourceInvoice = invoices.find(i => String(i.id) === form.invoice_id) ?? null;

  // The rate comes from the CREDITED INVOICE, not from today's tax settings: a
  // credit note mirrors the tax treatment of the document it credits. With no
  // invoice, the rate of the client's latest invoice is offered and can be
  // changed.
  const latestRate = invoices.length ? (Number(invoices[0].tax_rate) || 0) : 0;
  const taxPercent = form.tax_percent ?? String(Math.round(latestRate * 10000) / 100);
  const rate = sourceInvoice ? (Number(sourceInvoice.tax_rate) || 0) : (Number(taxPercent) || 0) / 100;
  const gross = Number(form.amount);
  const hasAmount = Number.isFinite(gross) && gross > 0;
  // Crediting the whole invoice uses the invoice's own figures, to the cent.
  const isFull = sourceInvoice != null && hasAmount && Math.abs(gross - Number(sourceInvoice.total)) < 0.005;
  const parts = !hasAmount ? null : isFull
    ? { subtotal: Number(sourceInvoice.subtotal) || 0, tax: Number(sourceInvoice.tax_amount) || 0, total: Number(sourceInvoice.total) || 0, rate }
    : splitCreditAmount(gross, rate);
  const currency = sourceInvoice?.currency ?? creditNote?.currency ?? 'MXN';

  const mutation = useMutation({
    mutationFn: (status: string) => {
      // client_id is immutable on the update schema; only include it on create.
      const common: Partial<CreditNoteBody> = { reason: form.reason, status };
      if (form.invoice_id) common.invoice_id = Number(form.invoice_id);
      if (isEdit && form.credit_note_number) common.credit_note_number = form.credit_note_number;
      if (parts) {
        common.subtotal = parts.subtotal;
        common.tax_rate = parts.rate;
        common.tax_amount = parts.tax;
        common.total = parts.total;
      }
      if (form.notes) common.notes = form.notes;
      if (isEdit) {
        return updateCreditNote(creditNote.id, common);
      }
      return createCreditNote({ ...common, client_id: Number(form.client_id) } as CreditNoteBody);
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err: Error) => setError(err.message || t('creditNoteList.saveFailed')),
  });

  function save(status: string) {
    if (!isEdit && !form.client_id) { setError(t('creditNoteList.clientRequired')); return; }
    if (!hasAmount) { setError(t('creditNoteList.amountRequired')); return; }
    setError('');
    mutation.mutate(status);
  }

  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div
        style={modalStyles.panel}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? `Edit credit note ${creditNote.credit_note_number ?? creditNote.id}` : 'New credit note'}
      >
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{isEdit ? `📝 Edit Credit Note #${creditNote.id}` : '🧾 New Credit Note'}</h2>
          <button type="button" style={modalStyles.closeBtn} onClick={onClose} aria-label={t('creditNoteList.close')}>✕</button>
        </div>

        <form onSubmit={e => { e.preventDefault(); save(isEdit ? form.status : 'issued'); }} style={modalStyles.form}>
          {/* Search, not a <select>: the list returns at most 100 clients (FE-04). */}
          <ClientPicker
            label={t('creditNoteList.client')}
            value={form.client_id ? Number(form.client_id) : ''}
            initialName={form.client_id ? (clientName ?? `#${form.client_id}`) : undefined}
            disabled={isEdit || lockedClientId != null}
            onChange={id => setForm(prev => ({ ...prev, client_id: id ? String(id) : '', invoice_id: '' }))}
          />

          <label style={modalStyles.label}>
            {t('creditNoteList.invoice')}
            <select style={modalStyles.select} value={form.invoice_id} disabled={clientId == null} onChange={e => setField('invoice_id', e.target.value)}>
              <option value="">{t('creditNoteList.noInvoice')}</option>
              {form.invoice_id && !sourceInvoice && <option value={form.invoice_id}>#{form.invoice_id}</option>}
              {invoices.map(i => (
                <option key={i.id} value={i.id}>
                  {i.invoice_number ?? `#${i.id}`} · {fmtMoney(i.total, i.currency ?? 'MXN')} · {capitalize(String(i.status ?? ''))}
                </option>
              ))}
            </select>
          </label>

          <label style={modalStyles.label}>
            {t('creditNoteList.amountToCredit')}
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input style={{ ...modalStyles.input, flex: 1, margin: 0 }} type="number" min={0} step="0.01" value={form.amount} onChange={e => setField('amount', e.target.value)} />
              {sourceInvoice && (
                <button type="button" style={styles.btnSecondary} onClick={() => setField('amount', money(Number(sourceInvoice.total) || 0))}>
                  {t('creditNoteList.fullAmount')}
                </button>
              )}
            </span>
          </label>

          {!sourceInvoice && (
            <label style={modalStyles.label}>
              {t('creditNoteList.taxPercent')}
              <input style={modalStyles.input} type="number" min={0} max={100} step="0.01" value={taxPercent} onChange={e => setField('tax_percent', e.target.value)} />
            </label>
          )}

          {parts && (
            <div style={prefillBox}>
              {t('creditNoteList.breakdown', {
                subtotal: fmtMoney(parts.subtotal, currency),
                tax: fmtMoney(parts.tax, currency),
                percent: String(Math.round(parts.rate * 10000) / 100),
                total: fmtMoney(parts.total, currency),
              })}
            </div>
          )}

          <label style={modalStyles.label}>
            {t('creditNoteList.reason')}
            <select style={modalStyles.select} value={form.reason} onChange={e => setField('reason', e.target.value)}>
              {REASONS.map(r => <option key={r} value={r}>{t(`creditNoteList.reasons.${r}`, { defaultValue: reasonLabel(r) })}</option>)}
            </select>
          </label>

          <label style={modalStyles.label}>
            {t('creditNoteList.notes')}
            <input style={modalStyles.input} type="text" maxLength={5000} value={form.notes} onChange={e => setField('notes', e.target.value)} />
          </label>

          {isEdit && (
            <>
              <label style={modalStyles.label}>
                {t('creditNoteList.creditNoteNumber')}
                <input style={modalStyles.input} type="text" maxLength={50} value={form.credit_note_number} onChange={e => setField('credit_note_number', e.target.value)} />
              </label>
              <label style={modalStyles.label}>
                {t('creditNoteList.status')}
                <select style={modalStyles.select} value={form.status} onChange={e => setField('status', e.target.value)}>
                  {allowedCreditNoteStatuses(creditNote?.status, Boolean(creditNote?.cfdi_sat_status)).map(s => <option key={s} value={s}>{capitalize(s)}</option>)}
                </select>
              </label>
            </>
          )}

          {!isEdit && <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--text-muted)' }}>{t('creditNoteList.applyHint')}</p>}
          {error && <p style={modalStyles.error} role="alert">{error}</p>}

          <div style={modalStyles.actions}>
            <button type="button" onClick={onClose} style={styles.btnSecondary} disabled={mutation.isPending}>{t('creditNoteList.cancel')}</button>
            {!isEdit && (
              <button type="button" style={styles.btnSecondary} disabled={mutation.isPending} onClick={() => save('draft')}>{t('creditNoteList.saveDraft')}</button>
            )}
            <button type="submit" style={styles.btnPrimary} disabled={mutation.isPending}>
              {mutation.isPending ? t('creditNoteList.saving') : isEdit ? t('creditNoteList.saveChanges') : t('creditNoteList.createApply')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm dialog
// ---------------------------------------------------------------------------

interface ConfirmDialogProps {
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function ConfirmDialog({ message, onConfirm, onCancel }: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <div style={modalStyles.backdrop} onClick={onCancel}>
      <div style={{ ...modalStyles.panel, maxWidth: 380 }} onClick={e => e.stopPropagation()} role="alertdialog" aria-label={t('creditNoteList.confirmAction')}>
        <p style={{ margin: '0 0 1.25rem', fontSize: '0.95rem', color: 'var(--text-primary)' }}>{message}</p>
        <div style={modalStyles.actions}>
          <button onClick={onCancel} style={styles.btnSecondary}>{t('creditNoteList.noGoBack')}</button>
          <button onClick={onConfirm} style={styles.btnDanger}>{t('creditNoteList.yesConfirm')}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// CreditNoteList component
// ---------------------------------------------------------------------------

export function CreditNoteList() {
  const { t } = useTranslation();
  const fieldId = useId();
  const queryClient = useQueryClient();
  const orgCurrency = useOrgCurrency();
  const { user } = useAuth();
  // CFDI de Egreso stamping only exists for MX-locale orgs — in a global org a
  // credit note is simply a credit note and no SAT affordances render.
  const isMxOrg = user?.organization_locale === 'MX';
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [filters, setFilters] = useState<ListFilterValue>(EMPTY_LIST_FILTERS);
  const [showNew, setShowNew] = useState(false);
  const [editNote, setEditNote] = useState<CreditNote | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [stampId, setStampId] = useState<number | null>(null);
  const [stampMsg, setStampMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const notesQ = useQuery({
    queryKey: ['credit-notes', page, statusFilter, listFilterKey(filters)],
    queryFn: () => fetchCreditNotes(page, statusFilter, filters),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteCreditNote(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['credit-notes'] }),
  });

  const stampMutation = useMutation({
    mutationFn: (id: number) => stampCreditNote(id),
    onSuccess: (result) => {
      setStampMsg(result.stamped
        ? { ok: true, text: `CFDI de Egreso stamped — UUID ${result.uuid}` }
        : { ok: false, text: `CFDI created as draft but the PAC stamp failed: ${result.stamp_error || 'unknown error'}. Retry from the CFDI page.` });
      queryClient.invalidateQueries({ queryKey: ['credit-notes'] });
    },
    onError: (err: Error) => setStampMsg({ ok: false, text: err.message }),
  });

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['credit-notes'] });
  }

  function handleFilterChange(value: string) {
    setStatusFilter(value);
    setPage(1);
  }

  const notes = notesQ.data?.data ?? [];
  const meta = notesQ.data?.meta;
  // Names for the clients on this page (FE-04).
  const clientNames = useClientNames(notes.map(n => n.client_id));
  const clientName = (id: number) => clientNames.get(id) ?? `#${id}`;

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('creditNoteList.creditNotes')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('creditNoteList.total2')}</span>}
        <button style={{ ...styles.btnPrimary, marginLeft: 'auto' }} onClick={() => setShowNew(true)}>
          {t('creditNoteList.newCreditNote')}
        </button>
      </div>

      <div style={styles.filterRow}>
        <label htmlFor={`${fieldId}-1`} style={styles.filterLabel}>{t('creditNoteList.status2')}</label>
        <select id={`${fieldId}-1`} style={styles.filterSelect} value={statusFilter} onChange={e => handleFilterChange(e.target.value)}>
          {STATUS_FILTER_OPTIONS.map(s => <option key={s} value={s}>{s ? capitalize(s) : 'All'}</option>)}
        </select>
        {statusFilter && (
          <button type="button" style={styles.btnSecondary} onClick={() => handleFilterChange('')}>{t('creditNoteList.clearFilter')}</button>
        )}
      </div>

      <ListFilters value={filters} dateLabel={t('listFilters.issueDate')} onChange={(next) => { setFilters(next); setPage(1); }} />

      {deleteMutation.isError && (
        <p style={{ color: 'var(--danger)', marginBottom: '0.75rem', fontSize: '0.85rem' }}>{t('creditNoteList.actionFailedPleaseTryAgain')}</p>
      )}

      {stampMsg && (
        <p style={{ color: stampMsg.ok ? 'var(--success)' : 'var(--danger)', marginBottom: '0.75rem', fontSize: '0.85rem' }}>
          {stampMsg.text}
          {stampMsg.ok && <> {t('creditNoteList.viewItOnThe')}<Link to="/cfdi" style={{ color: 'var(--link)' }}>{t('creditNoteList.cfdiPage')}</Link>.</>}
        </p>
      )}

      <div style={styles.tableCard}>
        {notesQ.isLoading ? (
          <p style={styles.msg}>{t('creditNoteList.loading')}</p>
        ) : notesQ.error ? (
          <p style={styles.msgError}>{t('creditNoteList.failedToLoadCreditNotes')}</p>
        ) : notes.length === 0 ? (
          <p style={styles.msg}>{t('creditNoteList.noCreditNotesFound')}{statusFilter ? ` with status "${statusFilter}"` : ''}.</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {['ID', 'Number', 'Client', 'Reason', 'Total', 'Status', 'Actions'].map(h => <th key={h} style={styles.th}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {notes.map(n => (
                    <tr key={n.id} style={styles.tr}>
                      <td style={styles.td}>#{n.id}</td>
                      <td style={{ ...styles.td, fontWeight: 500 }}>{n.credit_note_number || '—'}</td>
                      <td style={styles.td}>
                        <Link to={`/clients/${n.client_id}`} style={{ color: 'var(--link)', textDecoration: 'none', fontWeight: 500 }}>
                          {clientName(n.client_id)}
                        </Link>
                      </td>
                      <td style={styles.td}>{n.reason ? reasonLabel(n.reason) : '—'}</td>
                      <td style={styles.td}>{fmtMoney(n.total, n.currency ?? orgCurrency)}</td>
                      <td style={styles.td}><StatusBadge status={n.status} colors={STATUS_COLORS} /></td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                        <button style={styles.actionBtn} onClick={() => setEditNote(n)} title={t('creditNoteList.editThisCreditNote')}>{t('creditNoteList.edit')}</button>
                        {/* Already stamped: show the CFDI instead of offering a
                            stamp that comes back 409. */}
                        {isMxOrg && n.cfdi_sat_status && (
                          <Link
                            to="/cfdi"
                            style={{ ...styles.actionBtn, textDecoration: 'none', display: 'inline-block' }}
                            title={n.cfdi_uuid ? `CFDI ${n.cfdi_sat_status} — UUID ${n.cfdi_uuid}` : `CFDI ${n.cfdi_sat_status}`}
                          >
                            🧾 {n.cfdi_sat_status === 'draft' ? 'CFDI draft' : 'View CFDI'}
                          </Link>
                        )}
                        {isMxOrg && !n.cfdi_sat_status && (n.status === 'issued' || n.status === 'applied') && n.invoice_id != null && (
                          <button
                            style={styles.actionBtn}
                            onClick={() => setStampId(n.id)}
                            disabled={stampMutation.isPending}
                            title={t('creditNoteList.stampThisCreditNoteAs')}
                          >
                            {t('creditNoteList.stampCfdi')}
                          </button>
                        )}
                        <button style={{ ...styles.actionBtn, color: 'var(--danger)' }} onClick={() => setDeleteId(n.id)} title={t('creditNoteList.deleteThisCreditNote')}>{t('creditNoteList.delete')}</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {meta && meta.totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>{t('creditNoteList.prev')}</button>
                <span style={styles.pageInfo}>{t('creditNoteList.page')}{page} {t('creditNoteList.of')}{meta.totalPages}</span>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.min(meta.totalPages, p + 1))} disabled={page === meta.totalPages}>{t('creditNoteList.next')}</button>
              </div>
            )}
          </>
        )}
      </div>

      {showNew && (
        <CreditNoteModal creditNote={null} onClose={() => setShowNew(false)} onSaved={invalidate} />
      )}

      {editNote && (
        <CreditNoteModal creditNote={editNote} clientName={clientNames.get(editNote.client_id)} onClose={() => setEditNote(null)} onSaved={invalidate} />
      )}

      {deleteId !== null && (
        <ConfirmDialog
          message="Delete this credit note? It will be soft-deleted and removed from the list."
          onConfirm={() => {
            deleteMutation.mutate(deleteId);
            setDeleteId(null);
          }}
          onCancel={() => setDeleteId(null)}
        />
      )}

      {stampId !== null && (
        <ConfirmDialog
          message="Stamp this credit note as a CFDI de Egreso at SAT? It will be fiscally bound to the credited invoice's CFDI (TipoRelacion 01) and can only be undone via SAT cancellation."
          onConfirm={() => {
            setStampMsg(null);
            stampMutation.mutate(stampId);
            setStampId(null);
          }}
          onCancel={() => setStampId(null)}
        />
      )}
    </div>
  );
}
