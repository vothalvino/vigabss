// =============================================================================
// VigaBSS 5.0 — Inventory & Asset Management (§14)
// =============================================================================
// Tabbed page covering:
//   1. Assets    — asset lifecycle tracking (barcode, serial, warranty)
//   2. RMA       — return merchandise authorisation requests
// Stock, its movements, vendors and purchase orders are not repeated here:
// each has its own page (/inventory, /vendors, /purchase-orders).
// =============================================================================

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { styles } from './crudStyles';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Asset {
  id: number;
  asset_tag: string | null;
  serial_number: string | null;
  name: string;
  category: string | null;
  lifecycle_status: string;
  warranty_expires_at: string | null;
  assigned_to_client_id: number | null;
}

interface RmaRequest {
  id: number;
  rma_number: string;
  asset_id: number | null;
  reason: string | null;
  status: string;
  created_at: string;
}

interface ListResponse<T> {
  data: T[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAGE_SIZE = 25;

// ---------------------------------------------------------------------------
// Tab styling helper
// ---------------------------------------------------------------------------

const tabBtn = (active: boolean): React.CSSProperties => ({
  padding: '0.4rem 1rem',
  border: 'none',
  borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
  background: 'transparent',
  cursor: 'pointer',
  fontWeight: active ? 700 : 400,
  color: active ? 'var(--primary)' : 'var(--text-secondary)',
});

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function fetchAssets(page: number): Promise<ListResponse<Asset>> {
  const res = await api.GET('/assets', {
    params: { query: { page, limit: PAGE_SIZE } },
  });
  if ((res as { error?: unknown }).error) throw new Error('Failed to load assets');
  return (res as { data: unknown }).data as unknown as ListResponse<Asset>;
}

async function fetchRmaRequests(page: number): Promise<ListResponse<RmaRequest>> {
  const res = await api.GET('/rma-requests', {
    params: { query: { page, limit: PAGE_SIZE } },
  });
  if ((res as { error?: unknown }).error) throw new Error('Failed to load RMA requests');
  return (res as { data: unknown }).data as unknown as ListResponse<RmaRequest>;
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

export function InventoryManagement() {
  const { t } = useTranslation();

  type Tab = 'assets' | 'rma';
  const [tab, setTab] = useState<Tab>('assets');

  // Assets tab
  const [assetsPage, setAssetsPage] = useState(1);
  const assetsQ = useQuery({
    queryKey: ['inventory', 'assets', assetsPage],
    queryFn: () => fetchAssets(assetsPage),
    enabled: tab === 'assets',
  });
  const assetsTotalPages = assetsQ.data?.meta.totalPages ?? (Math.ceil((assetsQ.data?.meta.total ?? 0) / PAGE_SIZE) || 1);

  // RMA tab
  const [rmaPage, setRmaPage] = useState(1);
  const rmaQ = useQuery({
    queryKey: ['inventory', 'rma', rmaPage],
    queryFn: () => fetchRmaRequests(rmaPage),
    enabled: tab === 'rma',
  });
  const rmaTotalPages = Math.ceil((rmaQ.data?.meta.total ?? 0) / PAGE_SIZE) || 1;

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  function formatDate(d: string | null) {
    if (!d) return '—';
    return d.slice(0, 10);
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div style={styles.page}>
      {/* Page header */}
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('inventoryManagement.title')}</h1>
      </div>

      {/* Tab bar */}
      <div
        role="tablist"
        aria-label={t('inventoryManagement.title')}
        style={{ borderBottom: '1px solid var(--border)', marginBottom: '1.5rem', display: 'flex', gap: '0.25rem' }}
      >
        {(['assets', 'rma'] as const).map(tabId => (
          <button
            key={tabId}
            role="tab"
            id={`tab-${tabId}`}
            aria-selected={tab === tabId}
            aria-controls={`tabpanel-${tabId}`}
            style={tabBtn(tab === tabId)}
            onClick={() => setTab(tabId)}
          >
            {t(`inventoryManagement.tabs.${tabId}`)}
          </button>
        ))}
      </div>

      {/* ================================================================ */}
      {/* TAB: Assets                                                       */}
      {/* ================================================================ */}
      {tab === 'assets' && (
        <div
          role="tabpanel"
          id="tabpanel-assets"
          aria-labelledby="tab-assets"
        >
          {assetsQ.isLoading && <p style={styles.msg}>{t('inventoryManagement.loading')}</p>}
          {assetsQ.isError && <p style={styles.msgError}>{t('inventoryManagement.loadError')}</p>}
          {assetsQ.data && (
            <>
              <div style={styles.tableCard}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.thNum}>ID</th>
                      <th style={styles.th}>{t('inventoryManagement.assets.assetTag')}</th>
                      <th style={styles.th}>{t('inventoryManagement.assets.serialNumber')}</th>
                      <th style={styles.th}>{t('inventoryManagement.name')}</th>
                      <th style={styles.th}>{t('inventoryManagement.assets.category')}</th>
                      <th style={styles.th}>{t('inventoryManagement.assets.lifecycleStatus')}</th>
                      <th style={styles.th}>{t('inventoryManagement.assets.warrantyExpires')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assetsQ.data.data.length === 0 && (
                      <tr><td colSpan={7} style={styles.msg}>{t('inventoryManagement.noItems')}</td></tr>
                    )}
                    {assetsQ.data.data.map(item => (
                      <tr key={item.id} style={styles.tr}>
                        <td style={styles.tdNum}>{item.id}</td>
                        <td style={styles.tdMono}>{item.asset_tag ?? '—'}</td>
                        <td style={styles.tdMono}>{item.serial_number ?? '—'}</td>
                        <td style={styles.td}><strong>{item.name}</strong></td>
                        <td style={styles.td}>{item.category ?? '—'}</td>
                        <td style={styles.td}>
                          <span style={{
                            color: item.lifecycle_status === 'active' ? '#059669'
                              : item.lifecycle_status === 'retired' ? '#dc2626'
                              : '#d97706',
                            fontWeight: 600,
                            fontSize: '0.82rem',
                          }}>
                            {item.lifecycle_status}
                          </span>
                        </td>
                        <td style={styles.td}>{formatDate(item.warranty_expires_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setAssetsPage(p => Math.max(1, p - 1))} disabled={assetsPage <= 1}>
                  {t('ui.inventoryManagement.laquo')}{t('inventoryManagement.prev')}
                </button>
                <span style={styles.pageInfo}>{assetsPage} / {assetsTotalPages}</span>
                <button style={styles.pageBtn} onClick={() => setAssetsPage(p => p + 1)} disabled={assetsPage >= assetsTotalPages}>
                  {t('inventoryManagement.next')} {t('ui.inventoryManagement.raquo')}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ================================================================ */}
      {/* TAB: RMA                                                          */}
      {/* ================================================================ */}
      {tab === 'rma' && (
        <div
          role="tabpanel"
          id="tabpanel-rma"
          aria-labelledby="tab-rma"
        >
          {rmaQ.isLoading && <p style={styles.msg}>{t('inventoryManagement.loading')}</p>}
          {rmaQ.isError && <p style={styles.msgError}>{t('inventoryManagement.loadError')}</p>}
          {rmaQ.data && (
            <>
              <div style={styles.tableCard}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.thNum}>ID</th>
                      <th style={styles.th}>{t('inventoryManagement.rma.rmaNumber')}</th>
                      <th style={styles.th}>{t('inventoryManagement.rma.reason')}</th>
                      <th style={styles.th}>{t('inventoryManagement.rma.status')}</th>
                      <th style={styles.th}>{t('inventoryManagement.createdAt')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rmaQ.data.data.length === 0 && (
                      <tr><td colSpan={5} style={styles.msg}>{t('inventoryManagement.noItems')}</td></tr>
                    )}
                    {rmaQ.data.data.map(item => (
                      <tr key={item.id} style={styles.tr}>
                        <td style={styles.tdNum}>{item.id}</td>
                        <td style={styles.td}><strong>{item.rma_number}</strong></td>
                        <td style={styles.td}>{item.reason ?? '—'}</td>
                        <td style={styles.td}>
                          <span style={{
                            color: item.status === 'approved' ? '#059669'
                              : item.status === 'rejected' ? '#dc2626'
                              : '#d97706',
                            fontWeight: 600,
                            fontSize: '0.82rem',
                          }}>
                            {item.status}
                          </span>
                        </td>
                        <td style={styles.td}>{formatDate(item.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setRmaPage(p => Math.max(1, p - 1))} disabled={rmaPage <= 1}>
                  {t('ui.inventoryManagement.laquo')}{t('inventoryManagement.prev')}
                </button>
                <span style={styles.pageInfo}>{rmaPage} / {rmaTotalPages}</span>
                <button style={styles.pageBtn} onClick={() => setRmaPage(p => p + 1)} disabled={rmaPage >= rmaTotalPages}>
                  {t('inventoryManagement.next')} {t('ui.inventoryManagement.raquo')}
                </button>
              </div>
            </>
          )}
        </div>
      )}

    </div>
  );
}
