// =============================================================================
// Stock movements: the read-only ledger of inventory transactions (§14.2)
// =============================================================================
// A tab of the Inventory page, next to the items whose stock the movements
// change. It was a tab of Assets & Returns.
// =============================================================================
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { styles } from '../crudStyles';

interface InventoryTransaction {
  id: number;
  stock_id: number;
  transaction_type: string;
  quantity: number;
  unit_price: string | null;
  reference: string | null;
  performed_by: number | null;
  created_at: string;
  item_name: string;
  item_sku: string | null;
  warehouse_name: string;
}

interface InventoryItemOption {
  id: number;
  name: string;
  sku: string | null;
}

interface ListResponse<T> {
  data: T[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

interface LedgerResponse<T> {
  data: T[];
  meta: { total: number; limit: number; offset: number };
}

const TRANSACTION_TYPES = ['receive', 'assign_to_job', 'sell_to_client', 'transfer_out', 'transfer_in', 'return', 'adjustment'];

const PAGE_SIZE = 25;

async function fetchInventoryTransactions(
  offset: number,
  itemId: string,
  transactionType: string,
): Promise<LedgerResponse<InventoryTransaction>> {
  const query: Record<string, unknown> = { limit: PAGE_SIZE, offset };
  if (itemId) query.item_id = Number(itemId);
  if (transactionType) query.transaction_type = transactionType;
  const res = await api.GET('/inventory/transactions', { params: { query } });
  if ((res as { error?: unknown }).error) throw new Error('Failed to load inventory movements');
  return (res as { data: unknown }).data as unknown as LedgerResponse<InventoryTransaction>;
}

// Minimal item list for the Movements tab's filter dropdown — reuses the
// same endpoint the Stock tab does, but only the fields the filter needs.
async function fetchInventoryItemOptions(): Promise<InventoryItemOption[]> {
  const res = await api.GET('/inventory/items', {
    params: { query: { page: 1, limit: 500 } },
  });
  if ((res as { error?: unknown }).error) throw new Error('Failed to load inventory items');
  const body = (res as { data: unknown }).data as unknown as ListResponse<InventoryItemOption>;
  return body.data;
}

export function InventoryMovements() {
  const { t } = useTranslation();
  // Movements tab
  const [movementsPage, setMovementsPage] = useState(1);
  const [movementsItemFilter, setMovementsItemFilter] = useState('');
  const [movementsTypeFilter, setMovementsTypeFilter] = useState('');
  const movementsQ = useQuery({
    queryKey: ['inventory', 'movements', movementsPage, movementsItemFilter, movementsTypeFilter],
    queryFn: () => fetchInventoryTransactions((movementsPage - 1) * PAGE_SIZE, movementsItemFilter, movementsTypeFilter),
  });
  const movementsTotalPages = Math.ceil((movementsQ.data?.meta.total ?? 0) / PAGE_SIZE) || 1;
  const movementsItemsQ = useQuery({
    queryKey: ['inventory', 'movementsItemOptions'],
    queryFn: fetchInventoryItemOptions,
  });

  const formatDate = (d: string | null) => (d ? d.slice(0, 10) : '—');

  return (
    <div style={styles.page}>
    <div>
        <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label htmlFor="movements-item-filter" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
              {t('inventoryManagement.movements.filterItem')}
            </label>
            <select
              id="movements-item-filter"
              value={movementsItemFilter}
              onChange={e => { setMovementsItemFilter(e.target.value); setMovementsPage(1); }}
              style={{ padding: '0.4rem 0.6rem', borderRadius: 4, border: '1px solid var(--border)', fontSize: '0.85rem' }}
            >
              <option value="">{t('inventoryManagement.movements.filterAllItems')}</option>
              {(movementsItemsQ.data ?? []).map(i => (
                <option key={i.id} value={String(i.id)}>{i.name}{i.sku ? ` (${i.sku})` : ''}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="movements-type-filter" style={{ display: 'block', fontSize: '0.78rem', color: 'var(--text-secondary)', marginBottom: 4 }}>
              {t('inventoryManagement.movements.filterType')}
            </label>
            <select
              id="movements-type-filter"
              value={movementsTypeFilter}
              onChange={e => { setMovementsTypeFilter(e.target.value); setMovementsPage(1); }}
              style={{ padding: '0.4rem 0.6rem', borderRadius: 4, border: '1px solid var(--border)', fontSize: '0.85rem' }}
            >
              <option value="">{t('inventoryManagement.movements.filterAllTypes')}</option>
              {TRANSACTION_TYPES.map(tt => (
                <option key={tt} value={tt}>{tt}</option>
              ))}
            </select>
          </div>
        </div>
  
        {movementsQ.isLoading && <p style={styles.msg}>{t('inventoryManagement.loading')}</p>}
        {movementsQ.isError && <p style={styles.msgError}>{t('inventoryManagement.loadError')}</p>}
        {movementsQ.data && (
          <>
            <div style={styles.tableCard}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>{t('inventoryManagement.movements.date')}</th>
                    <th style={styles.th}>{t('inventoryManagement.movements.type')}</th>
                    <th style={styles.th}>{t('inventoryManagement.movements.item')}</th>
                    <th style={styles.th}>{t('inventoryManagement.movements.warehouse')}</th>
                    <th style={styles.thNum}>{t('inventoryManagement.movements.qty')}</th>
                    <th style={styles.th}>{t('inventoryManagement.movements.reference')}</th>
                    <th style={styles.th}>{t('inventoryManagement.movements.performedBy')}</th>
                  </tr>
                </thead>
                <tbody>
                  {movementsQ.data.data.length === 0 && (
                    <tr><td colSpan={7} style={styles.msg}>{t('inventoryManagement.movements.noRows')}</td></tr>
                  )}
                  {movementsQ.data.data.map(row => (
                    <tr key={row.id} style={styles.tr}>
                      <td style={styles.td}>{formatDate(row.created_at)}</td>
                      <td style={styles.td}>{row.transaction_type}</td>
                      <td style={styles.td}>
                        <strong>{row.item_name}</strong>
                        {row.item_sku && <span style={{ color: 'var(--text-secondary)' }}> ({row.item_sku})</span>}
                      </td>
                      <td style={styles.td}>{row.warehouse_name}</td>
                      <td style={styles.tdNum}>{row.quantity}</td>
                      <td style={styles.td}>{row.reference ?? '—'}</td>
                      <td style={styles.td}>{row.performed_by ? `#${row.performed_by}` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={styles.pagination}>
              <button style={styles.pageBtn} onClick={() => setMovementsPage(p => Math.max(1, p - 1))} disabled={movementsPage <= 1}>
                {t('ui.inventoryManagement.laquo')}{t('inventoryManagement.prev')}
              </button>
              <span style={styles.pageInfo}>{movementsPage} / {movementsTotalPages}</span>
              <button style={styles.pageBtn} onClick={() => setMovementsPage(p => p + 1)} disabled={movementsPage >= movementsTotalPages}>
                {t('inventoryManagement.next')} {t('ui.inventoryManagement.raquo')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
