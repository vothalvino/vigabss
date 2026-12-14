// =============================================================================
// Find an asset by its code: typed, read by a handheld scanner (which types
// and presses Enter), or read with the camera where the browser can
// =============================================================================
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch, ApiRequestError } from '@/api/apiFetch';
import { useCameraCode } from '@/components/useCameraCode';
import { styles } from '../crudStyles';
import { sty, Modal } from '../settings/shared';
import type { Asset } from './shared';

export function AssetScan({ onFound, onClose }: { onFound: (asset: Asset) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.scan.${key}`, opts);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  async function look(raw: string) {
    const value = raw.trim();
    if (!value) { setError(tk('required')); return; }
    setBusy(true); setError('');
    try {
      const found = await apiFetch<{ data: Asset }>('/assets/scan', { method: 'POST', body: JSON.stringify({ barcode: value }) });
      onFound(found.data);
    } catch (err) {
      setError(err instanceof ApiRequestError && err.status === 404 ? tk('notFound', { code: value }) : (err as Error).message);
      setBusy(false);
    }
  }
  const { supported } = useCameraCode({
    videoRef,
    active: camera,
    onCode: (raw) => { setCamera(false); setCode(raw); void look(raw); },
    onError: () => { setError(t('serialScan.cameraError')); setCamera(false); },
  });

  return (
    <Modal title={tk('title')} onClose={onClose}>
      <form style={sty.form} onSubmit={(e: FormEvent) => { e.preventDefault(); void look(code); }}>
        <p style={{ ...sty.hint, margin: 0 }}>{tk('hint')}</p>
        <label style={sty.label}>{tk('code')}
          <input style={sty.input} value={code} maxLength={200} autoFocus autoComplete="off" spellCheck={false} onChange={e => setCode(e.target.value)} />
        </label>
        {camera && <video ref={videoRef} muted playsInline aria-label={t('serialScan.cameraLabel')} style={{ width: '100%', borderRadius: 6, background: '#000' }} />}
        {error && <p role="alert" style={sty.errorText}>{error}</p>}
        <div style={sty.modalFooter}>
          {supported && (
            <button type="button" style={styles.btnSecondary} onClick={() => { setError(''); setCamera(on => !on); }}>
              {camera ? t('serialScan.stop') : t('serialScan.scan')}
            </button>
          )}
          <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" style={styles.btnPrimary} disabled={busy}>{tk('find')}</button>
        </div>
      </form>
    </Modal>
  );
}
