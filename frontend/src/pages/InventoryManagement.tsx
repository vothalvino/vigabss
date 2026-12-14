// =============================================================================
// VigaBSS 5.0 — Inventory & Asset Management (§14)
// =============================================================================
// Tabbed page covering:
//   1. Assets    — register equipment, assign it, take it back, retire it
//   2. Returns   — returns to the vendor: open, ship, receive, close
// Stock, its movements, vendors and purchase orders are not repeated here:
// each has its own page (/inventory, /vendors, /purchase-orders).
// =============================================================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { styles } from './crudStyles';
import { AssetsTab } from './assets/AssetsTab';
import { ReturnsTab } from './assets/ReturnsTab';

const tabBtn = (active: boolean): React.CSSProperties => ({
  padding: '0.4rem 1rem',
  border: 'none',
  borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
  background: 'transparent',
  cursor: 'pointer',
  fontWeight: active ? 700 : 400,
  color: active ? 'var(--primary)' : 'var(--text-secondary)',
});

export function InventoryManagement() {
  const { t } = useTranslation();
  type Tab = 'assets' | 'rma';
  const [tab, setTab] = useState<Tab>('assets');

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('inventoryManagement.title')}</h1>
      </div>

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

      {tab === 'assets' && <AssetsTab />}
      {tab === 'rma' && <ReturnsTab />}
    </div>
  );
}
