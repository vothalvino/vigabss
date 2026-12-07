// Labels for clients: the coloured chips, and the window where a client's
// labels are ticked and the organization's labels are made, renamed, recoloured
// and deleted.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { styles, modalStyles } from '@/pages/crudStyles';

export interface ClientLabel { id: number; name: string; color: string; clients?: number }

/** Black or white, whichever reads better on the colour. */
function inkOn(color: string): string {
  const n = parseInt(color.slice(1), 16);
  const light = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return light > 0.6 ? '#111827' : '#ffffff';
}

export function LabelChips({ labels }: { labels: ClientLabel[] }) {
  if (!labels.length) return null;
  return (
    <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap', verticalAlign: 'middle' }}>
      {labels.map(l => (
        <span key={l.id} style={{ background: l.color, color: inkOn(l.color), borderRadius: 999, padding: '1px 8px', fontSize: '0.72rem', fontWeight: 600, whiteSpace: 'nowrap' }}>{l.name}</span>
      ))}
    </span>
  );
}

export const fetchClientLabels = () => apiFetch<{ data: ClientLabel[] }>('/client-labels').then(r => r.data ?? []);

/** The labels of one client, with an Edit button for those who may change them. */
export function ClientLabelsBar({ clientId, canEdit }: { clientId: number; canEdit: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data: labels = [] } = useQuery({
    queryKey: ['client-labels', 'client', clientId],
    queryFn: () => apiFetch<{ data: ClientLabel[] }>(`/clients/${clientId}/labels`).then(r => r.data ?? []).catch(() => []),
  });
  if (!canEdit && labels.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 6 }}>
      <LabelChips labels={labels} />
      {canEdit && <button type="button" style={{ ...styles.actionBtn, fontSize: '0.78rem' }} onClick={() => setOpen(true)}>{labels.length ? t('clientLabels.edit') : t('clientLabels.add')}</button>}
      {open && <ClientLabelsModal clientId={clientId} current={labels} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ClientLabelsModal({ clientId, current, onClose }: { clientId: number; current: ClientLabel[]; onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: all = [], isLoading } = useQuery({ queryKey: ['client-labels'], queryFn: fetchClientLabels });
  const [ticked, setTicked] = useState<Set<number>>(() => new Set(current.map(l => l.id)));
  const [draft, setDraft] = useState({ name: '', color: '#2563eb' });
  const [editing, setEditing] = useState<ClientLabel | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['client-labels'] }),
    queryClient.invalidateQueries({ queryKey: ['clients'] }),
  ]);
  async function run(work: () => Promise<unknown>) {
    setBusy(true); setError('');
    try { await work(); await refresh(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }
  const toggle = (id: number) => setTicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const create = () => run(async () => {
    const res = await apiFetch<{ data: ClientLabel }>('/client-labels', { method: 'POST', body: JSON.stringify({ name: draft.name.trim(), color: draft.color }) });
    setTicked(prev => new Set(prev).add(res.data.id));
    setDraft({ name: '', color: draft.color });
  });
  const saveEdit = () => run(async () => {
    if (!editing) return;
    await apiFetch(`/client-labels/${editing.id}`, { method: 'PUT', body: JSON.stringify({ name: editing.name.trim(), color: editing.color }) });
    setEditing(null);
  });
  const remove = (id: number) => run(async () => {
    await apiFetch(`/client-labels/${id}`, { method: 'DELETE' });
    setTicked(prev => { const next = new Set(prev); next.delete(id); return next; });
    setConfirmDelete(null);
  });
  const save = () => run(async () => {
    await apiFetch(`/clients/${clientId}/labels`, { method: 'PUT', body: JSON.stringify({ label_ids: [...ticked].filter(id => all.some(l => l.id === id)) }) });
    onClose();
  });

  const colorInput: React.CSSProperties = { width: 36, height: 30, padding: 0, border: '1px solid var(--border)', borderRadius: 6, background: 'none' };
  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div style={{ ...modalStyles.panel, maxWidth: 480 }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('clientLabels.title')}>
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{t('clientLabels.title')}</h2>
          <button type="button" style={modalStyles.closeBtn} onClick={onClose} aria-label={t('clientLabels.close')}>✕</button>
        </div>
        <div style={modalStyles.form}>
          <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{t('clientLabels.help')}</p>
          {isLoading && <p style={styles.msg}>{t('clientLabels.loading')}</p>}
          {!isLoading && all.length === 0 && <p style={styles.msg}>{t('clientLabels.none')}</p>}
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 6, maxHeight: 280, overflowY: 'auto' }}>
            {all.map(l => (
              <li key={l.id} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {editing?.id === l.id ? (
                  <>
                    <input type="color" style={colorInput} aria-label={t('clientLabels.color')} value={editing.color} onChange={e => setEditing({ ...editing, color: e.target.value })} />
                    <input style={{ ...modalStyles.input, flex: 1 }} aria-label={t('clientLabels.name')} maxLength={40} value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} />
                    <button type="button" style={styles.actionBtn} disabled={busy || !editing.name.trim()} onClick={saveEdit}>{t('clientLabels.save')}</button>
                    <button type="button" style={styles.actionBtn} onClick={() => setEditing(null)}>{t('clientLabels.cancel')}</button>
                  </>
                ) : confirmDelete === l.id ? (
                  <>
                    <span style={{ flex: 1, fontSize: '0.85rem' }}>{t('clientLabels.deleteConfirm', { name: l.name, count: l.clients ?? 0 })}</span>
                    <button type="button" style={{ ...styles.actionBtn, color: 'var(--danger)' }} disabled={busy} onClick={() => remove(l.id)}>{t('clientLabels.delete')}</button>
                    <button type="button" style={styles.actionBtn} onClick={() => setConfirmDelete(null)}>{t('clientLabels.cancel')}</button>
                  </>
                ) : (
                  <>
                    <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1, cursor: 'pointer' }}>
                      <input type="checkbox" checked={ticked.has(l.id)} onChange={() => toggle(l.id)} />
                      <LabelChips labels={[l]} />
                    </label>
                    <button type="button" style={styles.actionBtn} onClick={() => setEditing(l)}>{t('clientLabels.rename')}</button>
                    <button type="button" style={{ ...styles.actionBtn, color: 'var(--danger)' }} onClick={() => setConfirmDelete(l.id)}>{t('clientLabels.delete')}</button>
                  </>
                )}
              </li>
            ))}
          </ul>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
            <input type="color" style={colorInput} aria-label={t('clientLabels.newColor')} value={draft.color} onChange={e => setDraft({ ...draft, color: e.target.value })} />
            <input style={{ ...modalStyles.input, flex: 1 }} aria-label={t('clientLabels.newName')} placeholder={t('clientLabels.newName')} maxLength={40} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
            <button type="button" style={styles.btnSecondary} disabled={busy || !draft.name.trim()} onClick={create}>{t('clientLabels.create')}</button>
          </div>

          {error && <p style={modalStyles.error} role="alert">{error}</p>}
          <div style={modalStyles.actions}>
            <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('clientLabels.cancel')}</button>
            <button type="button" style={styles.btnPrimary} disabled={busy} onClick={save}>{t('clientLabels.saveClient')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
