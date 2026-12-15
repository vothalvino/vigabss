// The clients a win-back campaign goes to, and its Send button. The list
// starts as the campaign's group, every client ticked; untick anyone, add any
// client by search, save, send. Who actually receives the message is decided
// by the server's message queue (marketing consent, do-not-disturb, a
// destination on file); the marks here are a preview of that.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { formatDateTime } from '@/lib/dates';
import { ClientPicker } from '@/components/ClientPicker';
import { overlay, modalBox, errorBox, submitBtn, cancelBtn } from '@/components/ClientFormModal';

interface Recipient {
  client_id: number; name: string; email: string | null; phone: string | null;
  can_contact: boolean | null; contacted_at: string | null; returned: boolean;
}
interface RecipientsData {
  saved: boolean; channel: string | null; recipients: Recipient[];
  counts: { chosen: number; can_contact: number; contacted: number; returned: number };
}
interface SendResult { queued: number; chosen: number; channel: string }

export function WinbackRecipientsModal({ campaign, canEdit, canSend, onClose }: {
  campaign: { id: number; name: string }; canEdit: boolean; canSend: boolean; onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const key = ['winback-recipients', campaign.id];
  const { data, isLoading, error: loadError } = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<{ data: RecipientsData }>(`/winback-campaigns/${campaign.id}/recipients`).then(r => r.data),
  });
  const [rows, setRows] = useState<Recipient[]>([]);
  const [ticked, setTicked] = useState<Set<number>>(new Set());
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [sent, setSent] = useState<SendResult | null>(null);
  const [pickerKey, setPickerKey] = useState(0);

  useEffect(() => {
    if (!data) return;
    setRows(data.recipients);
    setTicked(new Set(data.recipients.map(r => r.client_id)));
    setDirty(false);
  }, [data]);

  const toggle = (id: number) => { setDirty(true); setTicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; }); };
  function add(id: number, name: string) {
    if (!id) return;
    if (!rows.some(r => r.client_id === id)) {
      setRows(prev => [...prev, { client_id: id, name, email: null, phone: null, can_contact: null, contacted_at: null, returned: false }]);
    }
    setTicked(prev => new Set(prev).add(id));
    setDirty(true);
    setPickerKey(k => k + 1);
  }

  async function run(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  }
  const saveList = () => apiFetch<{ data: RecipientsData }>(`/winback-campaigns/${campaign.id}/recipients`, { method: 'PUT', body: JSON.stringify({ client_ids: [...ticked] }) });
  const save = () => run(async () => { await saveList(); await queryClient.invalidateQueries({ queryKey: key }); });
  const send = () => run(async () => {
    // What is sent is what is on screen: an unsaved choice is saved first.
    if (dirty || !data?.saved) await saveList();
    const res = await apiFetch<{ data: SendResult }>(`/winback-campaigns/${campaign.id}/send`, { method: 'POST' });
    setSent(res.data);
    setConfirming(false);
    await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: ['winback-campaigns'] })]);
  });

  const pending = rows.filter(r => ticked.has(r.client_id) && !r.contacted_at).length;
  const cell: React.CSSProperties = { padding: '6px' };
  const small: React.CSSProperties = { fontSize: '0.8rem', color: 'var(--text-secondary)' };
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('winback.title', { name: campaign.name })}>
      <div style={{ ...modalBox, width: 680, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{t('winback.title', { name: campaign.name })}</h3>
        <p style={{ ...small, margin: '0 0 0.75rem' }}>{t('winback.help')}</p>
        {isLoading && <p>{t('winback.loading')}</p>}
        {loadError && <div style={errorBox}>{(loadError as Error).message}</div>}
        {data && (
          <>
            <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>
              {t('winback.counts', { chosen: ticked.size, contacted: data.counts.contacted, returned: data.counts.returned })}
            </p>
            {!data.channel && <p style={{ ...small, color: 'var(--warning)' }}>{t('winback.noMessage')}</p>}
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.82rem' }}>
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-strong)' }}>
                  <th style={cell}><span style={{ position: 'absolute', left: -9999 }}>{t('winback.include')}</span></th>
                  <th style={cell}>{t('winback.client')}</th>
                  <th style={cell}>{t('winback.contact')}</th>
                  <th style={cell}>{t('winback.state')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={4} style={{ ...cell, ...small }}>{t('winback.empty')}</td></tr>}
                {rows.map(r => (
                  <tr key={r.client_id} style={{ borderBottom: '1px solid var(--border)' }}>
                    <td style={cell}>
                      <input type="checkbox" checked={ticked.has(r.client_id)} disabled={!canEdit} onChange={() => toggle(r.client_id)} aria-label={t('winback.includeNamed', { name: r.name })} />
                    </td>
                    <td style={cell}>{r.name} <span style={small}>#{r.client_id}</span></td>
                    <td style={cell}>{r.email ?? r.phone ?? '—'}</td>
                    <td style={cell}>
                      {r.returned ? <strong style={{ color: 'var(--success)' }}>{t('winback.returned')}</strong>
                        : r.contacted_at ? t('winback.contacted', { date: formatDateTime(r.contacted_at) })
                          : r.can_contact === false ? <span style={{ color: 'var(--warning)' }}>{t('winback.cannotContact')}</span>
                            : <span style={small}>{t('winback.notYet')}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {canEdit && (
              <div style={{ marginTop: '0.75rem' }}>
                <ClientPicker key={pickerKey} label={t('winback.addClient')} value="" required={false} onChange={add} />
              </div>
            )}
          </>
        )}

        {sent && <p role="status" style={{ margin: '0.75rem 0 0', fontSize: '0.85rem', color: 'var(--success)' }}>{t('winback.sent', { queued: sent.queued, skipped: Math.max(0, pending - sent.queued) })}</p>}
        {error && <div style={{ ...errorBox, marginTop: '0.75rem' }} role="alert">{error}</div>}

        {confirming ? (
          <div style={{ marginTop: '1rem', padding: '0.6rem 0.8rem', border: '1px solid var(--border-strong)', borderRadius: 8 }}>
            <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>{t('winback.confirm', { count: pending })}</p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button type="button" style={cancelBtn} disabled={busy} onClick={() => setConfirming(false)}>{t('winback.cancel')}</button>
              <button type="button" style={submitBtn} disabled={busy} onClick={send}>{t('winback.sendNow')}</button>
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: '1rem' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('winback.close')}</button>
            {canEdit && <button type="button" style={cancelBtn} disabled={busy || !dirty} onClick={save}>{t('winback.saveList')}</button>}
            {canSend && <button type="button" style={submitBtn} disabled={busy || !data?.channel || pending === 0} onClick={() => { setSent(null); setConfirming(true); }}>{t('winback.send')}</button>}
          </div>
        )}
      </div>
    </div>
  );
}
