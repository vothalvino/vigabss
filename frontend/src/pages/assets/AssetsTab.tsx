// =============================================================================
// Assets tab: register equipment, hand it to a client or device, take it back,
// retire it, and open a return to the vendor
// =============================================================================
import { formatDateTime } from '@/lib/dates';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation } from '@/api/useMutation';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { ClientPicker } from '@/components/ClientPicker';
import { DevicePicker } from '@/components/DevicePicker';
import { InventoryItemPicker } from '@/components/InventoryItemPicker';
import { styles } from '../crudStyles';
import { sty, Modal } from '../settings/shared';
import { AssetScan } from './AssetScan';
import { AssetLabel } from './AssetPrintLabel';
import {
  ASSET_STATUSES, CATEGORIES, DISPOSAL_REASONS, RMA_REASONS, PAGE_SIZE, Confirm, formatDate, holderText, statusStyle, isOut,
  type Asset, type Assignment, type ListResponse, type RmaRequest,
} from './shared';

const EMPTY_ASSET = {
  name: '', category: '', asset_tag: '', serial_number: '', barcode: '', manufacturer: '', model: '',
  purchase_date: '', purchase_cost: '', warranty_expires_at: '', notes: '',
};
/** The text fields, plus the inventory item the asset is one of (null: none). */
type AssetForm = typeof EMPTY_ASSET & { inventory_item_id: number | null; inventory_item_name: string };

type Action =
  | { kind: 'form'; asset: Asset | null }
  | { kind: 'scan' }
  | { kind: 'assign' | 'swap' | 'dispose' | 'return' | 'unassign' | 'delete' | 'detail' | 'label'; asset: Asset };

/** '' → null, so clearing a field on edit clears it on the server; unset on create. */
function assetPayload(form: AssetForm, editing: boolean) {
  const out: Record<string, unknown> = { name: form.name.trim() };
  const blank = editing ? null : undefined;
  for (const key of ['category', 'asset_tag', 'serial_number', 'barcode', 'manufacturer', 'model', 'purchase_date', 'warranty_expires_at', 'notes'] as const) {
    out[key] = form[key].trim() || blank;
  }
  out.purchase_cost = form.purchase_cost.trim() === '' ? blank : Number(form.purchase_cost);
  out.inventory_item_id = form.inventory_item_id ?? blank;
  return out;
}

function todayStamp(): string {
  return new Date().toISOString().slice(0, 10).replace(/-/g, '');
}

