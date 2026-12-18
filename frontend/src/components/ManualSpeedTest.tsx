// =============================================================================
// VigaBSS 5.0 — an installation speed test typed in by hand
// =============================================================================
// The usual test is taken on the test line. When that cannot be done, the
// result can be typed in without it, with a reason and an optional screenshot.
// The service can still be activated; people who review speed tests are warned
// in the top bar until one of them approves or rejects it.
//
// Used by the contract's activation steps and by field mode (`field`).
// =============================================================================

import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import './ManualSpeedTest.css';

export type ManualReviewStatus = 'pending' | 'approved' | 'rejected';

/** What a recorded result says about how it was entered. */
export function ManualSpeedNote({ entryMethod, reviewStatus }: { entryMethod?: string | null; reviewStatus?: string | null }) {
  const { t } = useTranslation();
  if (entryMethod !== 'manual') return null;
  const status: ManualReviewStatus = reviewStatus === 'approved' || reviewStatus === 'rejected' ? reviewStatus : 'pending';
  return <p className={`manual-speed__note manual-speed__note--${status}`} data-testid="manual-speed-note">{t(`manualSpeedTest.note.${status}`)}</p>;
}

const positive = (value: string): number | null => {
  const n = Number(value);
  return value.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

export function ManualSpeedTest({ workOrderId, field = false, onSaved }: { workOrderId: number; field?: boolean; onSaved: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [down, setDown] = useState('');
  const [up, setUp] = useState('');
  const [latency, setLatency] = useState('');
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const primary = field ? 'punto-btn-primary' : 'btn btn-primary';
  const secondary = field ? 'punto-btn-secondary' : 'btn btn-secondary';
  const fieldClass = field ? 'punto-field' : 'manual-speed__field';

  if (!open) {
    return (
      <button type="button" className={secondary} data-testid="manual-speed-open" onClick={() => setOpen(true)}>
        {t('manualSpeedTest.open')}
      </button>
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const download = positive(down);
    const upload = positive(up);
    if (download === null || upload === null) { setError(t('manualSpeedTest.needBoth')); return; }
    if (reason.trim().length < 5) { setError(t('manualSpeedTest.needReason')); return; }
    const ms = positive(latency);
    setBusy(true); setError('');
    try {
      let attachmentId: number | null = null;
      if (file) {
        const form = new FormData();
        form.append('file', file);
        const saved = await apiFetch<{ data: { id: number } }>(`/work-orders/${workOrderId}/attachments`, { method: 'POST', body: form });
        attachmentId = saved.data.id;
      }
      await apiFetch(`/work-orders/${workOrderId}/commissioning-test/manual`, {
        method: 'POST',
        body: JSON.stringify({
          download_mbps: download,
          upload_mbps: upload,
          reason: reason.trim(),
          ...(ms !== null ? { latency_ms: ms } : {}),
          ...(attachmentId !== null ? { attachment_id: attachmentId } : {}),
        }),
      });
      setOpen(false);
      onSaved();
    } catch (err) {
      setError((err as Error).message || t('manualSpeedTest.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={e => { void submit(e); }} className="manual-speed" data-testid="manual-speed-form">
      <p className="manual-speed__hint">{t('manualSpeedTest.hint')}</p>
      <label className={fieldClass}>
        <span>{t('manualSpeedTest.download')}</span>
        <input type="number" inputMode="decimal" step="any" min="0" value={down} onChange={e => setDown(e.target.value)} />
      </label>
      <label className={fieldClass}>
        <span>{t('manualSpeedTest.upload')}</span>
        <input type="number" inputMode="decimal" step="any" min="0" value={up} onChange={e => setUp(e.target.value)} />
      </label>
      <label className={fieldClass}>
        <span>{t('manualSpeedTest.latency')}</span>
        <input type="number" inputMode="decimal" step="any" min="0" value={latency} onChange={e => setLatency(e.target.value)} />
      </label>
      <label className={fieldClass}>
        <span>{t('manualSpeedTest.reason')}</span>
        <textarea rows={2} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
      </label>
      <label className={fieldClass}>
        <span>{t('manualSpeedTest.screenshot')}</span>
        <input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0] ?? null)} />
      </label>
      {error && <p role="alert" className="manual-speed__error">{error}</p>}
      <div className="manual-speed__actions">
        <button type="submit" className={primary} disabled={busy}>{t(busy ? 'manualSpeedTest.saving' : 'manualSpeedTest.save')}</button>
        <button type="button" className={secondary} disabled={busy} onClick={() => { setOpen(false); setError(''); }}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}
