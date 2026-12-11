// =============================================================================
// VigaBSS 5.0 — Service area form (Coverage Zones page)
// =============================================================================
// A service area is the outer region that coverage zones are drawn inside.
// Its boundary is the polygon drawn on the page's canvas: required for a new
// area, and for an existing one a drawn polygon replaces the stored boundary.
// =============================================================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export interface AreaFormData {
  name: string;
  description: string;
  status: string;
  color: string;
}

interface Props {
  mode: 'create' | 'edit';
  initial: AreaFormData;
  /** Corners of the polygon drawn on the canvas; 0 when none is drawn. */
  drawnVertices: number;
  onSave: (form: AreaFormData) => void;
  onCancel: () => void;
  saving: boolean;
  error: string | null;
}

const STATUSES = ['planned', 'active', 'retired'] as const;

export function AreaModal({ mode, initial, drawnVertices, onSave, onCancel, saving, error }: Props) {
  const { t } = useTranslation();
  const [form, setForm] = useState<AreaFormData>(initial);
  const set = (key: keyof AreaFormData, value: string) => setForm(f => ({ ...f, [key]: value }));
  const title = t(mode === 'create' ? 'ui.coverageZoneMap.newAreaTitle' : 'ui.coverageZoneMap.editAreaTitle');

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={title}>
      <form style={modal} onSubmit={e => { e.preventDefault(); onSave(form); }}>
        <h3 style={{ margin: '0 0 1rem', fontSize: '1rem' }}>{title}</h3>
        {error && <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.82rem', margin: '0 0 0.75rem' }}>{error}</p>}

        <label style={label} htmlFor="area-name">{t('ui.coverageZoneMap.areaName')}</label>
        <input id="area-name" style={input} value={form.name} maxLength={150} required onChange={e => set('name', e.target.value)} />

        <label style={label} htmlFor="area-status">{t('ui.coverageZoneMap.areaStatus')}</label>
        <select id="area-status" style={input} value={form.status} onChange={e => set('status', e.target.value)}>
          {STATUSES.map(s => <option key={s} value={s}>{t(`ui.coverageZoneMap.areaStatuses.${s}`)}</option>)}
        </select>

        <label style={label} htmlFor="area-color">{t('ui.coverageZoneMap.areaColor')}</label>
        <input id="area-color" type="color" style={{ width: 48, height: 30, padding: 1 }} value={form.color} onChange={e => set('color', e.target.value)} />

        <label style={label} htmlFor="area-description">{t('ui.coverageZoneMap.areaDescription')}</label>
        <textarea id="area-description" style={{ ...input, resize: 'vertical', height: 56 }} value={form.description} maxLength={5000}
          onChange={e => set('description', e.target.value)} />

        <p style={{ margin: '0.75rem 0 0', fontSize: '0.8rem', color: drawnVertices ? 'var(--success)' : 'var(--text-muted)' }}>
          {drawnVertices
            ? t('ui.coverageZoneMap.areaBoundaryDrawn', { count: drawnVertices })
            : t(mode === 'create' ? 'ui.coverageZoneMap.areaBoundaryNeeded' : 'ui.coverageZoneMap.areaBoundaryKept')}
        </p>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: '1.25rem' }}>
          <button type="button" style={btn} onClick={onCancel} disabled={saving}>{t('ui.coverageZoneMap.cancel')}</button>
          <button type="submit" style={{ ...btn, background: 'var(--accent)', color: '#fff', border: 'none' }} disabled={saving}>
            {t(saving ? 'ui.coverageZoneMap.areaSaving' : 'ui.coverageZoneMap.areaSave')}
          </button>
        </div>
      </form>
    </div>
  );
}

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
};
const modal: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 10, padding: '1.5rem', width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column',
};
const label: React.CSSProperties = { fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-secondary)', margin: '0.6rem 0 0.2rem' };
const input: React.CSSProperties = {
  padding: '6px 8px', border: '1px solid var(--border-strong)', borderRadius: 6, fontSize: '0.85rem', background: 'var(--bg-card)', color: 'var(--text-primary)',
};
const btn: React.CSSProperties = {
  padding: '6px 14px', borderRadius: 6, border: '1px solid var(--border-strong)', background: 'var(--bg-card)', color: 'var(--text-primary)', cursor: 'pointer', fontSize: '0.82rem',
};
