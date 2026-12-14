// =============================================================================
// Field mode (/campo) — layout
// =============================================================================
// The staff console on a phone: a technician's own visits on a few screens
// with big buttons, reached with the same login. It reuses the phone styles of
// the reseller app (punto.css): a bottom tab bar on narrow screens, a tab row
// under the header from 768px. There is no offline mode: while the phone has
// no connection a banner says so, and a save that does not reach the server
// is reported as not saved.
// =============================================================================

import { Suspense, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { LoadingState } from '@/components/FetchStates';
import { ConnectionBanner } from './campoUi';
import { chooseFullSite, useFieldManifest, useInstallOffer } from './fieldMode';
import '../punto/punto.css';
import './campo.css';

const ICONS = {
  jobs: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3" />
    </>
  ),
  equipment: (
    <>
      <path d="M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3" />
      <path d="M8 9v6M11 9v6M14 9v6M16.5 9v6" />
    </>
  ),
  clients: (
    <>
      <circle cx="10" cy="8" r="3.5" />
      <path d="M3.5 20a6.5 6.5 0 0 1 13 0M16.5 11.5l4 4M17 15.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
    </>
  ),
} satisfies Record<string, ReactNode>;

function TabIcon({ name }: { name: keyof typeof ICONS }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

const TABS = [
  { to: '/campo', end: true, icon: 'jobs', labelKey: 'campo.nav.jobs', permission: 'work_orders.view' },
  { to: '/campo/equipo', end: false, icon: 'equipment', labelKey: 'campo.nav.equipment', permission: 'assets.scan' },
  { to: '/campo/clientes', end: false, icon: 'clients', labelKey: 'campo.nav.clients', permission: 'clients.view' },
] as const;

function NoAccess() {
  const { t } = useTranslation();
  return (
    <section className="punto-card" role="alert" aria-labelledby="campo-no-access">
      <h1 id="campo-no-access" style={{ margin: '0 0 8px', fontSize: '1.1rem' }}>{t('campo.access.title')}</h1>
      <p style={{ margin: 0, color: 'var(--text-secondary)' }}>{t('campo.access.body')}</p>
    </section>
  );
}

export function CampoLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const tabs = TABS.filter(tab => can(user, tab.permission));
  const { install, installed } = useInstallOffer();
  useFieldManifest();
  // Who is signed in: the name, else the email. Only an account with neither
  // falls back to the title, and then the line below does not repeat it.
  const who = user?.name?.trim() || user?.email || t('campo.layout.title');

  async function signOut() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="punto-shell">
      <header className="punto-header">
        <div className="punto-header-row">
          <span className="punto-header-name">{who}</span>
          <button type="button" className="punto-btn-secondary punto-header-signout" onClick={() => { void signOut(); }}>
            {t('campo.layout.signOut')}
          </button>
        </div>
        <div className="punto-header-row">
          <span className="punto-header-sub">{who === t('campo.layout.subtitle') ? '' : t('campo.layout.subtitle')}</span>
          <Link to="/" className="punto-header-link" onClick={chooseFullSite}>{t('campo.layout.fullSite')}</Link>
          <LanguageSwitcher style={{ maxWidth: 120, fontSize: '0.78rem', padding: '2px 4px' }} />
        </div>
      </header>
      <ConnectionBanner />

      {tabs.length > 1 && (
        <nav className="punto-tabs punto-no-print" aria-label={t('campo.layout.navLabel')}>
          {tabs.map(tab => (
            <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `punto-tab${isActive ? ' active' : ''}`}>
              <TabIcon name={tab.icon} />
              <span>{t(tab.labelKey)}</span>
            </NavLink>
          ))}
        </nav>
      )}

      <main className="punto-main">
        {install && !installed && (
          <div className="punto-card punto-no-print" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.9rem' }}>{t('campo.install.hint')}</span>
            <button type="button" className="punto-btn-secondary" onClick={install}>{t('campo.install.button')}</button>
          </div>
        )}
        {tabs.length > 0 ? (
          <Suspense fallback={<LoadingState />}>
            <Outlet />
          </Suspense>
        ) : <NoAccess />}
      </main>
    </div>
  );
}
