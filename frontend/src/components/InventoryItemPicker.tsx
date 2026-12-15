// Pick an inventory item by typing part of its name or SKU.
//
// Used on the asset form: an asset can say which inventory item it is one of.
// The choice is a label only; it changes no stock count.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';

export interface InventoryItemOption {
  id: number;
  name: string;
  sku: string | null;
  category: string | null;
  manufacturer: string | null;
  model: string | null;
}

interface InventoryItemPickerProps {
  /** The chosen item's id, or null when none is chosen. */
  value: number | null;
  /** The chosen item's name, shown until it is changed. */
  name: string;
  onChange: (item: InventoryItemOption | null) => void;
}

const box: React.CSSProperties = { padding: '7px 10px', border: '1px solid var(--border-strong)', borderRadius: 6, background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: '0.875rem', width: '100%', boxSizing: 'border-box' };

export function InventoryItemPicker({ value, name, onChange }: InventoryItemPickerProps) {
  const { t } = useTranslation();
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<InventoryItemOption[] | null>(null);

  useEffect(() => {
    const q = term.trim();
    if (value !== null || q.length < 2) { setResults(null); return undefined; }
    let cancelled = false;
    const handle = setTimeout(() => {
      apiFetch<{ data: InventoryItemOption[] }>(`/inventory/items?limit=10&search=${encodeURIComponent(q)}`)
        .then(body => { if (!cancelled) setResults(body.data ?? []); })
        .catch(() => { if (!cancelled) setResults([]); });
    }, 250);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [term, value]);

  if (value !== null) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ ...box, background: 'var(--bg-subtle)' }}>{name || `#${value}`}</span>
        <button type="button" onClick={() => { onChange(null); setTerm(''); }} style={{ padding: '6px 10px', border: '1px solid var(--border)', borderRadius: 6, background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.8rem' }}>
          {t('inventoryItemPicker.change')}
        </button>
      </div>
    );
  }
  return (
    <div>
      <input
        type="search" style={box} value={term} aria-label={t('inventoryItemPicker.label')}
        placeholder={t('inventoryItemPicker.placeholder')} onChange={e => setTerm(e.target.value)}
      />
      {results && (
        <ul role="listbox" aria-label={t('inventoryItemPicker.label')} style={{ listStyle: 'none', margin: '4px 0 0', padding: 0, border: '1px solid var(--border)', borderRadius: 6, maxHeight: 180, overflowY: 'auto' }}>
          {results.length === 0 && <li style={{ padding: '6px 10px', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>{t('inventoryItemPicker.noMatches')}</li>}
          {results.map(item => (
            <li key={item.id}>
              <button type="button" onClick={() => { onChange(item); setResults(null); }} style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px', border: 'none', background: 'transparent', color: 'var(--text-primary)', cursor: 'pointer', fontSize: '0.85rem' }}>
                {item.name}{item.sku ? ` · ${item.sku}` : ''}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
