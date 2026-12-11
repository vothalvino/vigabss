// =============================================================================
// VigaBSS 5.0 — Reports: the styles and small pieces its tabs share
// =============================================================================
// Used by the Reports page and by the CRT statistical reports page, which was
// a tab of Reports before it took over the page of its own.
// =============================================================================

import type { CSSProperties } from 'react';

export function currency(n: number, code = 'MXN') {
  return new Intl.NumberFormat('es-MX', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(n);
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={e => e.stopPropagation()}>
        <div style={styles.modalHeader}>
          <h3 style={{ margin: 0, fontSize: '1rem' }}>{title}</h3>
          <button onClick={onClose} style={styles.closeBtn}>✕</button>
        </div>
        <div style={styles.modalBody}>{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Field helper
// ---------------------------------------------------------------------------

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: 600 }}>{label}</span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export const styles = {
  page: {
    padding: '1.5rem',
    fontFamily: 'var(--font-sans)',
    maxWidth: 1000,
  } as CSSProperties,
  pageTitle: {
    margin: '0 0 1rem',
    fontSize: '1.4rem',
    fontWeight: 700,
  } as CSSProperties,
  tabs: {
    display: 'flex',
    gap: 4,
    borderBottom: '2px solid var(--border)',
    marginBottom: 20,
  } as CSSProperties,
  tabBtn: {
    padding: '8px 18px',
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    fontSize: '0.9rem',
    color: 'var(--text-muted)',
    borderRadius: '4px 4px 0 0',
    transition: 'background 0.1s',
  } as CSSProperties,
  tabBtnActive: {
    background: 'var(--bg-card)',
    color: 'var(--accent)',
    fontWeight: 600,
    borderBottom: '2px solid var(--accent)',
    marginBottom: -2,
  } as CSSProperties,
  tabContent: {
    background: 'var(--bg-card)',
    borderRadius: 8,
    padding: '1.25rem',
    boxShadow: '0 0 0 1px var(--border)',
  } as CSSProperties,
  filterRow: {
    display: 'flex',
    gap: 10,
    alignItems: 'center',
    marginBottom: 16,
    flexWrap: 'wrap' as const,
  } as CSSProperties,
  label: {
    fontSize: '0.85rem',
    color: 'var(--text-muted)',
    fontWeight: 600,
  } as CSSProperties,
  input: {
    padding: '6px 10px',
    border: '1px solid var(--input-border)',
    borderRadius: 4,
    fontSize: '0.9rem',
    fontFamily: 'var(--font-sans)',
  } as CSSProperties,
  btn: {
    padding: '6px 14px',
    background: 'var(--bg-subtle)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
    fontSize: '0.9rem',
  } as CSSProperties,
  btnPrimary: {
    padding: '7px 16px',
    background: 'var(--accent)',
    color: '#fff',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
    fontSize: '0.9rem',
    fontWeight: 600,
  } as CSSProperties,
  btnSm: {
    padding: '5px 12px',
    background: 'var(--bg-subtle)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
    fontSize: '0.85rem',
  } as CSSProperties,
  exportError: {
    background: 'var(--danger-soft)',
    color: 'var(--danger)',
    padding: '8px 12px',
    borderRadius: 6,
    marginBottom: 12,
    fontSize: '0.85rem',
  } as CSSProperties,
  kpiRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
    gap: 12,
    marginBottom: 20,
  } as CSSProperties,
  kpiCard: {
    background: 'var(--bg-muted)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: '12px 14px',
  } as CSSProperties,
  sectionTitle: {
    margin: '16px 0 10px',
    fontSize: '0.9rem',
    fontWeight: 700,
    color: 'var(--text-secondary)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.05em',
  } as CSSProperties,
  table: {
    width: '100%',
    borderCollapse: 'collapse' as const,
    fontSize: '0.88rem',
  } as CSSProperties,
  th: {
    textAlign: 'left' as const,
    padding: '8px 10px',
    background: 'var(--bg-subtle)',
    borderBottom: '2px solid #e0e0e0',
    fontWeight: 600,
    color: 'var(--text-secondary)',
    fontSize: '0.82rem',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.04em',
    whiteSpace: 'nowrap' as const,
  } as CSSProperties,
  td: {
    padding: '8px 10px',
    borderBottom: '1px solid #f0f0f0',
    color: 'var(--text-secondary)',
    verticalAlign: 'middle' as const,
  } as CSSProperties,
  badge: {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 10,
    color: '#fff',
    fontSize: '0.75rem',
    fontWeight: 600,
  } as CSSProperties,
  muted: {
    color: 'var(--text-faint)',
    fontSize: '0.85rem',
  } as CSSProperties,
  error: {
    color: '#e74c3c',
    fontSize: '0.85rem',
    marginBottom: 8,
  } as CSSProperties,
  overlay: {
    position: 'fixed' as const,
    inset: 0,
    background: 'rgba(0,0,0,.4)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  } as CSSProperties,
  modal: {
    background: 'var(--bg-card)',
    borderRadius: 8,
    width: 560,
    maxWidth: '95vw',
    maxHeight: '85vh',
    display: 'flex',
    flexDirection: 'column' as const,
    boxShadow: '0 8px 32px rgba(0,0,0,.18)',
  } as CSSProperties,
  modalHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '14px 18px',
    borderBottom: '1px solid var(--border)',
  } as CSSProperties,
  modalBody: {
    padding: '16px 18px',
    overflowY: 'auto' as const,
    flex: 1,
  } as CSSProperties,
  closeBtn: {
    background: 'transparent',
    border: 'none',
    fontSize: '1rem',
    cursor: 'pointer',
    color: 'var(--text-faint)',
  } as CSSProperties,
};
