// =============================================================================
// DevicePicker: type part of a device's name, address or serial and pick it
// =============================================================================
// GET /devices?search= reaches every device of the organization; a plain
// drop-down could only offer the first page of them. Same behaviour as
// ClientPicker and LeadPicker: results while typing, and the chosen device
// shown with a Change button.
// =============================================================================

import { useEffect, useId, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { inputStyle, labelStyle } from '@/components/ClientFormModal';

interface DeviceOption {
  id: number;
  name: string;
  ip_address: string | null;
  model: string | null;
}

export interface DevicePickerProps {
  /** Currently selected device id (empty string when nothing is chosen). */
  value: number | '';
  /** Fired when a device is selected (or cleared with id 0 + empty name). */
  onChange: (id: number, name: string) => void;
  /** Name to display for the already-selected device. */
  initialName?: string;
  /** Label text; defaults to devicePicker.label. */
  label?: string;
}

async function searchDevices(term: string): Promise<DeviceOption[]> {
  try {
    // Nothing typed yet: the first devices by name, so the list is not empty.
    const found = term
      ? await apiFetch<{ data: DeviceOption[] }>(`/devices?search=${encodeURIComponent(term)}&limit=20`)
      : await apiFetch<{ data: DeviceOption[] }>('/devices?limit=20&order_by=name&order=ASC');
    return found?.data ?? [];
  } catch {
    return [];
  }
}

export function DevicePicker({ value, onChange, initialName, label }: DevicePickerProps) {
  const { t } = useTranslation();
  const inputId = useId();
  const [selectedName, setSelectedName] = useState(initialName ?? '');
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<DeviceOption[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [focused, setFocused] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const isSelected = value !== '' && selectedName !== '';

  useEffect(() => {
    if (isSelected || !focused) return;
    const q = term.trim();
    setLoading(true);
    let cancelled = false;
    const handle = setTimeout(async () => {
      const rows = await searchDevices(q);
      if (cancelled) return;
      setResults(rows);
      setLoading(false);
    }, q ? 250 : 0);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [term, isSelected, focused]);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  function choose(opt: DeviceOption | null) {
    setSelectedName(opt?.name ?? '');
    setTerm('');
    setResults([]);
    setOpen(false);
    onChange(opt?.id ?? 0, opt?.name ?? '');
  }

  return (
    <div ref={containerRef} style={{ position: 'relative' }}>
      <label style={labelStyle} htmlFor={isSelected ? undefined : inputId}>{label ?? t('devicePicker.label')}</label>
      {isSelected ? (
        <div style={selectedRow}>
          <span style={{ fontWeight: 600, fontSize: '0.9rem' }}>{selectedName}</span>
          <button type="button" style={changeBtn} onClick={() => choose(null)}>{t('devicePicker.change')}</button>
        </div>
      ) : (
        <>
          <input
            id={inputId}
            style={inputStyle}
            type="text"
            value={term}
            placeholder={t('devicePicker.placeholder')}
            autoComplete="off"
            onChange={e => setTerm(e.target.value)}
            onFocus={() => { setFocused(true); setOpen(true); }}
          />
          {open && (
            <ul style={dropdown} role="listbox">
              {loading && <li style={hintItem}>{t('devicePicker.searching')}</li>}
              {!loading && results.length === 0 && <li style={hintItem}>{t('devicePicker.noMatches')}</li>}
              {!loading && results.map(opt => (
                <li key={opt.id}>
                  <button type="button" style={optionBtn} role="option" aria-selected={false} onClick={() => choose(opt)}>
                    <span style={{ fontWeight: 600 }}>{opt.name}</span>
                    <span style={optionMeta}>{[opt.model, opt.ip_address].filter(Boolean).join(' · ') || `#${opt.id}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

const selectedRow: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem',
  padding: '0.45rem 0.6rem', border: '1px solid var(--input-border)', borderRadius: 6, background: 'var(--bg-subtle)',
};
const changeBtn: CSSProperties = {
  background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontWeight: 600, fontSize: '0.8rem', padding: 0,
};
const dropdown: CSSProperties = {
  position: 'absolute', zIndex: 20, left: 0, right: 0, margin: '2px 0 0', padding: 0, listStyle: 'none',
  maxHeight: 240, overflowY: 'auto', background: 'var(--bg-card)', border: '1px solid var(--border)',
  borderRadius: 6, boxShadow: '0 6px 20px rgba(0,0,0,.15)',
};
const hintItem: CSSProperties = { padding: '0.5rem 0.7rem', color: 'var(--text-faint)', fontSize: '0.85rem' };
const optionBtn: CSSProperties = {
  display: 'flex', justifyContent: 'space-between', gap: '0.75rem', width: '100%', textAlign: 'left',
  padding: '0.5rem 0.7rem', background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.85rem', color: 'var(--text-primary)',
};
const optionMeta: CSSProperties = { color: 'var(--text-secondary)', fontSize: '0.75rem' };
