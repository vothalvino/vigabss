// =============================================================================
// VigaBSS 5.0 — Invoice Detail
// =============================================================================
// Shows a single invoice at /invoices/:id with:
//   • Invoice metadata (number, dates, status, amounts)
//   • Line items table
//   • Actions: Send Email, Download PDF, Record Payment
//   • Applied payments list
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import { useTimedMessage } from '@/hooks/useTimedMessage';
import { useParams, Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { DocumentDiscountForm, DiscountGivenBy, type DiscountLine } from '@/components/DocumentDiscount';
import { apiFetch } from '@/api/apiFetch';
import { styles as crudStyles } from './crudStyles';
import { useTranslation } from 'react-i18next';
import { api, tokenStore, authedFetch } from '@/api/client';
import type { InvoiceItemRow, InvoiceRow, PaymentAllocationRow } from '@/api/rows';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { extractApiError } from '@/components/ClientFormModal';
import { fetchAddonCatalog, fetchSellableInventoryItems, buildProductPickerEntries } from '@/api/addonCatalog';
import { RecordPaymentModal } from '@/components/RecordPaymentModal';
import { formatDate } from '@/lib/dates';
import { parseApiError } from '@/api/errors';
import { SandboxCfdiBadge } from '@/components/SandboxFiscal';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';
import { formatMoney } from '@/lib/money';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Invoice = InvoiceRow;
type InvoiceItem = InvoiceItemRow;

// A line's tax_rate is a fraction (0.1600 = 16%) joined from tax_rates or the
// invoice; it was printed raw, and before FE-19 it was never sent at all.
export function taxPercent(rate: string | number | null | undefined): string {
  if (rate === null || rate === undefined || rate === '') return '—';
  const n = Number(rate);
  return Number.isFinite(n) ? `${parseFloat((n * 100).toFixed(2))}%` : '—';
}

type Payment = PaymentAllocationRow;

interface Client {
  id: number;
  name: string;
  email: string | null;
}

interface CfdiDoc {
  id: number;
  uuid: string | null;
  pac_environment?: 'sandbox' | 'production' | null;
  sat_status: 'draft' | 'vigente' | 'cancelado' | 'cancel_pending' | null;
  /** Last failed stamp attempt (draft only). */
  stamp_error?: string | null;
  /** 1 = the last attempt got no definite answer and may be stamped: retry first. */
  stamp_ambiguous?: number | boolean | null;
}

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

const API_BASE = '/api/v1';

async function fetchInvoice(id: string): Promise<Invoice> {
  const res = await api.GET('/invoices/{id}', { params: { path: { id: Number(id) } } });
  if (res.error || !res.data) throw new Error('Invoice not found');
  return res.data.data;
}

async function fetchItems(id: string): Promise<InvoiceItem[]> {
  const res = await api.GET('/invoices/{id}/items', { params: { path: { id: Number(id) } } });
  return res.data?.data ?? [];
}

async function fetchAppliedPayments(id: string): Promise<Payment[]> {
  const res = await api.GET('/invoices/{id}/payments', { params: { path: { id: Number(id) } } });
  return res.data?.data ?? [];
}

async function fetchClient(id: number): Promise<Client> {
  const res = await api.GET('/clients/{id}', { params: { path: { id } } });
  if (res.error) throw new Error('Client not found');
  return (res.data as unknown as { data: Client }).data ?? (res.data as unknown as Client);
}

// CFDIs stamped for this invoice. A stamped CFDI is registered at SAT the
// moment it is timbrado, so while one is vigente (or its cancellation is still
// pending at SAT) the invoice must be CANCELLED through SAT with a motivo —
// an internal void would leave the CFDI fiscally valid with the government.
// Best-effort: roles without cfdi_documents.view (or an error) just see the
// plain Void button, and the backend's 422 INVOICE_STAMPED guard stays
// authoritative.
async function fetchInvoiceCfdis(invoiceId: number): Promise<CfdiDoc[]> {
  const res = await authedFetch(`${API_BASE}/cfdi-documents?invoice_id=${invoiceId}&limit=100`);
  if (!res.ok) return [];
  const body = await res.json().catch(() => ({})) as { data?: CfdiDoc[] };
  return body.data ?? [];
}

// Same call CfdiList.tsx makes: POST /cfdi/cancel submits the cancellation to
// SAT via the org's PAC. Once SAT accepts, the backend marks the invoice
// 'cancelled' automatically (cfdiService → billingService.cancelInvoiceForSat).
// Returns the SAT outcome: 'cancelado' (accepted) or 'cancel_pending'
// (awaiting SAT). A 'rejected' outcome arrives as HTTP 200 — the request
// succeeded but SAT refused — so it must be surfaced as an error, not success.
async function cancelCfdiAtSat(cfdiDocumentId: number, reason: string, replacementUuid?: string): Promise<string> {
  const body: Record<string, unknown> = { cfdi_document_id: cfdiDocumentId, reason };
  if (replacementUuid) body.replacement_uuid = replacementUuid;
  const res = await authedFetch(`${API_BASE}/cfdi/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const resBody = await res.json().catch(() => ({})) as { data?: { status?: string }; error?: { message?: string } };
  if (!res.ok) {
    throw new Error(resBody.error?.message ?? 'Failed to cancel CFDI');
  }
  const satStatus = resBody.data?.status ?? 'cancel_pending';
  if (satStatus === 'rejected') {
    throw new Error('SAT rejected the cancellation — the CFDI remains vigente.');
  }
  return satStatus;
}

interface StampResult {
  cfdi_document_id: number;
  serie: string;
  uuid: string | null;
  sat_status: string;
  stamped: boolean;
  stamp_error?: string;
}

// Stamp-later: converts the invoice into a CFDI 4.0 and submits it to the
// org's PAC. 200 with stamped:false + stamp_error = the CFDI was created
// (draft, XML stored) but the PAC call failed — retryable from /cfdi.
async function stampInvoiceAtSat(invoiceId: number, body: { uso_cfdi?: string; forma_pago?: string }): Promise<StampResult> {
  const res = await authedFetch(`${API_BASE}/invoices/${invoiceId}/stamp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const resBody = await res.json().catch(() => ({})) as { data?: StampResult; error?: { message?: string } };
  if (!res.ok) throw new Error(resBody.error?.message ?? 'Failed to stamp invoice');
  return resBody.data as StampResult;
}

async function fetchClientMxProfile(clientId: number): Promise<{ rfc?: string; razon_social?: string; uso_cfdi_default?: string; regimen_fiscal?: string } | null> {
  const res = await authedFetch(`${API_BASE}/clients/${clientId}/mx-profile`);
  if (!res.ok) return null;
  const body = await res.json().catch(() => ({})) as { data?: { rfc?: string; razon_social?: string; uso_cfdi_default?: string; regimen_fiscal?: string } | null };
  return body.data ?? null;
}

async function sendInvoiceEmail(invoiceId: number): Promise<{ to: string }> {
  const res = await authedFetch(`${API_BASE}/invoices/${invoiceId}/send-email`, {
    method: 'POST',
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(parseApiError(body, 'Failed to send email'));
  return body as { to: string };
}

interface UpdateInvoiceBody {
  invoice_number?: string;
  currency?: string;
  due_date?: string;
  status?: string;
  subtotal?: number;
  tax_amount?: number;
  total?: number;
}

async function updateInvoice(id: number, body: UpdateInvoiceBody): Promise<void> {
  const { error } = await api.PUT('/invoices/{id}', {
    params: { path: { id } },
    body: body as never,
  });
  if (error) throw new Error(extractApiError(error, 'Failed to update invoice'));
}

interface AddInvoiceItemBody {
  description: string;
  quantity: number;
  unit_price: number;
  amount: number;
  inventory_item_id?: number;
}

async function addInvoiceItem(invoiceId: number, body: AddInvoiceItemBody): Promise<InvoiceItem> {
  const res = await api.POST('/invoices/{id}/items', {
    params: { path: { id: invoiceId } },
    body: body as never,
  });
  if ((res as { error?: unknown }).error) {
    throw new Error(extractApiError((res as { error: unknown }).error, 'Failed to add item'));
  }
  return (res.data as { data: InvoiceItem }).data;
}

// NOTE: there is deliberately no computeInvoiceTotals helper here any more.
// Invoice totals are owned by the server — POST /invoices/:id/items applies a
// delta transactionally — and a second, client-side opinion about what they
// should be is what corrupted them. QuoteDetail.tsx keeps its own helper
// because a quote's totals genuinely are derived client-side before it is
// converted; an invoice's are not.

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(dateStr: string | null | undefined): string {
  // Calendar dates must not shift a day in the browser's zone (FE-10).
  return formatDate(dateStr);
}

const STATUS_COLORS: StatusColors = {
  draft:     { bg: 'var(--bg-subtle)', color: 'var(--text-muted)' },
  pending:   { bg: '#ede9fe', color: '#5b21b6' },
  sent:      { bg: 'var(--info-soft)', color: 'var(--info)' },
  paid:      { bg: 'var(--success-soft)', color: 'var(--success)' },
  overdue:   { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  cancelled: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
  void:      { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
};

// SAT status of the invoice's CFDI: vigente = registered and fiscally valid at
// SAT; cancel_pending = cancellation submitted, awaiting SAT; cancelado = SAT
// accepted the cancellation.
function CfdiSatBadge({ satStatus }: { satStatus: CfdiDoc['sat_status'] }) {
  const map: Record<string, { bg: string; color: string; label: string }> = {
    vigente:        { bg: 'var(--success-soft)', color: 'var(--success)', label: 'Vigente' },
    cancel_pending: { bg: 'var(--warning-soft)', color: 'var(--warning)', label: 'Cancel pending' },
    cancelado:      { bg: 'var(--danger-soft)', color: 'var(--danger)', label: 'Cancelado' },
    draft:          { bg: 'var(--bg-subtle)', color: 'var(--text-muted)', label: 'Draft' },
  };
  const s = map[satStatus ?? ''] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)', label: satStatus ?? '—' };
  return (
    <span style={{
      background: s.bg, color: s.color, padding: '3px 10px',
      borderRadius: 12, fontSize: '0.78rem', fontWeight: 600,
    }}>
      {s.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Add Line Item form — the invoice's first-ever add-item UI (previously
// invoice_items could only be created via POST /invoices/generate). Mirrors
// QuoteDetail.tsx's AddItemForm: an inline card, not a modal, with an
// optional product-catalog picker on top of the always-available free-text
// fields (picking a product just autofills description/unit price and tags
// the line with inventory_item_id — the fields stay editable either way).
// invoice_items has no PUT/DELETE route (mirrors quote_items), so items can
// be added but not edited/removed once saved.
// ---------------------------------------------------------------------------

interface AddInvoiceItemFormProps {
  onAdd: (form: { description: string; quantity: string; unit_price: string; inventory_item_id?: number }) => void;
  pending: boolean;
  error: string;
}

function AddInvoiceItemForm({ onAdd, pending, error }: AddInvoiceItemFormProps) {
  const { t } = useTranslation();
  const [productId, setProductId] = useState('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [formError, setFormError] = useState('');

  // The picker is a UNION of the curated addon catalog and active inventory
  // items not already linked by one of those addons (see
  // buildProductPickerEntries) — an inventory item is sellable on invoices
  // directly, no addon detour required.
  const { data: catalog = [] } = useQuery({ queryKey: ['addon-catalog'], queryFn: fetchAddonCatalog });
  const { data: sellableItems = [] } = useQuery({ queryKey: ['sellable-inventory-items'], queryFn: fetchSellableInventoryItems });
  const entries = buildProductPickerEntries(catalog, sellableItems);
  // inventory_item_id-linked lines must carry a WHOLE-number quantity — the
  // backend 422s otherwise (migration 390: DECIMAL(10,2) line qty vs INT
  // stock/ledger). Free-text lines keep the usual step=0.01.
  const selectedEntry = entries.find(e => e.value === productId);
  const isInventoryLinked = !!selectedEntry?.inventory_item_id;

  function selectProduct(id: string) {
    setProductId(id);
    setFormError('');
    const entry = entries.find(e => e.value === id);
    if (entry) {
      setDescription(entry.label);
      setUnitPrice(entry.price);
      if (entry.inventory_item_id && !Number.isInteger(parseFloat(quantity))) {
        setQuantity('1');
      }
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    const selected = entries.find(e => e.value === productId);
    if (selected?.inventory_item_id && !Number.isInteger(parseFloat(quantity))) {
      setFormError(t('invoiceDetail.addItem.integerQuantityRequired'));
      return;
    }
    onAdd({
      description,
      quantity,
      unit_price: unitPrice,
      ...(selected?.inventory_item_id ? { inventory_item_id: selected.inventory_item_id } : {}),
    });
    // Reset for the next line item immediately (mirrors QuoteDetail.tsx).
    setProductId('');
    setDescription('');
    setQuantity('1');
    setUnitPrice('');
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
      {entries.length > 0 && (
        <div style={{ flex: '1 1 220px' }}>
          <label style={labelStyle} htmlFor="invoice-item-product">{t('productPicker.label')}</label>
          <select id="invoice-item-product" style={inputStyle} value={productId} onChange={e => selectProduct(e.target.value)}>
            <option value="">{t('productPicker.customOption')}</option>
            {entries.map(e => (
              <option
                key={e.value}
                value={e.value}
                style={e.quantityOnHand !== null && e.quantityOnHand <= 0 ? { color: 'var(--danger)' } : undefined}
              >
                {e.label} — {e.price}
                {e.quantityOnHand !== null ? ` (${t('productPicker.onHand', { count: e.quantityOnHand })})` : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      <div style={{ flex: '2 1 200px' }}>
        <label style={labelStyle} htmlFor="invoice-item-description">{t('invoiceDetail.addItem.description')}</label>
        <input id="invoice-item-description" style={inputStyle} type="text" maxLength={500} required value={description} onChange={e => setDescription(e.target.value)} />
      </div>
      <div style={{ flex: '1 1 90px' }}>
        <label style={labelStyle} htmlFor="invoice-item-quantity">{t('invoiceDetail.addItem.quantity')}</label>
        <input
          id="invoice-item-quantity" style={inputStyle} type="number"
          min={isInventoryLinked ? '1' : '0.01'}
          step={isInventoryLinked ? '1' : '0.01'}
          required value={quantity} onChange={e => setQuantity(e.target.value)}
        />
      </div>
      <div style={{ flex: '1 1 120px' }}>
        <label style={labelStyle} htmlFor="invoice-item-unit-price">{t('invoiceDetail.addItem.unitPrice')}</label>
        <input id="invoice-item-unit-price" style={inputStyle} type="number" min="0" step="0.01" required value={unitPrice} onChange={e => setUnitPrice(e.target.value)} />
      </div>
      <button type="submit" style={submitBtn} disabled={pending}>
        {pending ? t('invoiceDetail.addItem.adding') : t('invoiceDetail.addItem.add')}
      </button>
      {(formError || error) && <p style={{ ...errorBox, flexBasis: '100%' }}>{formError || error}</p>}
    </form>
  );
}

// ---------------------------------------------------------------------------
// Edit Invoice Modal
// ---------------------------------------------------------------------------

// 'cancelled' is deliberately absent: it means "CFDI cancelled at SAT" and is
// set only by the SAT cancellation flow (the backend 422s a manual set).
// 'void' stays listed because selecting it routes through the void flow.
// 'paid' and 'overdue' are not settable either: paid follows payment
// allocation and overdue is derived from the due date (BIL-27). The invoice's
// current status is still shown so the form opens on it.
const INVOICE_STATUSES = ['draft', 'issued', 'void'];

interface EditInvoiceModalProps {
  invoice: Invoice;
  onClose: () => void;
  onSaved: () => void;
}

function EditInvoiceModal({ invoice, onClose, onSaved }: EditInvoiceModalProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    invoice_number: invoice.invoice_number ?? '',
    currency: invoice.currency || 'MXN',
    due_date: invoice.due_date ? invoice.due_date.split('T')[0] : '',
    status: invoice.status,
    subtotal: invoice.subtotal ?? '',
    tax_amount: invoice.tax_amount ?? '',
    total: invoice.total ?? '',
  });
  const [error, setError] = useState('');

  function setField(name: keyof typeof form, value: string) {
    setForm(prev => ({ ...prev, [name]: value }));
  }

  const mutation = useMutation({
    mutationFn: () => {
      // Send status only when it changed, so editing a paid invoice's number or
      // due date does not resubmit a status the API no longer accepts.
      const body: UpdateInvoiceBody = {};
      if (form.status !== invoice.status) body.status = form.status;
      if (form.invoice_number.trim()) body.invoice_number = form.invoice_number.trim();
      if (form.currency.trim()) body.currency = form.currency.trim();
      if (form.due_date) body.due_date = form.due_date;
      if (form.subtotal !== '') body.subtotal = parseFloat(form.subtotal);
      if (form.tax_amount !== '') body.tax_amount = parseFloat(form.tax_amount);
      if (form.total !== '') body.total = parseFloat(form.total);
      return updateInvoice(invoice.id, body);
    },
    onSuccess: () => { onSaved(); onClose(); },
    onError: (err: Error) => setError(err.message),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    mutation.mutate();
  }

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('invoiceDetail.ui.editInvoice')}>
      <div style={modalBox}>
        <h3 style={{ margin: '0 0 1rem' }}>{t('invoiceDetail.ui.editInvoice')}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <label style={labelStyle}>{t('invoiceDetail.ui.invoiceNumber')}</label>
          <input style={inputStyle} value={form.invoice_number} onChange={e => setField('invoice_number', e.target.value)} />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 12px' }}>
            <div>
              <label style={labelStyle}>{t('invoiceDetail.ui.status')}</label>
              <select style={inputStyle} value={form.status} onChange={e => setField('status', e.target.value)}>
                {!INVOICE_STATUSES.includes(invoice.status) && <option value={invoice.status} disabled>{invoice.status}</option>}
                {INVOICE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>{t('invoiceDetail.ui.currency')}</label>
              <input style={inputStyle} maxLength={3} value={form.currency} onChange={e => setField('currency', e.target.value.toUpperCase())} />
            </div>
          </div>

          <label style={labelStyle}>{t('invoiceDetail.ui.dueDate')}</label>
          <input type="date" style={inputStyle} value={form.due_date} onChange={e => setField('due_date', e.target.value)} />

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0 12px' }}>
            <div>
              <label style={labelStyle}>{t('invoiceDetail.ui.subtotal')}</label>
              <input type="number" step="0.01" min="0" style={inputStyle} value={form.subtotal} onChange={e => setField('subtotal', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>{t('invoiceDetail.ui.tax')}</label>
              <input type="number" step="0.01" min="0" style={inputStyle} value={form.tax_amount} onChange={e => setField('tax_amount', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>{t('invoiceDetail.ui.total')}</label>
              <input type="number" step="0.01" min="0" style={inputStyle} value={form.total} onChange={e => setField('total', e.target.value)} />
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn} disabled={mutation.isPending}>{t('invoiceDetail.ui.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}


// ---------------------------------------------------------------------------
// Stamp (SAT) modal — stamp-later conversion
// ---------------------------------------------------------------------------

const USO_CFDI_OPTIONS = [
  { code: 'G03', label: 'G03 — Gastos en general' },
  { code: 'G01', label: 'G01 — Adquisición de mercancías' },
  { code: 'I04', label: 'I04 — Equipo de cómputo y accesorios' },
  { code: 'S01', label: 'S01 — Sin efectos fiscales' },
];
// Regímenes SAT admits G03 for (mirrors src/utils/satCatalogs.js). Others,
// e.g. 605 sueldos or 616 sin obligaciones, default to S01 (BIL-26).
const G03_REGIMES = new Set(['601', '603', '606', '612', '620', '621', '622', '623', '624', '625', '626']);

const FORMA_PAGO_OPTIONS = [
  { code: '01', label: '01 — Efectivo' },
  { code: '03', label: '03 — Transferencia (SPEI)' },
  { code: '04', label: '04 — Tarjeta de crédito' },
  { code: '28', label: '28 — Tarjeta de débito' },
  { code: '06', label: '06 — Dinero electrónico (CoDi)' },
];

interface StampCfdiModalProps {
  invoice: Invoice;
  onClose: () => void;
  onStamped: (r: StampResult) => void;
}

function StampCfdiModal({ invoice, onClose, onStamped }: StampCfdiModalProps) {
  const { t } = useTranslation();
  const [usoCfdi, setUsoCfdi] = useState('G03');
  const [formaPago, setFormaPago] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const isPaid = invoice.status === 'paid';

  // The receptor preview: shows who the CFDI will be issued to, or a clear
  // warning + link when the client has no MX fiscal profile yet (the backend
  // 422s the same condition — this just surfaces it before submitting).
  const profileQ = useQuery({
    queryKey: ['client-mx-profile', invoice.client_id],
    queryFn: () => fetchClientMxProfile(invoice.client_id),
  });

  // Apply the client's default uso CFDI exactly once — a later refetch must
  // never silently overwrite a manual selection.
  const appliedDefault = useRef(false);
  useEffect(() => {
    if (!appliedDefault.current && profileQ.data) {
      const regimen = profileQ.data.regimen_fiscal;
      const fallback = !regimen || G03_REGIMES.has(regimen) ? 'G03' : 'S01';
      setUsoCfdi(profileQ.data.uso_cfdi_default || fallback);
      appliedDefault.current = true;
    }
  }, [profileQ.data]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const body: { uso_cfdi?: string; forma_pago?: string } = { uso_cfdi: usoCfdi };
      if (isPaid && formaPago) body.forma_pago = formaPago;
      const result = await stampInvoiceAtSat(invoice.id, body);
      onStamped(result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stamp invoice');
    } finally {
      setSubmitting(false);
    }
  }

  const profile = profileQ.data;
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('invoiceDetail.ui.stampInvoiceSat')}>
      <div style={modalBox}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{t('invoiceDetail.ui.stampInvoiceSat')}</h3>
        <p style={{ margin: '0 0 0.75rem', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
          {invoice.invoice_number || `#${invoice.id}`} — {formatMoney(invoice.total, invoice.currency)}
        </p>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          {t('invoiceDetail.ui.thisConvertsTheInvoiceInto')}
        </p>
        {!profileQ.isLoading && (profile?.rfc ? (
          <p style={{ margin: '0 0 0.75rem', fontSize: '0.8rem', color: 'var(--success)' }}>
            {t('invoiceDetail.ui.receptor')}<span style={{ fontFamily: 'monospace' }}>{profile.rfc}</span> — {profile.razon_social}
          </p>
        ) : (
          <p style={{ margin: '0 0 0.75rem', fontSize: '0.8rem', color: 'var(--danger)' }}>
            {t('invoiceDetail.ui.theClientHasNoMx')}{' '}
            <Link to={`/clients/${invoice.client_id}`} style={{ color: 'var(--accent)' }}>{t('invoiceDetail.ui.completeItOnTheClient')}</Link>{' '}
            {t('invoiceDetail.ui.beforeStamping')}
          </p>
        ))}
        <p style={{ margin: '0 0 1rem', fontSize: '0.8rem', color: 'var(--text-muted)' }}>
          {t('invoiceDetail.ui.metodoDePago')}<strong>{isPaid ? 'PUE (paid in full)' : 'PPD (payment pending — forma 99)'}</strong>
        </p>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <label style={labelStyle} htmlFor="stamp-uso-cfdi">{t('invoiceDetail.ui.usoCfdi')}</label>
          <select id="stamp-uso-cfdi" style={inputStyle} value={usoCfdi} onChange={e => setUsoCfdi(e.target.value)}>
            {/* keep a client-default code visible even if not in the short list */}
            {usoCfdi && !USO_CFDI_OPTIONS.some(o => o.code === usoCfdi) && (
              <option value={usoCfdi}>{usoCfdi}</option>
            )}
            {USO_CFDI_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.label}</option>)}
          </select>

          {isPaid && (
            <>
              <label style={labelStyle} htmlFor="stamp-forma-pago">{t('invoiceDetail.ui.formaDePago')}</label>
              <select id="stamp-forma-pago" style={inputStyle} value={formaPago} onChange={e => setFormaPago(e.target.value)}>
                <option value="">{t('invoiceDetail.ui.fromTheSettlingPayment')}</option>
                {FORMA_PAGO_OPTIONS.map(o => <option key={o.code} value={o.code}>{o.label}</option>)}
              </select>
            </>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn} disabled={submitting}>{t('invoiceDetail.ui.cancel')}</button>
            <button type="submit" style={actionBtn('#047857')} disabled={submitting || profileQ.isLoading || !profile?.rfc}>
              {submitting ? 'Stamping…' : 'Stamp now'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cancel CFDI at SAT modal
// ---------------------------------------------------------------------------

// SAT cancellation reasons (motivo) — same catalog as CfdiList.tsx's modal.
const SAT_CANCEL_REASONS = [
  { code: '01', label: '01 — Comprobante emitido con errores con relación' },
  { code: '02', label: '02 — Comprobante emitido con errores sin relación' },
  { code: '03', label: '03 — No se llevó a cabo la operación' },
  { code: '04', label: '04 — Operación nominativa relacionada en CFDI global' },
];

interface CancelCfdiModalProps {
  cfdi: CfdiDoc;
  invoiceNumber: string;
  // Sum of payments currently applied to the invoice (0 when none) — SAT
  // acceptance releases them to client credit, and the operator must see that
  // BEFORE submitting the cancellation.
  appliedTotal: number;
  currency: string;
  onClose: () => void;
  // Receives the SAT outcome: 'cancelado' (accepted now) or 'cancel_pending'.
  onCancelled: (satStatus: string) => void;
}

function CancelCfdiModal({ cfdi, invoiceNumber, appliedTotal, currency, onClose, onCancelled }: CancelCfdiModalProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('02');
  const [replacementUuid, setReplacementUuid] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedUuid = replacementUuid.trim();
    if (reason === '01' && !trimmedUuid) {
      setError('Motivo 01 requires a replacement UUID (folio de sustitución).');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const satStatus = await cancelCfdiAtSat(cfdi.id, reason, reason === '01' ? trimmedUuid : undefined);
      onCancelled(satStatus);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel CFDI');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('invoiceDetail.ui.cancelCfdiAtSat')}>
      <div style={modalBox}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{t('invoiceDetail.ui.cancelCfdiAtSat')}</h3>
        <p style={{ margin: '0 0 0.75rem', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
          {t('invoiceDetail.ui.invoice')}{invoiceNumber} {t('invoiceDetail.ui.uuid')}<span style={{ fontFamily: 'monospace' }}>{cfdi.uuid ?? `#${cfdi.id}`}</span>
        </p>
        <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          {t('invoiceDetail.ui.thisCfdiIsRegisteredWith')}
        </p>
        {appliedTotal > 0 && (
          <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: 'var(--warning)', background: 'var(--warning-soft)', padding: '8px 10px', borderRadius: 6 }}>
            {t('invoiceDetail.ui.thisInvoiceHas')}<strong>{formatMoney(String(appliedTotal), currency)}</strong> {t('invoiceDetail.ui.inAppliedPaymentsSatAcceptance')}
          </p>
        )}
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <label style={labelStyle} htmlFor="cfdi-cancel-reason">{t('invoiceDetail.ui.cancellationReasonSat')}</label>
          <select id="cfdi-cancel-reason" style={inputStyle} value={reason} onChange={e => setReason(e.target.value)} required>
            {SAT_CANCEL_REASONS.map(r => (
              <option key={r.code} value={r.code}>{r.label}</option>
            ))}
          </select>

          {reason === '01' && (
            <>
              <label style={labelStyle} htmlFor="cfdi-cancel-replacement-uuid">{t('invoiceDetail.ui.replacementUuidRequiredForReason')}</label>
              <input
                id="cfdi-cancel-replacement-uuid"
                style={inputStyle}
                type="text"
                placeholder={t('invoiceDetail.ui.xxxxxxxxXxxxXxxxXxxxXxxxxxxxxxxx')}
                value={replacementUuid}
                onChange={e => setReplacementUuid(e.target.value)}
                required
              />
            </>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn} disabled={submitting}>{t('invoiceDetail.ui.dismiss')}</button>
            <button type="submit" style={actionBtn('#b91c1c')} disabled={submitting}>
              {submitting ? 'Cancelling…' : 'Cancel CFDI'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------

export function InvoiceDetail() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  // Stamp-later only exists for MX-locale orgs: in a global org an invoice is
  // simply an invoice, and no SAT affordances render at all.
  const isMxOrg = user?.organization_locale === 'MX';
  // Each action shows only to holders of the slug its route checks (FE-13).
  const canUpdate = can(user, 'invoices.update');
  const canRecordPayment = can(user, 'payments.create');
  const canStamp = can(user, 'cfdi_documents.create');
  const canChangeCfdi = can(user, 'cfdi_documents.update');
  const [showPayment, setShowPayment] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showCancelCfdi, setShowCancelCfdi] = useState(false);
  const [showStamp, setShowStamp] = useState(false);
  const [toastMsg, showToast] = useTimedMessage();
  const [addItemError, setAddItemError] = useState('');

  const invoiceQ = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => fetchInvoice(id!),
    enabled: !!id,
  });

  const itemsQ = useQuery({
    queryKey: ['invoice-items', id],
    queryFn: () => fetchItems(id!),
    enabled: !!id,
  });

  const paymentsQ = useQuery({
    queryKey: ['invoice-payments', id],
    queryFn: () => fetchAppliedPayments(id!),
    enabled: !!id,
  });

  const clientQ = useQuery({
    queryKey: ['client', invoiceQ.data?.client_id],
    queryFn: () => fetchClient(invoiceQ.data!.client_id),
    enabled: !!invoiceQ.data?.client_id,
  });

  const cfdiQ = useQuery({
    queryKey: ['invoice-cfdi', id],
    queryFn: () => fetchInvoiceCfdis(Number(id)),
    enabled: !!id,
  });
  // The CFDI that still binds this invoice at SAT (vigente, or with a SAT
  // cancellation in flight). While one exists, Void is replaced by Cancel-at-SAT.
  const liveCfdi = (cfdiQ.data ?? []).find(d => d.sat_status === 'vigente' || d.sat_status === 'cancel_pending') ?? null;
  // A draft = a stamp-later conversion whose PAC call failed — recoverable via
  // retry (POST /cfdi/stamp on the existing doc), never re-converted.
  const draftCfdi = (cfdiQ.data ?? []).find(d => d.sat_status === 'draft') ?? null;
  // For the metadata card: prefer the live CFDI, else show a cancelled one so a
  // SAT-cancelled invoice still displays its fiscal history.
  const displayCfdi = liveCfdi ?? (cfdiQ.data ?? []).find(d => d.sat_status === 'cancelado') ?? null;

  const sendEmailMutation = useMutation({
    mutationFn: () => sendInvoiceEmail(Number(id)),
    onSuccess: (result) => {
      showToast(`Invoice emailed to ${result.to}`);
      qc.invalidateQueries({ queryKey: ['invoice', id] });
    },
    onError: (err: Error) => showToast(`Error: ${err.message}`),
  });

  const removeDiscount = useMutation({
    mutationFn: (itemId: number) => apiFetch(`/invoices/${id}/discounts/${itemId}`, { method: 'DELETE' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoice', id] });
      qc.invalidateQueries({ queryKey: ['invoice-items', id] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      showToast(t('documentDiscount.removed'));
    },
    onError: (err: Error) => showToast(err.message),
  });

  const addItemMutation = useMutation({
    mutationFn: async (form: { description: string; quantity: string; unit_price: string; inventory_item_id?: number }) => {
      const quantity = parseFloat(form.quantity);
      const unitPrice = parseFloat(form.unit_price);
      const amount = Math.round(quantity * unitPrice * 100) / 100;
      await addInvoiceItem(Number(id), {
        description: form.description.trim(),
        quantity,
        unit_price: unitPrice,
        amount,
        ...(form.inventory_item_id ? { inventory_item_id: form.inventory_item_id } : {}),
      });
      // No follow-up total write. POST /invoices/:id/items already applies the
      // change as an authoritative DELTA (`SET subtotal = subtotal + ?, ...` in
      // billingService.applyItemTotals) inside the same transaction that
      // inserts the line, under SELECT ... FOR UPDATE, and refreshes paid
      // status afterwards.
      //
      // Recomputing here from the visible lines and PUTting the result did not
      // merely duplicate that work, it OVERWROTE it with a different number:
      // any invoice whose header total is not the exact sum of its line items —
      // an imported one, or one created with totals before its lines — was
      // silently rewritten to the sum of whatever lines happened to be
      // fetched, taking the client's balance with it.
      //
      // It also issued a second write that assertNoLiveCfdi would reject, so
      // adding a line to an invoice with a live CFDI 422'd after the guard
      // landed in #532 even though the line itself had been accepted.
      //
      // onSuccess invalidates ['invoice', id], so the header re-reads the
      // authoritative totals from the server.
    },
    onSuccess: () => {
      setAddItemError('');
      qc.invalidateQueries({ queryKey: ['invoice', id] });
      qc.invalidateQueries({ queryKey: ['invoice-items', id] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      showToast(t('invoiceDetail.toasts.itemAdded'));
    },
    onError: (err: Error) => setAddItemError(err.message),
  });

  // Retry a failed stamp-later PAC submission on the existing draft CFDI.
  const retryStampMutation = useMutation({
    mutationFn: async (cfdiDocumentId: number) => {
      const res = await authedFetch(`${API_BASE}/cfdi/stamp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cfdi_document_id: cfdiDocumentId }),
      });
      const body = await res.json().catch(() => ({})) as { data?: { uuid?: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(body.error?.message ?? 'Failed to stamp CFDI');
      return body.data;
    },
    onSuccess: (d) => {
      showToast(`CFDI stamped — UUID ${d?.uuid ?? ''}`);
      qc.invalidateQueries({ queryKey: ['invoice-cfdi', id] });
      qc.invalidateQueries({ queryKey: ['invoice', id] });
    },
    onError: (err: Error) => showToast(`Error: ${err.message}`),
  });

  // A refused draft is rebuilt from the invoice as it is now (new Fecha,
  // current client fiscal data) or discarded, which also unfreezes the invoice.
  const rebuildDraftMutation = useMutation({
    mutationFn: async (cfdiDocumentId: number) => {
      const res = await authedFetch(`${API_BASE}/cfdi-documents/${cfdiDocumentId}/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = await res.json().catch(() => ({})) as { data?: { uuid?: string; stamped?: boolean; stamp_error?: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(body.error?.message ?? 'Failed to rebuild the CFDI');
      return body.data;
    },
    onSuccess: (d) => {
      showToast(d?.stamped ? `CFDI rebuilt and stamped — UUID ${d.uuid ?? ''}` : `CFDI rebuilt; stamping failed: ${d?.stamp_error ?? ''}`);
      qc.invalidateQueries({ queryKey: ['invoice-cfdi', id] });
      qc.invalidateQueries({ queryKey: ['invoice', id] });
    },
    onError: (err: Error) => showToast(`Error: ${err.message}`),
  });

  const discardDraftMutation = useMutation({
    mutationFn: async (cfdiDocumentId: number) => {
      const res = await authedFetch(`${API_BASE}/cfdi-documents/${cfdiDocumentId}`, { method: 'DELETE' });
      const body = await res.json().catch(() => ({})) as { error?: { message?: string } };
      if (!res.ok) throw new Error(body.error?.message ?? 'Failed to discard the draft CFDI');
    },
    onSuccess: () => {
      showToast('Draft CFDI discarded');
      qc.invalidateQueries({ queryKey: ['invoice-cfdi', id] });
      qc.invalidateQueries({ queryKey: ['invoice', id] });
    },
    onError: (err: Error) => showToast(`Error: ${err.message}`),
  });

  const voidMutation = useMutation({
    mutationFn: () => updateInvoice(Number(id), { status: 'void' }),
    onSuccess: () => {
      showToast('Invoice voided');
      qc.invalidateQueries({ queryKey: ['invoice', id] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (err: Error) => showToast(`Error: ${err.message}`),
  });

  function handleVoid() {
    // Voiding never strips payments as a side effect: the backend refuses
    // (422 INVOICE_HAS_PAYMENTS) while allocations exist. Deallocating is a
    // deliberate separate step (payment page → Unapply), which turns each
    // payment into unallocated client credit ready to reallocate.
    if ((paymentsQ.data ?? []).length > 0) {
      showToast('This invoice has payment(s) applied. Unapply them first (open the payment and use Unapply) — each becomes client credit — then void.');
      return;
    }
    if (window.confirm('Void this invoice? This marks it as void and cannot be undone.')) {
      voidMutation.mutate();
    }
  }


  async function handleDownloadPdf() {
    const token = tokenStore.getAccess();
    const url = `${API_BASE}/pdf/invoices/${id}`;
    try {
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to download PDF');
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `invoice-${invoice?.invoice_number || id}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    } catch (err) {
      showToast(`Error: ${err instanceof Error ? err.message : 'Download failed'}`);
    }
  }

  const invoice = invoiceQ.data;
  const client = clientQ.data;

  return (
    <div style={{ padding: '1.5rem', maxWidth: 860 }}>
      {/* Breadcrumb */}
      <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '0.75rem' }}>
        <Link to="/invoices" style={{ color: 'var(--text-muted)', textDecoration: 'none' }}>{t('invoiceDetail.ui.invoices')}</Link>
        {invoice && <> / {invoice.invoice_number || `#${invoice.id}`}</>}
      </div>

      {invoiceQ.isLoading && <p style={{ color: 'var(--text-muted)' }}>{t('invoiceDetail.ui.loading')}</p>}
      {invoiceQ.isError && <p style={{ color: 'var(--accent)' }}>{t('invoiceDetail.ui.invoiceNotFound')}</p>}

      {invoice && (
        <>
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '1.25rem', gap: 12, flexWrap: 'wrap' }}>
            <div>
              <h1 style={{ margin: 0, fontSize: '1.4rem', fontWeight: 700 }}>
                {invoice.invoice_number || `Invoice #${invoice.id}`}
              </h1>
              {client && (
                <div style={{ marginTop: 4, fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                  {t('invoiceDetail.ui.client')}{' '}
                  <Link to={`/clients/${client.id}`} style={{ color: 'var(--accent)', textDecoration: 'none' }}>
                    {client.name}
                  </Link>
                  {client.email && <span style={{ marginLeft: 8, color: 'var(--text-muted)' }}>{client.email}</span>}
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {canUpdate && (
                <button
                  onClick={() => sendEmailMutation.mutate()}
                  disabled={sendEmailMutation.isPending}
                  style={actionBtn('#2563eb')}
                >
                  {sendEmailMutation.isPending ? 'Sending…' : '✉️ Send Email'}
                </button>
              )}
              <button onClick={handleDownloadPdf} style={actionBtn('#059669')}>
                {t('invoiceDetail.ui.downloadPdf')}
              </button>
              {canUpdate && <button
                onClick={() => setShowEdit(true)}
                disabled={['void', 'cancelled'].includes(invoice.status)}
                style={actionBtn('#6b7280')}
                title={invoice.status === 'void' ? 'Voided invoices cannot be edited'
                  : invoice.status === 'cancelled' ? 'SAT-cancelled invoices cannot be edited'
                  : undefined}
              >
                {t('invoiceDetail.ui.edit')}
              </button>}
              {canRecordPayment && <button
                onClick={() => setShowPayment(true)}
                // Only payable statuses — a draft/cancelled invoice never
                // appears in the payment modal's checklist, so opening it from
                // one just records unallocatable credit.
                disabled={!['issued', 'sent', 'overdue'].includes(invoice.status)}
                title={!['issued', 'sent', 'overdue'].includes(invoice.status) ? 'Only issued, sent, or overdue invoices can receive payments' : undefined}
                style={actionBtn('var(--accent)')}
              >
                {t('invoiceDetail.ui.recordPayment')}
              </button>}
              {canStamp && isMxOrg && cfdiQ.isSuccess && (cfdiQ.data ?? []).length === 0 && ['issued', 'sent', 'overdue', 'paid'].includes(invoice.status) && (
                <button
                  onClick={() => setShowStamp(true)}
                  style={actionBtn('#047857')}
                  title={t('invoiceDetail.ui.convertThisInvoiceIntoA')}
                >
                  {t('invoiceDetail.ui.stampSat')}
                </button>
              )}
              {canStamp && isMxOrg && draftCfdi && !liveCfdi && (
                <button
                  onClick={() => retryStampMutation.mutate(draftCfdi.id)}
                  disabled={retryStampMutation.isPending}
                  style={actionBtn('#b45309')}
                  title={Number(draftCfdi.stamp_ambiguous)
                    ? 'The last attempt got no definite answer from the PAC and may already be stamped — retry before rebuilding or discarding'
                    : `A CFDI was created but PAC stamping failed${draftCfdi.stamp_error ? `: ${draftCfdi.stamp_error}` : ''} — retry submitting it`}
                >
                  {retryStampMutation.isPending ? 'Stamping…' : '🔁 Retry stamp (SAT)'}
                </button>
              )}
              {canStamp && canChangeCfdi && isMxOrg && draftCfdi && !liveCfdi && !Number(draftCfdi.stamp_ambiguous) && (
                <>
                  <button
                    onClick={() => rebuildDraftMutation.mutate(draftCfdi.id)}
                    disabled={rebuildDraftMutation.isPending}
                    style={actionBtn('#047857')}
                    title={t('invoiceDetail.ui.buildTheCfdiAgainFrom')}
                  >
                    {rebuildDraftMutation.isPending ? 'Rebuilding…' : '🛠 Rebuild CFDI'}
                  </button>
                  <button
                    onClick={() => {
                      if (window.confirm('Discard this unstamped draft CFDI? The invoice can then be edited, voided or stamped again.')) {
                        discardDraftMutation.mutate(draftCfdi.id);
                      }
                    }}
                    disabled={discardDraftMutation.isPending}
                    style={actionBtn('#991b1b')}
                    title={t('invoiceDetail.ui.deleteTheUnstampedDraftCfdi')}
                  >
                    {t('invoiceDetail.ui.discardDraft')}
                  </button>
                </>
              )}
              {liveCfdi ? (canChangeCfdi && (
                // Stamped invoice: the CFDI is registered at SAT, so an internal
                // void would leave it fiscally valid. The only way out is a SAT
                // cancellation with a motivo (backend enforces this with 422
                // INVOICE_STAMPED as well).
                <button
                  onClick={() => setShowCancelCfdi(true)}
                  disabled={liveCfdi.sat_status === 'cancel_pending'}
                  style={actionBtn('#b91c1c')}
                  title={liveCfdi.sat_status === 'cancel_pending'
                    ? 'A SAT cancellation is already pending for this invoice\'s CFDI'
                    : 'This invoice has a stamped CFDI registered at SAT — it must be cancelled through SAT with a motivo, not voided'}
                >
                  {liveCfdi.sat_status === 'cancel_pending' ? '⏳ SAT cancel pending' : '✕ Cancel CFDI (SAT)'}
                </button>
              )) : canUpdate && (
                <button
                  onClick={handleVoid}
                  disabled={['void', 'cancelled'].includes(invoice.status) || voidMutation.isPending}
                  style={actionBtn('#b91c1c')}
                  title={(paymentsQ.data ?? []).length > 0 ? 'Unapply the applied payment(s) first — each becomes client credit — then void' : undefined}
                >
                  {voidMutation.isPending ? 'Voiding…' : '🚫 Void'}
                </button>
              )}
            </div>
          </div>

          {/* Toast */}
          {toastMsg && (
            <div style={{
              background: 'var(--sidebar-bg)', color: '#fff', padding: '10px 16px',
              borderRadius: 6, marginBottom: '1rem', fontSize: '0.85rem',
            }}>
              {toastMsg}
            </div>
          )}

          {/* Invoice metadata card */}
          <div style={card}>
            <div style={metaGrid}>
              <MetaRow label={t('invoiceDetail.ui.status')} value={<StatusBadge status={invoice.status} colors={STATUS_COLORS} size="md" />} />
              {displayCfdi && (
                <MetaRow
                  label={t('invoiceDetail.ui.cfdiSat')}
                  value={
                    <span title={displayCfdi.uuid ?? undefined}>
                      <CfdiSatBadge satStatus={displayCfdi.sat_status} />
                      <SandboxCfdiBadge doc={displayCfdi} />
                      {displayCfdi.uuid && (
                        <span style={{ marginLeft: 8, fontSize: '0.75rem', color: 'var(--text-muted)', fontFamily: 'monospace' }}>
                          {displayCfdi.uuid.slice(0, 13)}…
                        </span>
                      )}
                    </span>
                  }
                />
              )}
              <MetaRow label={t('invoiceDetail.ui.total')} value={<strong style={{ fontSize: '1.05rem' }}>{formatMoney(invoice.total, invoice.currency)}</strong>} />
              <MetaRow label={t('invoiceDetail.ui.subtotal')} value={formatMoney(invoice.subtotal, invoice.currency)} />
              <MetaRow label={t('invoiceDetail.ui.tax')} value={formatMoney(invoice.tax_amount, invoice.currency)} />
              <MetaRow label={t('invoiceDetail.ui.currency')} value={invoice.currency} />
              <MetaRow label={t('invoiceDetail.ui.dueDate')} value={fmt(invoice.due_date)} />
              <MetaRow label={t('invoiceDetail.ui.paidAt')} value={fmt(invoice.paid_at)} />
              {invoice.period_start && <MetaRow label={t('invoiceDetail.ui.period')} value={`${fmt(invoice.period_start)} – ${fmt(invoice.period_end)}`} />}
              <MetaRow label={t('invoiceDetail.ui.created')} value={fmt(invoice.created_at)} />
              {invoice.contract_id && <MetaRow label={t('invoiceDetail.ui.contract')} value={`#${invoice.contract_id}`} />}
            </div>
            {invoice.notes && (
              <p style={{ margin: '0.75rem 0 0', fontSize: '0.85rem', color: 'var(--text-muted)', borderTop: '1px solid var(--border)', paddingTop: '0.75rem' }}>
                <strong>{t('invoiceDetail.ui.notes')}</strong> {invoice.notes}
              </p>
            )}
          </div>

          {/* Line Items */}
          <h3 style={{ marginTop: '1.5rem', marginBottom: '0.5rem', fontSize: '1rem' }}>{t('invoiceDetail.ui.lineItems')}</h3>
          <div style={card}>
            {itemsQ.isLoading && <p style={{ color: 'var(--text-muted)', margin: 0 }}>{t('invoiceDetail.ui.loadingItems')}</p>}
            {!itemsQ.isLoading && (itemsQ.data ?? []).length === 0 && (
              <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '0.85rem' }}>{t('invoiceDetail.ui.noLineItems')}</p>
            )}
            {(itemsQ.data ?? []).length > 0 && (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid #f3f4f6' }}>
                    {['Description', 'Qty', 'Unit Price', 'Tax %', 'Amount'].map(h => (
                      <th key={h} style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(itemsQ.data ?? []).map(item => (
                    <tr key={item.id} style={{ borderBottom: '1px solid #f9fafb' }}>
                      <td style={{ padding: '8px 10px' }}>
                        {item.description}
                        <DiscountGivenBy line={item as DiscountLine} />
                        {(item as DiscountLine).discount_reason && canUpdate && !['void', 'cancelled'].includes(invoice.status) && (
                          <button type="button" style={{ ...crudStyles.btnSecondary, marginTop: 4, padding: '2px 8px', fontSize: '0.75rem' }}
                            disabled={removeDiscount.isPending} onClick={() => removeDiscount.mutate(item.id)}>
                            {t('documentDiscount.remove')}
                          </button>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px' }}>{item.quantity}</td>
                      <td style={{ padding: '8px 10px', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(item.unit_price, invoice.currency)}</td>
                      <td style={{ padding: '8px 10px', color: 'var(--text-muted)' }}>{taxPercent(item.tax_rate)}</td>
                      <td style={{ padding: '8px 10px', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(item.amount, invoice.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {/* Add-item form: invoice_items has no PUT/DELETE route (mirrors
                quote_items), so items can be added but not edited/removed
                once saved. Hidden once the invoice is terminal — a voided or
                SAT-cancelled invoice cannot gain line items. */}
            {canUpdate && !['void', 'cancelled'].includes(invoice.status) && (
              <AddInvoiceItemForm
                onAdd={(form) => addItemMutation.mutate(form)}
                pending={addItemMutation.isPending}
                error={addItemError}
              />
            )}
            {canUpdate && !['void', 'cancelled'].includes(invoice.status) && (itemsQ.data ?? []).length > 0 && (
              <DocumentDiscountForm kind="invoices" id={invoice.id} onDone={() => showToast(t('documentDiscount.done'))} />
            )}
          </div>

          {/* Applied Payments */}
          <h3 style={{ marginTop: '1.5rem', marginBottom: '0.5rem', fontSize: '1rem' }}>{t('invoiceDetail.ui.appliedPayments')}</h3>
          <div style={card}>
            {paymentsQ.isLoading && <p style={{ color: 'var(--text-muted)', margin: 0 }}>{t('invoiceDetail.ui.loadingPayments')}</p>}
            {!paymentsQ.isLoading && (paymentsQ.data ?? []).length === 0 && (
              <p style={{ color: 'var(--text-muted)', margin: 0, fontSize: '0.85rem' }}>{t('invoiceDetail.ui.noPaymentsAppliedYet')}</p>
            )}
            {(paymentsQ.data ?? []).length > 0 && (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid #f3f4f6' }}>
                    {['Payment #', 'Method', 'Amount Applied', 'Payment Date'].map(h => (
                      <th key={h} style={{ padding: '6px 10px', textAlign: 'left', fontWeight: 600, color: 'var(--text-secondary)' }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(paymentsQ.data ?? []).map(p => (
                    <tr key={p.id} style={{ borderBottom: '1px solid #f9fafb' }}>
                      <td style={{ padding: '8px 10px', color: 'var(--accent)', fontWeight: 600 }}>#{p.payment_id}</td>
                      <td style={{ padding: '8px 10px', textTransform: 'capitalize' }}>{(p.payment_method || '').replace('_', ' ')}</td>
                      <td style={{ padding: '8px 10px', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(p.amount, invoice.currency)}</td>
                      <td style={{ padding: '8px 10px', color: 'var(--text-muted)' }}>{fmt(p.payment_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Edit Invoice Modal */}
          {showEdit && (
            <EditInvoiceModal
              invoice={invoice}
              onClose={() => setShowEdit(false)}
              onSaved={() => {
                qc.invalidateQueries({ queryKey: ['invoice', id] });
                qc.invalidateQueries({ queryKey: ['invoices'] });
                showToast('Invoice updated');
              }}
            />
          )}

          {/* Stamp (SAT) Modal */}
          {showStamp && (
            <StampCfdiModal
              invoice={invoice}
              onClose={() => setShowStamp(false)}
              onStamped={(r) => {
                qc.invalidateQueries({ queryKey: ['invoice', id] });
                qc.invalidateQueries({ queryKey: ['invoice-cfdi', id] });
                qc.invalidateQueries({ queryKey: ['invoices'] });
                showToast(r.stamped
                  ? `CFDI stamped — UUID ${r.uuid}`
                  : 'CFDI created but stamping failed — retry from the CFDI page');
              }}
            />
          )}

          {/* Cancel CFDI at SAT Modal */}
          {showCancelCfdi && liveCfdi && (
            <CancelCfdiModal
              cfdi={liveCfdi}
              invoiceNumber={invoice.invoice_number || `#${invoice.id}`}
              appliedTotal={(paymentsQ.data ?? []).reduce((sum, p) => sum + Number(p.amount || 0), 0)}
              currency={invoice.currency}
              onClose={() => setShowCancelCfdi(false)}
              onCancelled={(satStatus) => {
                qc.invalidateQueries({ queryKey: ['invoice', id] });
                qc.invalidateQueries({ queryKey: ['invoices'] });
                qc.invalidateQueries({ queryKey: ['invoice-cfdi', id] });
                // A paid invoice's allocations are released on acceptance —
                // the Applied Payments card must not show them as still applied.
                qc.invalidateQueries({ queryKey: ['invoice-payments', id] });
                showToast(satStatus === 'cancelado'
                  ? 'CFDI cancelled at SAT — invoice marked cancelled'
                  : 'CFDI cancellation submitted to SAT — awaiting acceptance');
              }}
            />
          )}

          {/* Record Payment Modal — this invoice starts checked in the
              checklist; the client's other open invoices are still listed,
              unchecked (see RecordPaymentModal's header comment). */}
          {showPayment && (
            <RecordPaymentModal
              lockedClientId={invoice.client_id}
              lockedClientName={clientQ.data?.name}
              lockedInvoiceId={invoice.id}
              onClose={() => setShowPayment(false)}
              onRecorded={() => {
                qc.invalidateQueries({ queryKey: ['invoice', id] });
                qc.invalidateQueries({ queryKey: ['invoice-payments', id] });
                qc.invalidateQueries({ queryKey: ['invoices'] });
                showToast('Payment recorded successfully');
              }}
            />
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function MetaRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={{ display: 'contents' }}>
      <dt style={{ color: 'var(--text-muted)', fontWeight: 600, fontSize: '0.8rem', padding: '5px 0' }}>{label}</dt>
      <dd style={{ margin: 0, padding: '5px 0', fontSize: '0.875rem', color: 'var(--text-primary)' }}>{value}</dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared styles
// ---------------------------------------------------------------------------

const card: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 8, padding: '1rem',
  boxShadow: '0 0 0 1px var(--border)', marginBottom: '0.25rem',
};
const metaGrid: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'auto 1fr',
  columnGap: '1.5rem', rowGap: 0,
};
const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
};
const modalBox: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 10, padding: '1.5rem',
  width: 440, maxWidth: '92vw', boxShadow: '0 8px 32px rgba(0,0,0,.18)',
};
const errorBox: React.CSSProperties = {
  background: 'var(--danger-soft)', color: 'var(--danger)', padding: '8px 12px',
  borderRadius: 6, marginBottom: '0.75rem', fontSize: '0.85rem',
};
const labelStyle: React.CSSProperties = {
  display: 'block', fontWeight: 600, fontSize: '0.8rem',
  color: 'var(--text-secondary)', marginBottom: 4, marginTop: 12,
};
const inputStyle: React.CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '7px 10px',
  border: '1px solid var(--input-border)', borderRadius: 6, fontSize: '0.875rem',
};
const submitBtn: React.CSSProperties = {
  background: 'var(--accent)', color: '#fff', border: 'none',
  padding: '7px 18px', borderRadius: 6, cursor: 'pointer',
  fontWeight: 600, fontSize: '0.875rem',
};
const cancelBtn: React.CSSProperties = {
  background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border-strong)',
  padding: '7px 18px', borderRadius: 6, cursor: 'pointer',
  fontWeight: 600, fontSize: '0.875rem',
};

function actionBtn(bg: string): React.CSSProperties {
  return {
    background: bg, color: '#fff', border: 'none',
    padding: '7px 14px', borderRadius: 6, cursor: 'pointer',
    fontWeight: 600, fontSize: '0.8rem',
  };
}
