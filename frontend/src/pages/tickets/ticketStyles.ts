// Inline styles shared by the ticket page and its panels.
import type { CSSProperties } from 'react';

export const btnPrimary: CSSProperties = {
  background: 'var(--accent)', color: '#fff', border: 'none',
  padding: '7px 16px', borderRadius: 6, cursor: 'pointer',
  fontSize: '0.85rem', fontWeight: 600,
};
export const btnSecondary: CSSProperties = {
  background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border-strong)',
  padding: '6px 14px', borderRadius: 6, cursor: 'pointer', fontSize: '0.85rem',
  width: '100%', textAlign: 'left' as const,
};
export const card: CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 10, padding: '1.25rem',
  boxShadow: '0 0 0 1px var(--border)',
};
export const cardTitle: CSSProperties = {
  margin: '0 0 1rem', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)',
};
export const labelStyle: CSSProperties = {
  display: 'block', fontSize: '0.78rem', fontWeight: 600,
  color: 'var(--text-secondary)', marginBottom: 3, marginTop: 10,
};
export const inputStyle: CSSProperties = {
  width: '100%', padding: '7px 10px', border: '1px solid var(--input-border)',
  borderRadius: 6, fontSize: '0.85rem', boxSizing: 'border-box',
};
export const errStyle: CSSProperties = {
  background: 'var(--danger-soft)', color: 'var(--danger)',
  padding: '8px 12px', borderRadius: 6, fontSize: '0.83rem', marginBottom: 8,
};
export const commentActionBtn: CSSProperties = {
  background: 'var(--bg-subtle)', color: 'var(--text-secondary)', border: '1px solid var(--border-strong)',
  padding: '3px 10px', borderRadius: 6, cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600,
};
export const commentDeleteBtn: CSSProperties = {
  background: 'var(--danger-soft)', color: 'var(--danger)', border: '1px solid var(--danger-border)',
  padding: '3px 10px', borderRadius: 6, cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600,
};
