// =============================================================================
// Read a barcode or QR code with the phone camera, where the browser can
// =============================================================================
// While `active`, the back camera plays into the given <video> and each frame
// is checked for a code; the first one read is handed to `onCode`. `supported`
// is false where the browser has no BarcodeDetector (the caller then offers
// typing only). The camera is released when `active` turns false or the
// component unmounts.
// =============================================================================

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { barcodeDetector } from './SerialScanInput';

const FORMATS = ['qr_code', 'code_128', 'code_39', 'ean_13'];

export function useCameraCode({ videoRef, active, onCode, onError }: {
  videoRef: RefObject<HTMLVideoElement | null>;
  active: boolean;
  onCode: (code: string) => void;
  onError: () => void;
}): { supported: boolean } {
  const Detector = useMemo(barcodeDetector, []);
  const handlers = useRef({ onCode, onError });
  useEffect(() => { handlers.current = { onCode, onError }; });

  useEffect(() => {
    if (!active || !Detector) return undefined;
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
          if (raw) { handlers.current.onCode(raw.trim()); return; }
          timer = window.setTimeout(() => { void tick(); }, 250);
        };
        void tick();
      } catch {
        if (!stopped) handlers.current.onError();
      }
    })();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [active, Detector, videoRef]);

  return { supported: Boolean(Detector) };
}
