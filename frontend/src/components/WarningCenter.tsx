// =============================================================================
// VigaBSS 5.0 — Warnings (topbar)
// =============================================================================
// One icon with a count in the top bar of every staff page, in place of the
// strips that used to push the page down. Pressing it lists the warnings, each
// with what fixes it. A warning cannot be dismissed: it goes away once the
// problem behind it is solved. Nothing renders when there are none.
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { useAdminIpAllowlistWarnings } from './adminIpAllowlistWarning';
import { useCashierWarnings } from './cashierWarnings';
import { EmailVerificationWarning } from './EmailVerificationWarning';
import { useManualSpeedTestWarnings } from './manualSpeedTestWarnings';
import { useClosablePanel } from './useClosablePanel';
import type { WarningLevel } from './warningTypes';
import './WarningCenter.css';

const LEVELS: WarningLevel[] = ['urgent', 'warning', 'info'];

export function WarningCenter() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  useClosablePanel(open, setOpen, rootRef, buttonRef);

  const cashier = useCashierWarnings();
  const allowlist = useAdminIpAllowlistWarnings();
  const manualSpeed = useManualSpeedTestWarnings();
  const emailUnverified = Boolean(user) && !user?.email_verified_at;

  const warnings = [...cashier, ...manualSpeed, ...allowlist]
    .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));
  const count = warnings.length + (emailUnverified ? 1 : 0);
  const levels: WarningLevel[] = [...warnings.map(w => w.level), ...(emailUnverified ? ['warning' as const] : [])];
  const worst = LEVELS.find(level => levels.includes(level)) ?? 'info';

  // Solved while the list was open: the next warning must not pop it open.
  useEffect(() => {
    if (count === 0) setOpen(false);
  }, [count]);

  if (count === 0) return null;

  return (
    <div ref={rootRef} className="notif-bell-root">
      <button
        ref={buttonRef}
        type="button"
        className={`notif-bell-btn warning-btn warning-btn--${worst}`}
        aria-label={t(worst === 'urgent' ? 'warnings.buttonUrgent' : 'warnings.button', { count })}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(v => !v)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 4 2.8 19.5h18.4L12 4Z" />
          <path d="M12 10v4.5" />
          <path d="M12 17.2v.1" />
        </svg>
        <span className="notif-badge">{count}</span>
      </button>

      {/* Hidden rather than unmounted, so "email sent" and its waiting time
          are still there when the list is opened again. */}
      <div className="notif-panel" role="dialog" aria-label={t('warnings.title')} hidden={!open}>
        <div className="notif-panel-head">
          <span className="notif-panel-title">{t('warnings.title')}</span>
          <button
            type="button"
            className="notif-close"
            onClick={() => { setOpen(false); buttonRef.current?.focus(); }}
            aria-label={t('common.close')}
          >
            <span aria-hidden="true">&#x2715;</span>
          </button>
        </div>
        <ul className="warning-list">
          {warnings.map(w => (
            <li key={w.id} className={`warning-item warning-item--${w.level}`} data-testid={`warning-${w.id}`}>
              {w.title && <strong>{w.title}</strong>}
              <span className="warning-item__text">{w.text}</span>
              {w.action && (
                <div className="warning-item__actions">
                  <Link to={w.action.to} className="warning-item__action" onClick={() => setOpen(false)}>{w.action.label}</Link>
                </div>
              )}
            </li>
          ))}
          {emailUnverified && <EmailVerificationWarning />}
        </ul>
      </div>
    </div>
  );
}