export function AssetsTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);

  const canCreate = can(user, 'assets.create');
  const canUpdate = can(user, 'assets.update');
  const canDelete = can(user, 'assets.delete');
  const canAssign = can(user, 'assets.assign');
  const canDispose = can(user, 'assets.dispose');
  const canReturn = can(user, 'rma.create');
  const canScan = can(user, 'assets.scan');

  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState('');

  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  // The list follows the typing after a short pause, back on its first page.
  useEffect(() => {
    const handle = setTimeout(() => { setSearch(typed.trim()); setPage(1); }, 300);
    return () => clearTimeout(handle);
  }, [typed]);
  // ?item=<id> (the "N assets" link on Inventory): only that item's assets.
  const [urlParams, setUrlParams] = useSearchParams();
  const itemId = /^[1-9]\d*$/.test(urlParams.get('item') ?? '') ? Number(urlParams.get('item')) : null;
  const filters = [
    itemId !== null && `&inventory_item_id=${itemId}`,
    search && `&search=${encodeURIComponent(search)}`,
    category && `&category=${encodeURIComponent(category)}`,
    status && `&lifecycle_status=${encodeURIComponent(status)}`,
  ].filter(Boolean).join('');
  const filtered = filters !== '';

  const listQ = useQuery({
    queryKey: ['inventory', 'assets', page, filters],
    queryFn: () => apiFetch<ListResponse<Asset>>(`/assets?page=${page}&limit=${PAGE_SIZE}&order_by=id&order=DESC${filters}`),
    placeholderData: previous => previous,
  });
  const totalPages = listQ.data?.meta.totalPages ?? (Math.ceil((listQ.data?.meta.total ?? 0) / PAGE_SIZE) || 1);

  function open(next: Action) { setError(''); setAction(next); }
  function close() { setAction(null); setError(''); }

  // Each caller writes its own apiFetch call, so the path it uses is checked
  // against the routes the server has (tests/frontendRouteResolution.test.js).
  const run = useMutation({
    mutationFn: (request: () => Promise<unknown>) => request(),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inventory'] }); close(); },
    onError: (err: Error) => setError(err.message),
  });

  const asset = action && action.kind !== 'form' && action.kind !== 'scan' ? action.asset : null;

  return (
    <div role="tabpanel" id="tabpanel-assets" aria-labelledby="tab-assets">
      <div style={sty.tabBar}>
        <span style={sty.hint}>{tk('assets.intro')}</span>
        <div style={sty.rowActions}>
          {canScan && <button style={styles.btnSecondary} onClick={() => open({ kind: 'scan' })}>{tk('scan.button')}</button>}
          {canCreate && (
            <button style={styles.btnPrimary} onClick={() => open({ kind: 'form', asset: null })}>{tk('assets.add')}</button>
          )}
        </div>
      </div>

      {itemId !== null && (
        <p style={{ ...sty.hint, display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px' }}>
          {tk('assets.onlyItem', { name: listQ.data?.data[0]?.inventory_item_name ?? `#${itemId}` })}
          <button type="button" style={styles.btnSecondary} onClick={() => { setUrlParams({}, { replace: true }); setPage(1); }}>{tk('assets.showAll')}</button>
        </p>
      )}
      <div style={styles.filterRow}>
        <input
          type="search" style={{ ...sty.input, maxWidth: 320 }} value={typed} aria-label={tk('assets.search')}
          placeholder={tk('assets.search')} onChange={e => setTyped(e.target.value)}
        />
        <select style={styles.filterSelect} value={category} aria-label={tk('assets.category')} onChange={e => { setCategory(e.target.value); setPage(1); }}>
          <option value="">{tk('assets.allCategories')}</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{tk(`categories.${c}`)}</option>)}
        </select>
        <select style={styles.filterSelect} value={status} aria-label={tk('assets.lifecycleStatus')} onChange={e => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{tk('assets.allStatuses')}</option>
          {ASSET_STATUSES.map(st => <option key={st} value={st}>{tk(`assetStatus.${st}`)}</option>)}
        </select>
      </div>

      {listQ.isLoading && <p style={styles.msg}>{tk('loading')}</p>}
      {listQ.isError && <p style={styles.msgError}>{tk('loadError')}</p>}
      {listQ.data && (
        <>
          <div style={styles.tableCard}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>{tk('assets.fields.asset_tag')}</th>
                  <th style={styles.th}>{tk('assets.fields.serial_number')}</th>
                  <th style={styles.th}>{tk('name')}</th>
                  <th style={styles.th}>{tk('assets.category')}</th>
                  <th style={styles.th}>{tk('assets.lifecycleStatus')}</th>
                  <th style={styles.th}>{tk('assets.heldBy')}</th>
                  <th style={styles.th}>{tk('assets.fields.warranty_expires_at')}</th>
                  <th style={styles.th}>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {listQ.data.data.length === 0 && (
                  <tr><td colSpan={8} style={styles.msg}>{tk(filtered ? 'assets.noMatches' : 'assets.none')}</td></tr>
                )}
                {listQ.data.data.map(item => (
                  <tr key={item.id} style={styles.tr}>
                    <td style={styles.tdMono}>{item.asset_tag ?? '—'}</td>
                    <td style={styles.tdMono}>{item.serial_number ?? '—'}</td>
                    <td style={styles.td}><strong>{item.name}</strong></td>
                    <td style={styles.td}>{item.category ? tk(`categories.${item.category}`) : '—'}</td>
                    <td style={styles.td}>
                      <span style={statusStyle(item.lifecycle_status)}>{tk(`assetStatus.${item.lifecycle_status}`, { defaultValue: item.lifecycle_status })}</span>
                    </td>
                    <td style={styles.td}>
                      {item.held_by_client_id
                        ? <Link to={`/clients/${item.held_by_client_id}`}>{holderText(item)}</Link>
                        : holderText(item)}
                    </td>
                    <td style={styles.td}>{formatDate(item.warranty_expires_at)}</td>
                    <td style={styles.td}>
                      <div style={{ ...sty.rowActions, flexWrap: 'wrap' }}>
                        <button style={styles.actionBtn} onClick={() => open({ kind: 'detail', asset: item })} aria-label={`${tk('assets.details')}: ${item.name}`}>{tk('assets.details')}</button>
                        {canAssign && !isOut(item) && item.lifecycle_status !== 'disposed' && (
                          <button style={styles.actionBtn} onClick={() => open({ kind: 'assign', asset: item })}>{tk('assets.assign')}</button>
                        )}
                        {canAssign && isOut(item) && (
                          <>
                            <button style={styles.actionBtn} onClick={() => open({ kind: 'unassign', asset: item })}>{tk('assets.unassign')}</button>
                            <button style={styles.actionBtn} onClick={() => open({ kind: 'swap', asset: item })}>{tk('assets.swap')}</button>
                          </>
                        )}
                        {canDispose && item.lifecycle_status !== 'disposed' && (
                          <button style={styles.actionBtn} onClick={() => open({ kind: 'dispose', asset: item })}>{tk('assets.dispose')}</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={styles.pagination}>
            <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}>
              {t('ui.inventoryManagement.laquo')}{tk('prev')}
            </button>
            <span style={styles.pageInfo}>{page} / {totalPages}</span>
            <button style={styles.pageBtn} onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}>
              {tk('next')} {t('ui.inventoryManagement.raquo')}
            </button>
          </div>
        </>
      )}

      {action?.kind === 'form' && (
        <AssetFormModal
          asset={action.asset} error={error} saving={run.isPending} onClose={close}
          onSave={form => {
            if (!form.name.trim()) { setError(tk('assets.nameRequired')); return; }
            const editing = action.asset;
            run.mutate(editing
              ? () => apiFetch(`/assets/${editing.id}`, { method: 'PUT', body: JSON.stringify(assetPayload(form, true)) })
              : () => apiFetch('/assets', { method: 'POST', body: JSON.stringify(assetPayload(form, false)) }));
          }}
        />
      )}

      {asset && action?.kind === 'detail' && (
        <AssetDetail
          asset={asset} onClose={close}
          onEdit={canUpdate ? () => open({ kind: 'form', asset }) : undefined}
          onReturn={canReturn && !['disposed', 'rma'].includes(asset.lifecycle_status) ? () => open({ kind: 'return', asset }) : undefined}
          onDelete={canDelete ? () => open({ kind: 'delete', asset }) : undefined}
          onLabel={() => open({ kind: 'label', asset })}
        />
      )}

      {action?.kind === 'scan' && <AssetScan onClose={close} onFound={found => open({ kind: 'detail', asset: found })} />}
      {asset && action?.kind === 'label' && <AssetLabel asset={asset} onClose={close} />}

      {asset && (action?.kind === 'assign' || action?.kind === 'swap') && (
        <AssignModal
          asset={asset} swap={action.kind === 'swap'} error={error} saving={run.isPending} onClose={close}
          onSave={body => {
            if (!body.client_id && !body.device_id) { setError(tk('assets.holderRequired')); return; }
            run.mutate(action.kind === 'swap'
              ? () => apiFetch(`/assets/${asset.id}/swap`, { method: 'POST', body: JSON.stringify(body) })
              : () => apiFetch(`/assets/${asset.id}/assign`, { method: 'POST', body: JSON.stringify(body) }));
          }}
        />
      )}

      {asset && action?.kind === 'dispose' && (
        <DisposeModal asset={asset} error={error} saving={run.isPending} onClose={close}
          onSave={body => run.mutate(() => apiFetch(`/assets/${asset.id}/dispose`, { method: 'POST', body: JSON.stringify(body) }))} />
      )}

      {asset && action?.kind === 'return' && (
        <ReturnModal asset={asset} error={error} saving={run.isPending} onClose={close}
          onSave={body => {
            if (!body.rma_number) { setError(tk('rma.numberRequired')); return; }
            run.mutate(() => apiFetch('/rma-requests', { method: 'POST', body: JSON.stringify({ ...body, asset_id: asset.id }) }));
          }} />
      )}

      {asset && action?.kind === 'unassign' && (
        <Confirm message={tk('assets.unassignConfirm', { name: asset.name })} action={tk('assets.unassign')} error={error} busy={run.isPending}
          onCancel={close} onConfirm={() => run.mutate(() => apiFetch(`/assets/${asset.id}/unassign`, { method: 'POST' }))} />
      )}
      {asset && action?.kind === 'delete' && (
        <Confirm message={tk('assets.deleteConfirm', { name: asset.name })} action={t('common.delete')} danger error={error} busy={run.isPending}
          onCancel={close} onConfirm={() => run.mutate(() => apiFetch(`/assets/${asset.id}`, { method: 'DELETE' }))} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

interface FormProps<T> { error: string; saving: boolean; onClose: () => void; onSave: (value: T) => void }

function Footer({ saving, onClose, label }: { saving: boolean; onClose: () => void; label?: string }) {
  const { t } = useTranslation();
  return (
    <div style={sty.modalFooter}>
      <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('common.cancel')}</button>
      <button type="submit" style={styles.btnPrimary} disabled={saving}>{saving ? t('common.saving') : (label ?? t('common.save'))}</button>
    </div>
  );
}

function AssetFormModal({ asset, error, saving, onClose, onSave }: FormProps<AssetForm> & { asset: Asset | null }) {
  const { t } = useTranslation();
  const tk = (key: string) => t(`inventoryManagement.${key}`);
  const [form, setForm] = useState<AssetForm>(() => asset ? {
    name: asset.name, category: asset.category ?? '', asset_tag: asset.asset_tag ?? '', serial_number: asset.serial_number ?? '',
    barcode: asset.barcode ?? '', manufacturer: asset.manufacturer ?? '', model: asset.model ?? '',
    purchase_date: asset.purchase_date?.slice(0, 10) ?? '', purchase_cost: asset.purchase_cost == null ? '' : String(asset.purchase_cost),
    warranty_expires_at: asset.warranty_expires_at?.slice(0, 10) ?? '', notes: asset.notes ?? '',
    inventory_item_id: asset.inventory_item_id ?? null, inventory_item_name: asset.inventory_item_name ?? '',
  } : { ...EMPTY_ASSET, inventory_item_id: null, inventory_item_name: '' });
  const { user } = useAuth();
  const canPickItem = can(user, 'inventory.view');
  const field = (key: keyof typeof EMPTY_ASSET, type = 'text') => (
    <label style={sty.label}>{tk(`assets.fields.${key}`)}
      <input style={sty.input} type={type} value={form[key]} min={type === 'number' ? 0 : undefined} step={type === 'number' ? '0.01' : undefined}
        onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} />
    </label>
  );
  return (
    <Modal title={asset ? tk('assets.editTitle') : tk('assets.add')} onClose={onClose}>
      <form style={sty.form} onSubmit={(e: FormEvent) => { e.preventDefault(); onSave(form); }}>
        {field('name')}
        {/* Which inventory item this is one of. A label only: no stock changes.
            Choosing one fills the category, maker and model still left empty. */}
        {canPickItem && (
          <div style={sty.label}>{tk('assets.inventoryItem')}
            <InventoryItemPicker
              value={form.inventory_item_id} name={form.inventory_item_name}
              onChange={item => setForm(f => item ? {
                ...f, inventory_item_id: item.id, inventory_item_name: item.name,
                category: f.category || ((CATEGORIES as readonly string[]).includes(item.category ?? '') ? item.category ?? '' : ''),
                manufacturer: f.manufacturer || item.manufacturer || '', model: f.model || item.model || '',
              } : { ...f, inventory_item_id: null, inventory_item_name: '' })}
            />
            <span style={sty.hint}>{tk('assets.inventoryItemHint')}</span>
          </div>
        )}
        <div style={sty.row2}>
          <label style={sty.label}>{tk('assets.category')}
            <select style={sty.select} value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>
              <option value="">—</option>
              {CATEGORIES.map(c => <option key={c} value={c}>{tk(`categories.${c}`)}</option>)}
            </select>
          </label>
          {field('asset_tag')}
        </div>
        <div style={sty.row2}>{field('serial_number')}{field('barcode')}</div>
        <div style={sty.row2}>{field('manufacturer')}{field('model')}</div>
        <div style={sty.row2}>{field('purchase_date', 'date')}{field('purchase_cost', 'number')}</div>
        {field('warranty_expires_at', 'date')}
        <label style={sty.label}>{tk('assets.fields.notes')}
          <textarea style={{ ...sty.input, minHeight: 60 }} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
        </label>
        {error && <p role="alert" style={sty.errorText}>{error}</p>}
        <Footer saving={saving} onClose={onClose} />
      </form>
    </Modal>
  );
}

interface AssignBody { client_id?: number; device_id?: number; port_name?: string; notes?: string }

function AssignModal({ asset, swap, error, saving, onClose, onSave }: FormProps<AssignBody> & { asset: Asset; swap: boolean }) {
  const { t } = useTranslation();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);
  const [clientId, setClientId] = useState<number | ''>('');
  const [deviceId, setDeviceId] = useState<number | ''>('');
  const [port, setPort] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <Modal title={tk(swap ? 'assets.swapTitle' : 'assets.assignTitle', { name: asset.name })} onClose={onClose}>
      <form style={sty.form} onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSave({
          client_id: clientId || undefined, device_id: deviceId || undefined,
          port_name: port.trim() || undefined, notes: notes.trim() || undefined,
        });
      }}>
        <p style={{ ...sty.hint, margin: 0 }}>{tk(swap ? 'assets.swapHint' : 'assets.assignHint')}</p>
        <ClientPicker value={clientId} required={false} onChange={id => setClientId(id || '')} />
        <DevicePicker value={deviceId} onChange={id => setDeviceId(id || '')} />
        <label style={sty.label}>{tk('assets.port')}
          <input style={sty.input} value={port} onChange={e => setPort(e.target.value)} />
        </label>
        <label style={sty.label}>{tk('assets.fields.notes')}
          <input style={sty.input} value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
        {error && <p role="alert" style={sty.errorText}>{error}</p>}
        <Footer saving={saving} onClose={onClose} label={tk(swap ? 'assets.swap' : 'assets.assign')} />
      </form>
    </Modal>
  );
}

function DisposeModal({ asset, error, saving, onClose, onSave }: FormProps<{ disposal_reason: string; disposal_notes?: string }> & { asset: Asset }) {
  const { t } = useTranslation();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);
  const [reason, setReason] = useState<string>('end_of_life');
  const [notes, setNotes] = useState('');
  return (
    <Modal title={tk('assets.disposeTitle', { name: asset.name })} onClose={onClose}>
      <form style={sty.form} onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ disposal_reason: reason, disposal_notes: notes.trim() || undefined }); }}>
        <p style={{ ...sty.hint, margin: 0 }}>{tk('assets.disposeHint')}</p>
        <label style={sty.label}>{tk('assets.disposalReason')}
          <select style={sty.select} value={reason} onChange={e => setReason(e.target.value)}>
            {DISPOSAL_REASONS.map(r => <option key={r} value={r}>{tk(`disposalReasons.${r}`)}</option>)}
          </select>
        </label>
        <label style={sty.label}>{tk('assets.fields.notes')}
          <textarea style={{ ...sty.input, minHeight: 60 }} value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
        {error && <p role="alert" style={sty.errorText}>{error}</p>}
        <Footer saving={saving} onClose={onClose} label={tk('assets.dispose')} />
      </form>
    </Modal>
  );
}

