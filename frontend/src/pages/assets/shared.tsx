// =============================================================================
// Assets & Returns: what both tabs share
// =============================================================================
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { styles } from '../crudStyles';
import { sty } from '../settings/shared';

export const PAGE_SIZE = 25;

export const CATEGORIES = ['router', 'switch', 'onu', 'olt', 'sfp', 'cable', 'antenna', 'cpe', 'server', 'tool', 'other'] as const;
export const ASSET_STATUSES = ['in_stock', 'assigned', 'deployed', 'maintenance', 'rma', 'disposed'] as const;
export const DISPOSAL_REASONS = ['end_of_life', 'damaged', 'lost', 'stolen', 'sold', 'other'] as const;
export const RMA_REASONS = ['defective', 'wrong_item', 'damaged_in_transit', 'warranty_claim', 'other'] as const;

export interface Asset {
  id: number;
  asset_tag: string | null;
  barcode: string | null;
  serial_number: string | null;
  name: string;
  category: string | null;
  manufacturer: string | null;
  model: string | null;
  lifecycle_status: string;
  purchase_date: string | null;
  purchase_cost: string | number | null;
  warranty_expires_at: string | null;
  disposal_reason: string | null;
  notes: string | null;
  /** The inventory item this asset is one of (a label; no stock is counted from it). */
  inventory_item_id?: number | null;
  inventory_item_name?: string | null;
  /** Who holds it now; all null when nobody does. */
  held_by_client_id?: number | null;
  held_by_client_name?: string | null;
  held_by_device_id?: number | null;
  held_by_device_name?: string | null;
  held_since?: string | null;
}

export interface Assignment {
  id: number;
  client_id: number | null;
  device_id: number | null;
  client_name: string | null;
  device_name: string | null;
  port_name: string | null;
  assigned_at: string;
  returned_at: string | null;
  notes: string | null;
}

export interface RmaRequest {
  id: number;
  rma_number: string;
  asset_id: number | null;
  reason: string | null;
  description: string | null;
  status: string;
  shipped_at: string | null;
  received_at: string | null;
  resolved_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface ListResponse<T> {
  data: T[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

export function formatDate(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : '—';
}

const STATUS_COLOURS: Record<string, string> = {
  in_stock: '#059669', assigned: '#2563eb', deployed: '#2563eb', maintenance: '#d97706', rma: '#d97706', disposed: '#6b7280',
  open: '#d97706', shipped: '#2563eb', received: '#7c3aed', replacement_sent: '#7c3aed', closed: '#059669', denied: '#dc2626',
};

export function statusStyle(status: string): CSSProperties {
  return { color: STATUS_COLOURS[status] ?? 'var(--text-secondary)', fontWeight: 600, fontSize: '0.82rem' };
}

/** An asset that a client or device holds right now. */
export function isOut(asset: Pick<Asset, 'lifecycle_status'>): boolean {
  return asset.lifecycle_status === 'assigned' || asset.lifecycle_status === 'deployed';
}

/** A yes/no question whose button says what it will do. */
export function Confirm({ message, action, danger, error, busy, onConfirm, onCancel }: {
  message: string; action: string; danger?: boolean; error: string; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div style={sty.overlay}>
      <div role="alertdialog" aria-modal="true" aria-label={action} style={{ ...sty.modal, maxWidth: 420 }}>
        <div style={sty.modalBody}>
          <p style={{ marginTop: 0 }}>{message}</p>
          {error && <p role="alert" style={sty.errorText}>{error}</p>}
          <div style={sty.modalFooter}>
            <button style={styles.btnSecondary} onClick={onCancel} disabled={busy}>{t('common.cancel')}</button>
            <button style={danger ? styles.btnDanger : styles.btnPrimary} onClick={onConfirm} disabled={busy}>
              {busy ? t('common.saving') : action}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "Ana · Core switch", or a dash when nobody holds the asset. */
export function holderText(asset: Asset): string {
  return [asset.held_by_client_name, asset.held_by_device_name].filter(Boolean).join(' · ') || '—';
}
