// =============================================================================
// VigaBSS 5.0 — Email verification warning
// =============================================================================
// One entry under the top bar's warning icon, for ANY signed-in user (no
// permission gate: this is about their own address) while their
// email_verified_at is null. It stays until the address is verified.
//
// Resend uses authedFetch (not the typed `api` client) to match AuthContext's
// own networking convention for auth-adjacent calls, and because it already
// carries the Bearer/cookie + CSRF + silent-refresh-on-401 handling this POST
// needs.
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { authedFetch } from '@/api/client';

// ---------------------------------------------------------------------------
// Cooldown durations
// ---------------------------------------------------------------------------

// UX-only local cooldowns — never a security control. The server-side
// verifyEmailResendLimiter (5/window, see src/middleware/rateLimit.js) is the
// real limit; a tampered/bypassed frontend cannot exceed it.
const RESEND_COOLDOWN_MS = 30_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;

type SendState = 'idle' | 'sending' | 'sent' | 'rateLimited' | 'error';

interface ResendResponseBody {
  message?: string;
  alreadyVerified?: boolean;
  error?: { code?: string; message?: string };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function EmailVerificationWarning() {
  const { user, refresh } = useAuth();
  const { t } = useTranslation();
  const [sendState, setSendState] = useState<SendState>('idle');
  const [cooldown, setCooldown] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
    },
    [],
  );

  if (!user || user.email_verified_at) return null;

  const startCooldown = (ms: number) => {
    setCooldown(true);
    if (cooldownTimer.current) clearTimeout(cooldownTimer.current);
    cooldownTimer.current = setTimeout(() => setCooldown(false), ms);
  };

  const handleResend = async () => {
    setSendState('sending');
    setErrorMsg('');
    try {
      const res = await authedFetch('/api/v1/auth/verify-email/resend', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as ResendResponseBody;

      if (res.status === 429) {
        setErrorMsg(body.error?.message || t('emailVerify.rateLimited'));
        setSendState('rateLimited');
        startCooldown(RATE_LIMIT_COOLDOWN_MS);
        return;
      }
      if (!res.ok) {
        setSendState('error');
        setErrorMsg(t('emailVerify.sendFailed'));
        return;
      }
      if (body.alreadyVerified) {
        // Verified in another tab/request since we last checked — refresh the
        // profile so this warning goes away on the next render.
        await refresh();
        return;
      }
      setSendState('sent');
      startCooldown(RESEND_COOLDOWN_MS);
    } catch {
      setSendState('error');
      setErrorMsg(t('emailVerify.sendFailed'));
    }
  };

  const handleAlreadyVerified = () => {
    void refresh();
  };

  const busy = sendState === 'sending';

  return (
    <li className="warning-item warning-item--warning">
      <span className="warning-item__text" role="status">
        {sendState === 'sent' ? t('emailVerify.sentConfirm') : t('emailVerify.banner')}
      </span>
      {errorMsg && (sendState === 'rateLimited' || sendState === 'error') && (
        <span className="warning-item__error" role="alert">{errorMsg}</span>
      )}
      <div className="warning-item__actions">
        <button type="button" className="warning-item__action" disabled={busy || cooldown} onClick={handleResend}>
          {busy ? t('emailVerify.sending') : t('emailVerify.resend')}
        </button>
        <button type="button" className="warning-item__action" onClick={handleAlreadyVerified}>
          {t('emailVerify.alreadyDone')}
        </button>
      </div>
    </li>
  );
}
