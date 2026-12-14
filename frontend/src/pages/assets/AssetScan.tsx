// =============================================================================
// Find an asset by its code: typed, read by a handheld scanner (which types
// and presses Enter), or read with the camera where the browser can
// =============================================================================
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch, ApiRequestError } from '@/api/apiFetch';
import { barcodeDetector } from '@/components/SerialScanInput';
import { styles } from '../crudStyles';
import { sty, Modal } from '../settings/shared';
import type { Asset } from './shared';

const FORMATS = ['qr_code', 'code_128', 'code_39', 'ean_13'];

export function AssetScan({ onFound, onClose }: { onFound: (asset: Asset) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.scan.${key}`, opts);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [camera, setCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const Detector = useMemo(barcodeDetector, []);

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
  const lookRef = useRef(look);
  useEffect(() => { lookRef.current = look; });

  useEffect(() => {
    if (!camera || !Detector) return undefined;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    (async () => {
      try {
        const supported = Detector.getSupportedFormats ? await Detector.getSupportedFormats() : FORMATS;
        const detector = new Detector({ formats: FORMATS.filter(f => supported.includes(f)) });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        const video = videoRef.current;
        if (stopped || !video) { stream.getTracks().forEach(track => track.stop()); return; }
        video.srcObject = stream;
        await video.play();
        const tick = async () => {
          if (stopped) return;
          const codes = await detector.detect(video).catch(() => []);
          const raw = codes.map(c => c.rawValue ?? '').find(v => v.trim());
          if (raw) { setCamera(false); setCode(raw.trim()); void lookRef.current(raw); return; }
          timer = window.setTimeout(() => { void tick(); }, 250);
        };
        void tick();
      } catch {
        if (!stopped) { setError(t('serialScan.cameraError')); setCamera(false); }
      }
    })();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [camera, Detector, t]);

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
          {Detector && (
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