function ReturnModal({ asset, error, saving, onClose, onSave }: FormProps<{ rma_number: string; reason: string; description?: string }> & { asset: Asset }) {
  const { t } = useTranslation();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);
  const [number, setNumber] = useState(() => `RMA-${todayStamp()}-${asset.id}`);
  const [reason, setReason] = useState<string>('defective');
  const [description, setDescription] = useState('');
  return (
    <Modal title={tk('rma.openTitle', { name: asset.name })} onClose={onClose}>
      <form style={sty.form} onSubmit={(e: FormEvent) => { e.preventDefault(); onSave({ rma_number: number.trim(), reason, description: description.trim() || undefined }); }}>
        <p style={{ ...sty.hint, margin: 0 }}>{tk('rma.openHint')}</p>
        <label style={sty.label}>{tk('rma.rmaNumber')}
          <input style={sty.input} value={number} maxLength={100} onChange={e => setNumber(e.target.value)} />
        </label>
        <label style={sty.label}>{tk('rma.reason')}
          <select style={sty.select} value={reason} onChange={e => setReason(e.target.value)}>
            {RMA_REASONS.map(r => <option key={r} value={r}>{tk(`rmaReasons.${r}`)}</option>)}
          </select>
        </label>
        <label style={sty.label}>{tk('rma.description')}
          <textarea style={{ ...sty.input, minHeight: 60 }} value={description} onChange={e => setDescription(e.target.value)} />
        </label>
        {error && <p role="alert" style={sty.errorText}>{error}</p>}
        <Footer saving={saving} onClose={onClose} label={tk('rma.open')} />
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Detail: the record, who has held it, and its returns
// ---------------------------------------------------------------------------

function AssetDetail({ asset, onClose, onEdit, onReturn, onDelete, onLabel }: {
  asset: Asset; onClose: () => void; onEdit?: () => void; onReturn?: () => void; onDelete?: () => void; onLabel: () => void;
}) {
  const { t } = useTranslation();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);
  const historyQ = useQuery({
    queryKey: ['inventory', 'asset-assignments', asset.id],
    queryFn: () => apiFetch<{ data: Assignment[] }>(`/assets/${asset.id}/assignments`),
  });
  const returnsQ = useQuery({
    queryKey: ['inventory', 'asset-rma', asset.id],
    queryFn: () => apiFetch<{ data: RmaRequest[] }>(`/assets/${asset.id}/rma`),
  });
  const { user } = useAuth();
  const facts: [string, React.ReactNode][] = [
    [tk('assets.lifecycleStatus'), tk(`assetStatus.${asset.lifecycle_status}`, { defaultValue: asset.lifecycle_status })],
    [tk('assets.category'), asset.category ? tk(`categories.${asset.category}`) : '—'],
    [tk('assets.fields.asset_tag'), asset.asset_tag ?? '—'],
    [tk('assets.fields.serial_number'), asset.serial_number ?? '—'],
    [tk('assets.fields.barcode'), asset.barcode ?? '—'],
    [tk('assets.fields.manufacturer'), asset.manufacturer ?? '—'],
    [tk('assets.fields.model'), asset.model ?? '—'],
    [tk('assets.inventoryItem'), !asset.inventory_item_id ? '—'
      : can(user, 'inventory.view')
        ? <Link to={`/inventory?item=${asset.inventory_item_id}`}>{asset.inventory_item_name ?? `#${asset.inventory_item_id}`}</Link>
        : (asset.inventory_item_name ?? `#${asset.inventory_item_id}`)],
    [tk('assets.fields.purchase_date'), formatDate(asset.purchase_date)],
    [tk('assets.fields.warranty_expires_at'), formatDate(asset.warranty_expires_at)],
  ];
  if (asset.disposal_reason) facts.push([tk('assets.disposalReason'), tk(`disposalReasons.${asset.disposal_reason}`, { defaultValue: asset.disposal_reason })]);
  if (asset.notes) facts.push([tk('assets.fields.notes'), asset.notes]);
  return (
    <Modal title={asset.name} onClose={onClose}>
      <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '4px 16px', margin: 0, fontSize: '0.875rem' }}>
        {facts.map(([label, value]) => (
          <div key={label} style={{ display: 'contents' }}>
            <dt style={{ color: 'var(--text-secondary)' }}>{label}</dt><dd style={{ margin: 0 }}>{value}</dd>
          </div>
        ))}
      </dl>
      <div style={{ ...sty.rowActions, margin: '1rem 0' }}>
        {onEdit && <button style={styles.btnSecondary} onClick={onEdit}>{t('common.edit')}</button>}
        <button style={styles.btnSecondary} onClick={onLabel}>{tk('label.button')}</button>
        {onReturn && <button style={styles.btnSecondary} onClick={onReturn}>{tk('rma.open')}</button>}
        {onDelete && <button style={styles.btnDanger} onClick={onDelete}>{t('common.delete')}</button>}
      </div>

      <h3 style={sty.sectionTitle}>{tk('assets.history')}</h3>
      {historyQ.isLoading && <p style={sty.muted}>{tk('loading')}</p>}
      {historyQ.isError && <p style={sty.errorText}>{tk('loadError')}</p>}
      {historyQ.data && historyQ.data.data.length === 0 && <p style={sty.muted}>{tk('assets.noHistory')}</p>}
      {historyQ.data && historyQ.data.data.length > 0 && (
        <table style={sty.table}>
          <thead><tr>
            <th style={sty.th}>{tk('assets.heldBy')}</th><th style={sty.th}>{tk('assets.from')}</th><th style={sty.th}>{tk('assets.until')}</th>
          </tr></thead>
          <tbody>
            {historyQ.data.data.map(row => (
              <tr key={row.id}>
                <td style={sty.td}>
                  {[row.client_name, row.device_name && `${row.device_name}${row.port_name ? ` (${row.port_name})` : ''}`].filter(Boolean).join(' · ') || '—'}
                  {row.notes && <div style={sty.hint}>{row.notes}</div>}
                </td>
                <td style={sty.td}>{formatDateTime(row.assigned_at)}</td>
                <td style={sty.td}>{row.returned_at ? formatDateTime(row.returned_at) : tk('assets.current')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 style={{ ...sty.sectionTitle, marginTop: '1.25rem' }}>{tk('tabs.rma')}</h3>
      {returnsQ.isLoading && <p style={sty.muted}>{tk('loading')}</p>}
      {returnsQ.isError && <p style={sty.errorText}>{tk('loadError')}</p>}
      {returnsQ.data && returnsQ.data.data.length === 0 && <p style={sty.muted}>{tk('rma.noneForAsset')}</p>}
      {returnsQ.data && returnsQ.data.data.length > 0 && (
        <table style={sty.table}>
          <tbody>
            {returnsQ.data.data.map(row => (
              <tr key={row.id}>
                <td style={sty.td}><strong>{row.rma_number}</strong></td>
                <td style={sty.td}>{row.reason ? tk(`rmaReasons.${row.reason}`) : '—'}</td>
                <td style={sty.td}><span style={statusStyle(row.status)}>{tk(`rmaStatus.${row.status}`, { defaultValue: row.status })}</span></td>
                <td style={sty.td}>{formatDateTime(row.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
