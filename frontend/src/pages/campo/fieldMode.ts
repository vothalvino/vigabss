// =============================================================================
// Field mode — opening on a phone, and installing to the home screen
// =============================================================================

import { useEffect, useState } from 'react';

const FULL_SITE_KEY = 'campo.fullSite';
const PHONE_QUERY = '(max-width: 768px)';

/** The person chose "Full site": stay on the console for the rest of this browser session. */
export function chooseFullSite(): void {
  try { sessionStorage.setItem(FULL_SITE_KEY, '1'); } catch { /* private mode: the choice lasts one page */ }
}

/** True on a phone-sized screen, unless the person asked for the full site. */
export function opensInFieldMode(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  let fullSite = false;
  try { fullSite = sessionStorage.getItem(FULL_SITE_KEY) === '1'; } catch { /* treat as not chosen */ }
  return !fullSite && window.matchMedia(PHONE_QUERY).matches;
}

/**
 * While field mode is open the page offers its own home-screen manifest
 * (start at /campo); the page's usual one, for the client portal, is put back
 * on leaving.
 */
export function useFieldManifest(): void {
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return undefined;
    const before = link.getAttribute('href');
    link.setAttribute('href', '/campo.webmanifest');
    return () => { if (before) link.setAttribute('href', before); };
  }, []);
}

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * The browser's "add to home screen" offer. `install` is null until the
 * browser makes the offer (Chrome on Android) and after it is used.
 * `installed` is true when the page already runs from the home screen.
 */
export function useInstallOffer(): { install: (() => void) | null; installed: boolean } {
  const [offer, setOffer] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(() => (
    typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches
  ));
  useEffect(() => {
    const onOffer = (e: Event) => { e.preventDefault(); setOffer(e as InstallPromptEvent); };
    const onInstalled = () => { setInstalled(true); setOffer(null); };
    window.addEventListener('beforeinstallprompt', onOffer);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onOffer);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  return {
    installed,
    install: offer ? () => { void offer.prompt(); void offer.userChoice.finally(() => setOffer(null)); } : null,
  };
}
