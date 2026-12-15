// =============================================================================
// VigaBSS 5.0 — Inventory Management
// =============================================================================
// Page at /inventory. Shows all inventory items for the org with:
//   • Filtering by category and status
//   • Paginated table with SKU, name, category, stock summary, unit price
//   • Per-row actions: Edit, View Stock, Record Transaction
//   • New Item modal and Edit Item modal
//   • Stock levels modal (stock across all warehouses for an item)
//   • Record Transaction modal (receive, assign, transfer, return, adjustment)
// =============================================================================

import { ListSearch } from '@/components/ListSearch';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { authedFetch, tokenStore } from '@/api/client';
import { useOrgCurrency } from '@/auth/useOrgCurrency';
import { Pagination } from '@/components/Pagination';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface InventoryItem {
  id: number;
  sku: string | null;
  name: string;
  category: string | null;
  // Inventory Phase 3 (migration 391) — per-serial tracking toggle. MySQL
  // TINYINT(1) round-trips as 0/1, not a real boolean (see CLAUDE.md).
  serial_required: number | boolean;
  manufacturer: string | null;
  model: string | null;
  description: string | null;
  unit: string | null;
  unit_cost: string | null;
  sale_price: string | null;
  reorder_level: number | null;
  /** How many serial-numbered assets are recorded as this item. */
  asset_count?: number | string | null;
  // SUM over the item's warehouses; the driver returns it as a string.
  quantity_on_hand?: number | string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

/** At or under its reorder level, counting every warehouse. */
function isLowStock(item: InventoryItem): boolean {
  return item.reorder_level != null && item.quantity_on_hand != null && Number(item.quantity_on_hand) <= item.reorder_level;
}

interface InventoryListResponse {
  data: InventoryItem[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface StockRow {
  id: number;
  warehouse_id: number;
  warehouse_name: string;
  quantity: number;
  aisle: string | null;
  col: string | null;
  shelf: string | null;
}

interface StockResponse {
  data: StockRow[];
}

interface Warehouse {
  id: number;
  name: string;
  status: string;
}

interface WarehouseListResponse {
  data: Warehouse[];
  meta: { total: number };
}

// ---------------------------------------------------------------------------
// Constants & helpers
// ---------------------------------------------------------------------------

const API_BASE = '/api/v1';

const CATEGORIES = [
  'antenna', 'cable', 'router', 'switch', 'onu', 'olt', 'cpe',
  'connector', 'power_supply', 'enclosure', 'tool', 'other',
];

const TRANSACTION_TYPES = [
  { value: 'receive', label: 'Receive (inbound)' },
  { value: 'transfer_in', label: 'Transfer In' },
  { value: 'return', label: 'Return' },
  { value: 'assign_to_job', label: 'Assign to Job (outbound)' },
  { value: 'sell_to_client', label: 'Sell to Client (outbound)' },
  { value: 'transfer_out', label: 'Transfer Out' },
  { value: 'adjustment', label: 'Adjustment' },
];

function authHeaders(): Record<string, string> {
  const token = tokenStore.getAccess();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function fetchItems(
  page: number,
  pageSize: number,
  categoryFilter: string,
  statusFilter: string,
  search: string,
  onlyId: number | null,
): Promise<InventoryListResponse> {
  const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
  if (categoryFilter) params.set('category', categoryFilter);
  if (statusFilter) params.set('status', statusFilter);
  if (search) params.set('search', search);
  if (onlyId !== null) params.set('id', String(onlyId));
  const res = await authedFetch(`${API_BASE}/inventory/items?${params}`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to load inventory items');
  return res.json() as Promise<InventoryListResponse>;
}

async function fetchItemStock(itemId: number): Promise<StockResponse> {
  const res = await authedFetch(`${API_BASE}/inventory/items/${itemId}/stock`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to load stock');
  return res.json() as Promise<StockResponse>;
}

async function fetchWarehouses(): Promise<WarehouseListResponse> {
  const res = await authedFetch(`${API_BASE}/warehouses?limit=200`, { headers: authHeaders() });
  if (!res.ok) throw new Error('Failed to load warehouses');
  return res.json() as Promise<WarehouseListResponse>;
}

async function createItem(body: Record<string, unknown>): Promise<void> {
  const res = await authedFetch(`${API_BASE}/inventory/items`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? 'Failed to create item');
  }
}

async function updateItem(id: number, body: Record<string, unknown>): Promise<void> {
  const res = await authedFetch(`${API_BASE}/inventory/items/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? 'Failed to update item');
  }
}

async function recordTransaction(body: Record<string, unknown>): Promise<void> {
  const res = await authedFetch(`${API_BASE}/inventory/transactions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? 'Failed to record transaction');
  }
}

async function deleteItem(id: number): Promise<void> {
  const res = await authedFetch(`${API_BASE}/inventory/items/${id}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(data.error?.message ?? 'Failed to delete item');
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFmtCurrency(currency: string) {
  return function fmtCurrency(amount: string | null | undefined): string {
    if (!amount) return '—';
    return new Intl.NumberFormat('es-MX', { style: 'currency', currency }).format(parseFloat(amount));
  };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
}

// ---------------------------------------------------------------------------
// Status Badge
// ---------------------------------------------------------------------------

const STATUS_COLORS: StatusColors = {
  active:        { bg: 'var(--success-soft)', color: 'var(--success)' },
  discontinued:  { bg: 'var(--danger-soft)', color: 'var(--danger)' },
};

// ---------------------------------------------------------------------------
// Item Form Modal (New / Edit)
// ---------------------------------------------------------------------------

interface ItemFormValues {
  name: string;
  sku: string;
  category: string;
  serialRequired: boolean;
  manufacturer: string;
  model: string;
  description: string;
  unit: string;
  unit_cost: string;
  sale_price: string;
  reorder_level: string;
  status: string;
}

const EMPTY_ITEM_FORM: ItemFormValues = {
  name: '', sku: '', category: '', serialRequired: false, manufacturer: '', model: '',
  description: '', unit: 'unit', unit_cost: '', sale_price: '',
  reorder_level: '', status: 'active',
};

interface ItemFormModalProps {
  item?: InventoryItem | null;
  onClose: () => void;
  onSaved: () => void;
}

function ItemFormModal({ item, onClose, onSaved }: ItemFormModalProps) {
  const { t } = useTranslation();
  const orgCurrency = useOrgCurrency();
  const isEdit = !!item;
  const [form, setForm] = useState<ItemFormValues>(
    item
      ? {
          name: item.name,
          sku: item.sku ?? '',
          category: item.category ?? '',
          serialRequired: !!item.serial_required,
          manufacturer: item.manufacturer ?? '',
          model: item.model ?? '',
          description: item.description ?? '',
          unit: item.unit ?? 'unit',
          unit_cost: item.unit_cost ?? '',
          sale_price: item.sale_price ?? '',
          reorder_level: item.reorder_level != null ? String(item.reorder_level) : '',
          status: item.status,
        }
      : { ...EMPTY_ITEM_FORM },
  );
  const [error, setError] = useState('');
  const qc = useQueryClient();

  function set(field: keyof ItemFormValues, value: string) {
    setForm(f => ({ ...f, [field]: value }));
  }

  const mutation = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        name: form.name,
        status: form.status,
        serial_required: form.serialRequired,
      };
      if (form.sku) body.sku = form.sku;
      if (form.category) body.category = form.category;
      if (form.manufacturer) body.manufacturer = form.manufacturer;
      if (form.model) body.model = form.model;
      if (form.description) body.description = form.description;
      if (form.unit) body.unit = form.unit;
      if (form.unit_cost) body.unit_cost = parseFloat(form.unit_cost);
      if (form.sale_price) body.sale_price = parseFloat(form.sale_price);
      if (form.reorder_level) body.reorder_level = parseInt(form.reorder_level, 10);
      return isEdit && item ? updateItem(item.id, body) : createItem(body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inventoryItems'] });
      onSaved();
      onClose();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : 'An error occurred'),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    mutation.mutate();
  }

  return (
    <div style={overlay}>
      <div style={{ ...modalBox, maxWidth: 560 }}>
        <h3 style={{ margin: '0 0 1rem' }}>{isEdit ? 'Edit Item' : 'New Inventory Item'}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <div style={formGrid}>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.name')}</label>
              <input style={inputStyle} required value={form.name}
                onChange={e => set('name', e.target.value)} placeholder={t('ui.inventoryList.eGMikrotikRb750gr3')} />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.sku')}</label>
              <input style={inputStyle} value={form.sku}
                onChange={e => set('sku', e.target.value)} placeholder={t('ui.inventoryList.eGRb750gr3')} />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.category')}</label>
              <select style={inputStyle} value={form.category} onChange={e => set('category', e.target.value)}>
                <option value="">{t('ui.inventoryList.select')}</option>
                {CATEGORIES.map(c => (
                  <option key={c} value={c}>{capitalize(c)}</option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.unit')}</label>
              <input style={inputStyle} value={form.unit}
                onChange={e => set('unit', e.target.value)} placeholder={t('ui.inventoryList.unitMRoll')} />
            </div>
            <div>
              <label style={labelStyle}>{t('inventoryManagement.serialRequired.label')}</label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                <input
                  type="checkbox"
                  checked={form.serialRequired}
                  onChange={e => setForm(f => ({ ...f, serialRequired: e.target.checked }))}
                />
                {t('inventoryManagement.serialRequired.hint')}
              </label>
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.manufacturer')}</label>
              <input style={inputStyle} value={form.manufacturer}
                onChange={e => set('manufacturer', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.model')}</label>
              <input style={inputStyle} value={form.model}
                onChange={e => set('model', e.target.value)} />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.unitCost')}{orgCurrency})</label>
              <input style={inputStyle} type="number" min="0" step="0.01" value={form.unit_cost}
                onChange={e => set('unit_cost', e.target.value)} placeholder="0.00" />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.salePrice')}{orgCurrency})</label>
              <input style={inputStyle} type="number" min="0" step="0.01" value={form.sale_price}
                onChange={e => set('sale_price', e.target.value)} placeholder="0.00" />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.reorderLevel')}</label>
              <input style={inputStyle} type="number" min="0" value={form.reorder_level}
                onChange={e => set('reorder_level', e.target.value)} placeholder="5" />
            </div>
            <div>
              <label style={labelStyle}>{t('ui.inventoryList.status')}</label>
              <select style={inputStyle} value={form.status} onChange={e => set('status', e.target.value)}>
                <option value="active">{t('ui.inventoryList.active')}</option>
                <option value="discontinued">{t('ui.inventoryList.discontinued')}</option>
              </select>
            </div>
          </div>
          <div style={{ gridColumn: '1 / -1', marginTop: 4 }}>
            <label style={labelStyle}>{t('ui.inventoryList.description')}</label>
            <textarea style={{ ...inputStyle, minHeight: 64, resize: 'vertical' }} value={form.description}
              onChange={e => set('description', e.target.value)} placeholder={t('ui.inventoryList.optionalDescription')} />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: '1rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn} disabled={mutation.isPending}>{t('ui.inventoryList.dismiss')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Item'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Stock Levels Modal
// ---------------------------------------------------------------------------

interface StockModalProps {
  item: InventoryItem;
  onClose: () => void;
  onRecord: (stockId: number, warehouseId: number) => void;
}

function StockModal({ item, onClose, onRecord }: StockModalProps) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useQuery({
    queryKey: ['itemStock', item.id],
    queryFn: () => fetchItemStock(item.id),
  });

  const totalQty = data?.data.reduce((acc, r) => acc + r.quantity, 0) ?? 0;

  return (
    <div style={overlay}>
      <div style={{ ...modalBox, maxWidth: 580 }}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{t('ui.inventoryList.stockLevels')}{item.name}</h3>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
          {t('ui.inventoryList.sku2')}{item.sku ?? '—'} {t('ui.inventoryList.totalInStock')}<strong>{totalQty}</strong>
        </p>

        {isLoading && <p style={{ color: 'var(--text-muted)' }}>{t('ui.inventoryList.loading')}</p>}
        {isError && <p style={{ color: 'var(--danger)' }}>{t('ui.inventoryList.failedToLoadStockData')}</p>}

        {data && data.data.length === 0 && (
          <p style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>{t('ui.inventoryList.noStockRecordsFound')}</p>
        )}

        {data && data.data.length > 0 && (
          <table style={tbl}>
            <thead>
              <tr>
                {['Warehouse', 'Location', 'Qty', ''].map(h => (
                  <th key={h} style={th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.data.map(row => (
                <tr key={row.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                  <td style={td}>{row.warehouse_name}</td>
                  <td style={td}>
                    {[row.aisle, row.col, row.shelf].filter(Boolean).join(' / ') || '—'}
                  </td>
                  <td style={{ ...td, fontWeight: 600 }}>
                    <span style={{
                      color: row.quantity < 0
                        ? '#dc2626'
                        : row.quantity <= (item.reorder_level ?? 0) && row.quantity > 0
                          ? '#d97706' : row.quantity === 0 ? '#dc2626' : '#065f46',
                    }}>
                      {row.quantity}
                    </span>
                  </td>
                  <td style={td}>
                    <button
                      style={actionBtn}
                      onClick={() => onRecord(row.id, row.warehouse_id)}
                    >
                      {t('ui.inventoryList.txn')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
          <button onClick={onClose} style={cancelBtn}>{t('ui.inventoryList.close')}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record Transaction Modal
// ---------------------------------------------------------------------------

interface TransactionModalProps {
  item: InventoryItem;
  preselectedStockId?: number | null;
  onClose: () => void;
  onRecorded: () => void;
}

function TransactionModal({ item, preselectedStockId, onClose, onRecorded }: TransactionModalProps) {
  const { t } = useTranslation();
  const orgCurrency = useOrgCurrency();
  const { data: warehouseData } = useQuery({
    queryKey: ['warehouseList'],
    queryFn: fetchWarehouses,
  });

  const [warehouseId, setWarehouseId] = useState('');
  const [txType, setTxType] = useState('receive');
  const [quantity, setQuantity] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [stockId, setStockId] = useState(preselectedStockId ? String(preselectedStockId) : '');
  const [error, setError] = useState('');
  const qc = useQueryClient();

  // Transaction types that can legally create a NEW inventory_stock row (the
  // backend upserts item_id+warehouse_id for these — see POST
  // /inventory/transactions). Anything else (assign_to_job, sell_to_client,
  // transfer_out) can only move stock that already exists somewhere.
  const CAN_CREATE_STOCK = ['receive', 'adjustment'];

  const mutation = useMutation({
    mutationFn: () => {
      const body: Record<string, unknown> = {
        transaction_type: txType,
        quantity: parseFloat(quantity),
      };
      if (stockId) {
        // Existing stock location — move/adjust it directly.
        body.stock_id = parseInt(stockId, 10);
      } else {
        // No stock row exists yet for this item at the chosen warehouse. Send
        // item_id + warehouse_id instead — the backend creates the stock row
        // (starting at 0) before applying the transaction, so a brand-new item
        // can receive its first-ever stock through this same modal.
        body.item_id = item.id;
        body.warehouse_id = parseInt(warehouseId, 10);
      }
      if (unitPrice) body.unit_price = parseFloat(unitPrice);
      if (reference) body.reference = reference;
      if (notes) body.notes = notes;
      return recordTransaction(body);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['itemStock', item.id] });
      onRecorded();
      onClose();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : 'An error occurred'),
  });

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!preselectedStockId && !stockId && !warehouseId) {
      setError('Please select a warehouse.');
      return;
    }
    if (!stockId && !CAN_CREATE_STOCK.includes(txType)) {
      setError('This item has no stock at that warehouse yet. Use "Receive" or "Adjustment" to add first-time stock before recording other movements.');
      return;
    }
    setError('');
    mutation.mutate();
  }

  // Load stock rows to pick a stock_id when warehouse is chosen
  const { data: stockData } = useQuery({
    queryKey: ['itemStock', item.id],
    queryFn: () => fetchItemStock(item.id),
    enabled: !preselectedStockId,
  });

  function handleWarehouseChange(wId: string) {
    setWarehouseId(wId);
    const stockRow = stockData?.data.find(s => String(s.warehouse_id) === wId);
    setStockId(stockRow ? String(stockRow.id) : '');
  }

  return (
    <div style={overlay}>
      <div style={{ ...modalBox, maxWidth: 480 }}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{t('ui.inventoryList.recordTransaction')}</h3>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
          {t('ui.inventoryList.item')}<strong>{item.name}</strong>
        </p>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          {!preselectedStockId && (
            <>
              <label style={labelStyle}>{t('ui.inventoryList.warehouse')}</label>
              <select
                style={inputStyle}
                value={warehouseId}
                onChange={e => handleWarehouseChange(e.target.value)}
              >
                <option value="">{t('ui.inventoryList.selectWarehouse')}</option>
                {warehouseData?.data.filter(w => w.status === 'active').map(w => (
                  <option key={w.id} value={String(w.id)}>{w.name}</option>
                ))}
              </select>
              {warehouseId && !stockId && (
                <p style={{ margin: '-0.5rem 0 0.75rem', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  {t('ui.inventoryList.thisItemHasNoStock')}
                </p>
              )}
            </>
          )}

          <label style={labelStyle}>{t('ui.inventoryList.transactionType')}</label>
          <select style={inputStyle} value={txType} onChange={e => setTxType(e.target.value)} required>
            {TRANSACTION_TYPES.map(t => (
              <option key={t.value} value={t.value}>{t.label}</option>
            ))}
          </select>

          <label style={labelStyle}>{t('ui.inventoryList.quantity')}{txType === 'adjustment' ? ' (use negative to decrease stock)' : ''}</label>
          <input
            style={inputStyle}
            type="number"
            min={txType === 'adjustment' ? undefined : '1'}
            step="1"
            value={quantity}
            onChange={e => setQuantity(e.target.value)}
            required
            placeholder={txType === 'adjustment' ? 'e.g. -5 or 10' : 'e.g. 10'}
          />

          <label style={labelStyle}>{t('ui.inventoryList.unitPrice')}{orgCurrency})</label>
          <input
            style={inputStyle}
            type="number"
            min="0"
            step="0.01"
            value={unitPrice}
            onChange={e => setUnitPrice(e.target.value)}
            placeholder="0.00"
          />

          <label style={labelStyle}>{t('ui.inventoryList.reference')}</label>
          <input
            style={inputStyle}
            value={reference}
            onChange={e => setReference(e.target.value)}
            placeholder={t('ui.inventoryList.poNumberTicketIdEtc')}
          />

          <label style={labelStyle}>{t('ui.inventoryList.notes')}</label>
          <textarea
            style={{ ...inputStyle, minHeight: 52, resize: 'vertical' }}
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />

          <div style={{ display: 'flex', gap: 8, marginTop: '1rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn} disabled={mutation.isPending}>{t('ui.inventoryList.dismiss')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : 'Record Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export function InventoryList() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const orgCurrency = useOrgCurrency();
  const fmtCurrency = makeFmtCurrency(orgCurrency);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('active');
  const [search, setSearch] = useState('');
  // ?item=<id> (the link on an asset): only that item.
  const [urlParams, setUrlParams] = useSearchParams();
  const onlyId = /^[1-9]\d*$/.test(urlParams.get('item') ?? '') ? Number(urlParams.get('item')) : null;
  const { user } = useAuth();
  const canSeeAssets = can(user, 'assets.view');

  const [showNewModal, setShowNewModal] = useState(false);
  const [editItem, setEditItem] = useState<InventoryItem | null>(null);
  const [stockItem, setStockItem] = useState<InventoryItem | null>(null);
  const [txItem, setTxItem] = useState<InventoryItem | null>(null);
  const [txStockId, setTxStockId] = useState<number | null>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['inventoryItems', page, pageSize, categoryFilter, statusFilter, search, onlyId],
    queryFn: () => fetchItems(page, pageSize, onlyId === null ? categoryFilter : '', onlyId === null ? statusFilter : '', onlyId === null ? search : '', onlyId),
    placeholderData: (prev: InventoryListResponse | undefined) => prev,
  });

  function invalidate() {
    void qc.invalidateQueries({ queryKey: ['inventoryItems'] });
  }

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteItem(id),
    onSuccess: invalidate,
    onError: (err: unknown) => alert(err instanceof Error ? err.message : 'Failed to delete item'),
  });

  function handleDelete(item: InventoryItem) {
    if (window.confirm(`Delete item "${item.name}"? This cannot be undone.`)) {
      deleteMutation.mutate(item.id);
    }
  }

  function openTxFromStock(stockId: number, item: InventoryItem) {
    setStockItem(null);
    setTxStockId(stockId);
    setTxItem(item);
  }

  return (
    <div style={{ padding: '1.5rem', fontFamily: 'var(--font-sans)' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: 8 }}>
        <h1 style={{ margin: 0, fontSize: '1.4rem' }}>{t('ui.inventoryList.inventory')}</h1>
        <button style={primaryBtn} onClick={() => setShowNewModal(true)}>{t('ui.inventoryList.newItem')}</button>
      </div>

      {onlyId !== null && (
        <p style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 0.75rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          {t('inventoryAssets.onlyOne')}
          <button type="button" style={filterBtn} onClick={() => { setUrlParams({}, { replace: true }); setPage(1); }}>{t('inventoryAssets.showAll')}</button>
        </p>
      )}
      <div style={{ display: 'flex', marginBottom: '0.75rem' }}>
        <ListSearch placeholder={t('listSearch.inventory')} onSearch={term => { setSearch(term); setPage(1); }} />
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, marginBottom: '1rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{t('ui.inventoryList.category2')}</span>
        {(['', ...CATEGORIES]).map(c => (
          <button
            key={c}
            style={{ ...filterBtn, ...(categoryFilter === c ? filterBtnActive : {}) }}
            onClick={() => { setCategoryFilter(c); setPage(1); }}
          >
            {c === '' ? 'All' : capitalize(c)}
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: '1.25rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>{t('ui.inventoryList.status2')}</span>
        {[['', 'All'], ['active', 'Active'], ['discontinued', 'Discontinued']].map(([v, l]) => (
          <button
            key={v}
            style={{ ...filterBtn, ...(statusFilter === v ? filterBtnActive : {}) }}
            onClick={() => { setStatusFilter(v); setPage(1); }}
          >
            {l}
          </button>
        ))}
      </div>

      {/* Table */}
      {isLoading && <p style={{ color: 'var(--text-muted)' }}>{t('ui.inventoryList.loadingInventory')}</p>}
      {isError && <p style={{ color: 'var(--danger)' }}>{t('ui.inventoryList.failedToLoadInventoryPlease')}</p>}

      {data && (
        <>
          {data.data.some(isLowStock) && (
            <div role="status" style={{ background: 'var(--warning-soft)', border: '1px solid #fbbf24', borderRadius: 6, padding: '0.75rem 1rem', marginBottom: '1rem', fontSize: '0.875rem', color: 'var(--warning)' }}>
              <strong>{t('inventoryManagement.stock.lowStock')}:</strong>{' '}
              {data.data.filter(isLowStock).map(i => i.name).join(', ')}
            </div>
          )}
          <div style={{ overflowX: 'auto' }}>
            <table style={tbl}>
              <thead>
                <tr>
                  {['SKU', 'Name', 'Category', t('inventoryManagement.stock.currentStock'), 'Unit Cost', 'Sale Price', 'Reorder Lvl', 'Status', 'Actions'].map(h => (
                    <th key={h} style={th}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.data.length === 0 && (
                  <tr>
                    <td colSpan={9} style={{ ...td, color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center' }}>
                      {t('ui.inventoryList.noItemsFound')}
                    </td>
                  </tr>
                )}
                {data.data.map(item => (
                  <tr key={item.id} style={{ borderBottom: '1px solid #f0f0f0' }}>
                    <td style={{ ...td, color: 'var(--text-muted)', fontSize: '0.8rem' }}>{item.sku ?? '—'}</td>
                    <td style={{ ...td, fontWeight: 600, maxWidth: 220 }}>
                      {item.name}
                      {!!item.serial_required && (
                        <span style={{
                          marginLeft: 6, fontWeight: 600, fontSize: '0.65rem', color: 'var(--info)',
                          background: 'var(--info-soft)', padding: '1px 6px', borderRadius: 8, verticalAlign: 'middle',
                        }} title={t('inventoryManagement.serialRequired.hint')}>
                          {t('inventoryManagement.serialRequired.badge')}
                        </span>
                      )}
                      {item.manufacturer && (
                        <div style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                          {item.manufacturer}{item.model ? ` · ${item.model}` : ''}
                        </div>
                      )}
                      {/* Serial-numbered assets recorded as this item. */}
                      {Number(item.asset_count) > 0 && (
                        <div style={{ fontWeight: 400, fontSize: '0.75rem' }}>
                          {canSeeAssets
                            ? <Link to={`/inventory-management?item=${item.id}`} style={{ color: 'var(--accent)', textDecoration: 'none' }}>{t('inventoryAssets.count', { count: Number(item.asset_count) })}</Link>
                            : <span style={{ color: 'var(--text-muted)' }}>{t('inventoryAssets.count', { count: Number(item.asset_count) })}</span>}
                        </div>
                      )}
                    </td>
                    <td style={td}>{item.category ? capitalize(item.category) : '—'}</td>
                    <td style={{ ...td, fontWeight: 700, color: isLowStock(item) ? 'var(--danger)' : undefined }}>{item.quantity_on_hand ?? '—'}</td>
                    <td style={td}>{fmtCurrency(item.unit_cost)}</td>
                    <td style={td}>{fmtCurrency(item.sale_price)}</td>
                    <td style={td}>{item.reorder_level ?? '—'}</td>
                    <td style={td}><StatusBadge status={item.status} colors={STATUS_COLORS} /></td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <button style={actionBtn} onClick={() => setEditItem(item)}>{t('ui.inventoryList.edit')}</button>
                      {' '}
                      <button style={actionBtn} onClick={() => setStockItem(item)}>{t('ui.inventoryList.stock')}</button>
                      {' '}
                      <button style={actionBtn} onClick={() => { setTxItem(item); setTxStockId(null); }}>{t('ui.inventoryList.txn')}</button>
                      {' '}
                      <button
                        style={deleteBtn}
                        onClick={() => handleDelete(item)}
                        disabled={deleteMutation.isPending}
                      >
                        {t('ui.inventoryList.delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <Pagination
            page={page}
            totalPages={data.meta.totalPages ?? 1}
            total={data.meta.total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          />
        </>
      )}

      {/* Modals */}
      {showNewModal && (
        <ItemFormModal
          onClose={() => setShowNewModal(false)}
          onSaved={invalidate}
        />
      )}

      {editItem && (
        <ItemFormModal
          item={editItem}
          onClose={() => setEditItem(null)}
          onSaved={invalidate}
        />
      )}

      {stockItem && (
        <StockModal
          item={stockItem}
          onClose={() => setStockItem(null)}
          onRecord={(stockId) => openTxFromStock(stockId, stockItem)}
        />
      )}

      {txItem && (
        <TransactionModal
          item={txItem}
          preselectedStockId={txStockId}
          onClose={() => { setTxItem(null); setTxStockId(null); }}
          onRecorded={() => { invalidate(); void qc.invalidateQueries({ queryKey: ['itemStock', txItem.id] }); }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const overlay: CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100,
};

const modalBox: CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 8, padding: '1.5rem',
  width: '92vw', maxWidth: 480, maxHeight: '90vh', overflowY: 'auto',
  boxShadow: '0 20px 60px rgba(0,0,0,0.3)',
};

const inputStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box', padding: '0.45rem 0.6rem',
  border: '1px solid var(--border-strong)', borderRadius: 4, fontSize: '0.85rem',
  fontFamily: 'var(--font-sans)', marginBottom: '0.75rem',
};

const labelStyle: CSSProperties = {
  display: 'block', marginBottom: 3, fontSize: '0.8rem',
  color: 'var(--text-secondary)', fontWeight: 600,
};

const formGrid: CSSProperties = {
  display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 1rem',
};

const errorBox: CSSProperties = {
  background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', color: 'var(--danger)',
  padding: '0.5rem 0.75rem', borderRadius: 4, marginBottom: '0.75rem', fontSize: '0.85rem',
};

const submitBtn: CSSProperties = {
  background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 4,
  padding: '0.45rem 1.1rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem',
};

const cancelBtn: CSSProperties = {
  background: 'var(--bg-subtle)', color: 'var(--text-secondary)', border: '1px solid var(--border-strong)',
  borderRadius: 4, padding: '0.45rem 1rem', cursor: 'pointer', fontSize: '0.85rem',
};

const primaryBtn: CSSProperties = {
  background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 4,
  padding: '0.5rem 1.1rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.875rem',
};

const filterBtn: CSSProperties = {
  background: 'var(--bg-subtle)', color: 'var(--text-secondary)', border: '1px solid var(--border)',
  borderRadius: 4, padding: '3px 10px', cursor: 'pointer', fontSize: '0.78rem',
};

const filterBtnActive: CSSProperties = {
  background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)',
};

const actionBtn: CSSProperties = {
  background: 'var(--bg-subtle)', color: 'var(--text-secondary)', border: '1px solid var(--border)',
  borderRadius: 4, padding: '2px 8px', cursor: 'pointer', fontSize: '0.78rem',
};

const deleteBtn: CSSProperties = {
  background: 'var(--danger-soft)', color: 'var(--danger)', border: '1px solid var(--danger-border)',
  borderRadius: 4, padding: '2px 8px', cursor: 'pointer', fontSize: '0.78rem',
};


const tbl: CSSProperties = {
  width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem',
  background: 'var(--bg-card)', borderRadius: 6, overflow: 'hidden',
  boxShadow: '0 0 0 1px var(--border)',
};

const th: CSSProperties = {
  textAlign: 'left', padding: '0.6rem 0.75rem',
  background: 'var(--bg-body)', color: 'var(--text-secondary)', fontWeight: 600,
  borderBottom: '2px solid #e5e7eb', whiteSpace: 'nowrap', fontSize: '0.8rem',
};

const td: CSSProperties = {
  padding: '0.55rem 0.75rem', color: 'var(--text-secondary)', verticalAlign: 'middle',
};
