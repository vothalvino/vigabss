// =============================================================================
// VigaBSS — Standby servers
// =============================================================================
// Admin page at /standby-servers, install operator only. A standby is a second
// server that keeps a live copy of this installation's database. This page
// adds one (which gives a one-time pairing code for the new server's
// installer), shows whether each standby is following and how far behind it
// is, and revokes one.
// =============================================================================

import { formatDateTime } from '@/lib/dates';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import type { components } from '@/api/schema';
import { styles } from './crudStyles';

type Standby = components['schemas']['StandbyServer'];

// The installer asks for the code; it is not part of the command, because a
// command line can be read by other accounts on that server.
const INSTALL_COMMAND = 'curl -fsSL https://raw.githubusercontent.com/vothalvino/vigabss/main/install.sh | sudo STANDBY=1 bash';
type Health = 'pending' | 'expired' | 'following' | 'notFollowing' | 'notConnected' | 'revoked';

async function fetchStandbys(): Promise<Standby[]> {
  const res = await api.GET('/standby-servers', {});
  if (res.error || !res.data) throw new Error('Failed to load standby servers');
  return res.data.data ?? [];
}

export function standbyHealth(s: Standby): Health {
  if (s.status === 'revoked') return 'revoked';
  if (s.status === 'pending') return s.pairing_expired ? 'expired' : 'pending';
  if (!s.connected) return 'notConnected';
  return s.following ? 'following' : 'notFollowing';
}

const HEALTH_COLORS: Record<Health, { bg: string; color: string }> = {
  following: { bg: 'var(--success-soft)', color: 'var(--success)' },
  notFollowing: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  notConnected: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  pending: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
  expired: { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
  revoked: { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
};

function errorMessage(failure: unknown): string | undefined {
  return (failure as { error?: { message?: string } } | undefined)?.error?.message;
}

export function StandbyServers() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const listQ = useQuery({ queryKey: ['standby-servers'], queryFn: fetchStandbys, refetchInterval: 15000 });
  // This server's version and whether it follows unreleased builds.
  const metaQ = useQuery({
    queryKey: ['standby-servers', 'meta'],
    queryFn: async () => {
      const res = await api.GET('/standby-servers', {});
      if (res.error || !res.data) throw new Error('load failed');
      return res.data.meta ?? null;
    },
  });
  // Providers that only accept registered IP addresses: a standby's address
  // has to be registered with them before it takes over.
  const restrictedQ = useQuery({
    queryKey: ['server-addresses', 'restricted'],
    queryFn: async () => {
      const res = await api.GET('/settings/server-addresses', {});
      if (res.error || !res.data) throw new Error('load failed');
      return res.data.data.restricted_providers ?? [];
    },
  });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState<{ name: string; value: string; minutes: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const becomeQ = useQuery({
    queryKey: ['standby-servers', 'become'],
    queryFn: async () => (await api.GET('/standby-servers/become-standby', {})).data?.data ?? null,
    refetchInterval: 15000,
  });
  const routersQ = useQuery({
    queryKey: ['standby-servers', 'routers'],
    queryFn: async () => (await api.GET('/standby-servers/routers', {})).data?.data ?? null,
  });
  type MoveResult = { id?: number; name?: string; outcome?: string };
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveResults, setMoveResults] = useState<MoveResult[] | null>(null);

  async function moveAll() {
    if (!window.confirm(t('standby.routersMoveConfirm'))) return;
    setMoveBusy(true);
    setMoveError(null);
    setMoveResults(null);
    const res = await api.POST('/standby-servers/routers/use-tunnel', {});
    setMoveBusy(false);
    if (res.error) {
      setMoveError((res.error as { error?: { message?: string } }).error?.message ?? t('standby.routersMoveFailed'));
      return;
    }
    setMoveResults(res.data?.data?.results ?? []);
    void queryClient.invalidateQueries({ queryKey: ['standby-servers', 'routers'] });
  }

  const [becomeCode, setBecomeCode] = useState('');
  const [becomePassword, setBecomePassword] = useState('');
  const [becomeName, setBecomeName] = useState('');
  const [becomeConfirm, setBecomeConfirm] = useState(false);
  const [becomeBusy, setBecomeBusy] = useState(false);
  const [becomeError, setBecomeError] = useState<string | null>(null);

  async function become(e: React.FormEvent) {
    e.preventDefault();
    setBecomeBusy(true);
    setBecomeError(null);
    const res = await api.POST('/standby-servers/become-standby', {
      body: { code: becomeCode.trim(), password: becomePassword, confirm: becomeConfirm, ...(becomeName.trim() ? { own_name: becomeName.trim() } : {}) },
    });
    setBecomeBusy(false);
    setBecomePassword('');
    if (res.error) {
      setBecomeError(errorMessage(res.error) || t('standby.becomeFailed'));
      return;
    }
    setBecomeCode('');
    setBecomeConfirm(false);
    void queryClient.invalidateQueries({ queryKey: ['standby-servers', 'become'] });
  }

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['standby-servers'] });

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    const res = await api.POST('/standby-servers', { body: { name: name.trim() } });
    setBusy(false);
    const created = res.data?.data;
    if (res.error || !created?.pairing_code) {
      setError(errorMessage(res.error) || t('standby.addFailed'));
      return;
    }
    setCode({ name: name.trim(), value: created.pairing_code, minutes: created.expires_in_minutes ?? 30 });
    setCopied(false);
    setName('');
    void refresh();
  }

  async function revoke(s: Standby) {
    if (!window.confirm(t('standby.revokeConfirm', { name: s.name }))) return;
    setError(null);
    const res = await api.DELETE('/standby-servers/{id}', { params: { path: { id: s.id as number } } });
    if (res.error) setError(errorMessage(res.error) || t('standby.revokeFailed'));
    void refresh();
  }

  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const rows = listQ.data ?? [];

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('standby.title')}</h1>
      </div>
      <p style={{ margin: '0 0 1rem', fontSize: '0.85rem', color: 'var(--text-secondary)', maxWidth: 760 }}>
        {t('standby.what')}
      </p>
      <p style={{ margin: '0 0 1rem', fontSize: '0.9rem' }}>{t('standby.switchWhere')}</p>
      {metaQ.data?.channel === 'main' && (
        <div role="alert" style={{ margin: '0 0 1rem', padding: '0.6rem 0.75rem', borderRadius: 6, border: '1px solid var(--danger)', background: 'var(--danger-soft)', maxWidth: 760 }}>
          <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: 600 }}>{t('standby.unreleasedTitle')}</p>
          <p style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>{t('standby.unreleasedNote')}</p>
        </div>
      )}
      {(restrictedQ.data ?? []).length > 0 && (
        <div role="note" style={{ margin: '0 0 1rem', padding: '0.6rem 0.75rem', borderRadius: 6, border: '1px solid #f59e0b', background: 'var(--warning-soft)', maxWidth: 760 }}>
          <p style={{ margin: 0, fontSize: '0.85rem', fontWeight: 600 }}>{t('ipRestricted.standbyTitle')}</p>
          <p style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            {t('ipRestricted.standbyNote')} {(restrictedQ.data ?? []).map(p => p.name).join(', ')}
          </p>
        </div>
      )}

      <form onSubmit={(e) => void add(e)} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap', margin: '0 0 1rem' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
          {t('standby.nameLabel')}
          <input
            style={{ ...styles.filterSelect, minWidth: 260 }}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('standby.namePlaceholder')}
          />
        </label>
        <button type="submit" style={styles.btnPrimary} disabled={busy || !name.trim()}>
          {t('standby.add')}
        </button>
      </form>
      {error && <p role="alert" style={{ ...styles.msgError, textAlign: 'left', padding: 0, margin: '0 0 1rem' }}>{error}</p>}

      {code && (
        <div role="status" style={{ ...styles.tableCard, padding: '1rem 1.25rem', margin: '0 0 1rem' }}>
          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>{t('standby.codeTitle', { name: code.name })}</h2>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', fontWeight: 600 }}>{t('standby.codeOwnName')}</p>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>{t('standby.codeCommand')}</p>
          <pre style={{ margin: '0 0 0.75rem', padding: '0.5rem 0.75rem', background: 'var(--bg-subtle)', borderRadius: 6, fontSize: '0.8rem', overflowX: 'auto' }}>{INSTALL_COMMAND}</pre>
          <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem' }}>{t('standby.codeHelp', { minutes: code.minutes })}</p>
          <textarea
            readOnly
            aria-label={t('standby.codeLabel')}
            value={code.value}
            rows={3}
            onFocus={(e) => e.currentTarget.select()}
            style={{ width: '100%', fontFamily: 'var(--font-mono, monospace)', fontSize: '0.8rem', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
            <button type="button" style={styles.btnSecondary} onClick={() => void copy()}>
              {copied ? t('standby.copied') : t('standby.copy')}
            </button>
            <button type="button" style={styles.btnSecondary} onClick={() => setCode(null)}>{t('standby.codeDone')}</button>
          </div>
          <p style={{ margin: '0.75rem 0 0', fontSize: '0.8rem', color: 'var(--warning)' }}>{t('standby.codeWarning')}</p>
        </div>
      )}

      <div style={styles.tableCard}>
        {listQ.isLoading ? (
          <p style={styles.msg}>{t('standby.loading')}</p>
        ) : listQ.error ? (
          <p style={styles.msgError}>{t('standby.loadFailed')}</p>
        ) : rows.length === 0 ? (
          <p style={styles.msg}>{t('standby.none')}</p>
        ) : (
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>{t('standby.colName')}</th>
                <th style={styles.th}>{t('standby.colState')}</th>
                <th style={styles.th}>{t('standby.colBehind')}</th>
                <th style={styles.th}>{t('standby.colBackup')}</th>
                <th style={styles.th}>{t('standby.colFiles')}</th>
                <th style={styles.th}>{t('standby.colKeys')}</th>
                <th style={styles.th}>{t('standby.colLastSeen')}</th>
                <th style={styles.th}>{t('standby.colAddress')}</th>
                <th style={styles.th}>{t('standby.colVersion')}</th>
                <th style={styles.th} />
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => {
                const health = standbyHealth(s);
                return (
                  <tr key={s.id} style={styles.tr}>
                    <td style={{ ...styles.td, fontWeight: 500 }}>{s.name}</td>
                    <td style={styles.td}>
                      <span style={{ ...HEALTH_COLORS[health], padding: '2px 10px', borderRadius: 12, fontSize: '0.78rem', fontWeight: 600 }}>
                        {t(`standby.health.${health}`)}
                      </span>
                      {health !== 'revoked' && s.last_error && (
                        <div style={{ color: 'var(--danger)', fontSize: '0.8rem', marginTop: 4 }}>{s.last_error}</div>
                      )}
                    </td>
                    <td style={styles.td}>
                      {s.seconds_behind == null ? '—' : t('standby.seconds', { count: s.seconds_behind })}
                    </td>
                    <td style={styles.td}>
                      {s.last_backup_at
                        ? t('standby.backupAt', { date: formatDateTime(s.last_backup_at), mb: ((s.last_backup_bytes ?? 0) / 1048576).toFixed(1) })
                        : s.status === 'paired' ? t('standby.backupNone') : '—'}
                      {s.status !== 'revoked' && s.last_backup_error && (
                        <div style={{ color: 'var(--danger)', fontSize: '0.8rem', marginTop: 4 }}>
                          {t('standby.backupFailed', { reason: s.last_backup_error })}
                        </div>
                      )}
                    </td>
                    <td style={styles.td}>
                      {s.last_files_at
                        ? t('standby.filesAt', { date: formatDateTime(s.last_files_at), count: s.last_files_count ?? 0 })
                        : s.status === 'paired' ? t('standby.filesNone') : '—'}
                      {s.status !== 'revoked' && s.last_files_error && (
                        <div style={{ color: 'var(--text-secondary)', fontSize: '0.8rem', marginTop: 4 }}>{s.last_files_error}</div>
                      )}
                    </td>
                    <td style={styles.td}>
                      {s.wireguard_keys === 'copied' && s.wireguard_keys_at
                        ? t('standby.keysCopied', { date: formatDateTime(s.wireguard_keys_at) })
                        : s.wireguard_keys === 'none' ? t('standby.keysNoneToCopy')
                          : s.status === 'paired' ? t('standby.keysNotYet') : '—'}
                      {s.status !== 'revoked' && s.wireguard_keys_error && (
                        <div style={{ color: 'var(--danger)', fontSize: '0.8rem', marginTop: 4 }}>{s.wireguard_keys_error}</div>
                      )}
                    </td>
                    <td style={styles.td}>{s.last_seen_at ? formatDateTime(s.last_seen_at) : '—'}</td>
                    <td style={styles.td}>
                      {s.status === 'paired' && s.own_url?.startsWith('https://') ? (
                        <>
                          <a href={s.own_url} target="_blank" rel="noopener noreferrer">{t('standby.openPage')}</a>
                          <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem', marginTop: 4 }}>{s.last_address ?? ''}</div>
                        </>
                      ) : (s.last_address ?? '—')}
                    </td>
                    <td style={styles.td}>
                      {s.standby_version ?? '—'}
                      {s.status === 'paired' && s.version_differs && (
                        <div style={{ color: 'var(--warning)', fontSize: '0.8rem', marginTop: 4 }}>
                          {t('standby.versionDiffers', { version: metaQ.data?.main_version ?? '' })}
                        </div>
                      )}
                    </td>
                    <td style={styles.td}>
                      {s.status !== 'revoked' && (
                        <button type="button" style={styles.btnDanger} onClick={() => void revoke(s)}>
                          {t('standby.revoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {routersQ.data && (routersQ.data.total ?? 0) > 0 && (
        <div style={{ ...styles.tableCard, padding: '1rem 1.25rem', marginTop: '1.5rem', maxWidth: 760 }}>
          <h2 style={{ margin: '0 0 0.5rem', fontSize: '1rem' }}>{t('standby.routersTitle')}</h2>
          {(routersQ.data.outside_tunnel ?? 0) === 0 ? (
            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--success)' }}>{t('standby.routersOk', { total: routersQ.data.total })}</p>
          ) : (
            <>
              <p style={{ margin: '0 0 0.5rem', fontSize: '0.85rem', color: 'var(--warning)' }}>
                {t('standby.routersWhat', { count: routersQ.data.outside_tunnel, total: routersQ.data.total })}
              </p>
              <p style={{ margin: 0, fontSize: '0.85rem' }}>{(routersQ.data.routers ?? []).map((r) => r.name).join(', ')}</p>
              <button type="button" style={{ ...styles.btnSecondary, marginTop: '0.75rem' }} disabled={moveBusy} onClick={() => void moveAll()}>
                {moveBusy ? t('standby.routersMoving') : t('standby.routersMoveAll')}
              </button>
            </>
          )}
          {moveError && <p role="alert" style={{ margin: '0.75rem 0 0', fontSize: '0.85rem', color: 'var(--danger)' }}>{moveError}</p>}
          {moveResults && (
            <ul style={{ margin: '0.75rem 0 0', paddingLeft: '1.1rem', fontSize: '0.85rem' }}>
              {moveResults.length === 0 && <li>{t('standby.routersMoveNone')}</li>}
              {moveResults.map((r) => (
                <li key={r.id}>
                  <Link to={`/nas/${r.id}`}>{r.name}</Link>{': '}
                  {t(`standby.routersOutcome.${r.outcome === 'moved_meanwhile' ? 'moved' : r.outcome}`)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <details style={{ ...styles.tableCard, padding: '1rem 1.25rem', marginTop: '1.5rem', maxWidth: 760 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{t('standby.becomeTitle')}</summary>
        <p style={{ margin: '0.75rem 0', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('standby.becomeWhat')}</p>
        <p style={{ margin: '0 0 0.75rem', fontSize: '0.85rem', color: 'var(--danger)' }}>{t('standby.becomeWarning')}</p>
        {becomeQ.data?.requested ? (
          <p role="status" style={{ margin: 0, fontSize: '0.85rem' }}>{t('standby.becomeStarted')}</p>
        ) : (
          <form onSubmit={(e) => void become(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {becomeQ.data?.error && (
              <p role="alert" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--danger)' }}>
                {t('standby.becomeLastError', { reason: becomeQ.data.error })}
              </p>
            )}
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
              {t('standby.becomeCode')}
              <textarea
                value={becomeCode}
                rows={3}
                onChange={(e) => setBecomeCode(e.target.value)}
                style={{ width: '100%', fontFamily: 'var(--font-mono, monospace)', fontSize: '0.8rem', boxSizing: 'border-box' }}
              />
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
              {t('standby.becomeName')}
              <input
                type="text"
                autoComplete="off"
                placeholder={t('standby.becomeNamePlaceholder')}
                style={{ ...styles.filterSelect, maxWidth: 320 }}
                value={becomeName}
                onChange={(e) => setBecomeName(e.target.value)}
              />
              <span style={{ color: 'var(--text-secondary)', fontSize: '0.8rem' }}>{t('standby.becomeNameHint')}</span>
            </label>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: '0.85rem' }}>
              {t('standby.becomePassword')}
              <input
                type="password"
                autoComplete="current-password"
                style={{ ...styles.filterSelect, maxWidth: 320 }}
                value={becomePassword}
                onChange={(e) => setBecomePassword(e.target.value)}
              />
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}>
              <input type="checkbox" checked={becomeConfirm} onChange={(e) => setBecomeConfirm(e.target.checked)} />
              {t('standby.becomeConfirm')}
            </label>
            {becomeError && <p role="alert" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--danger)' }}>{becomeError}</p>}
            <div>
              <button type="submit" style={styles.btnDanger} disabled={becomeBusy || !becomeCode.trim() || !becomePassword || !becomeConfirm}>
                {t('standby.becomeButton')}
              </button>
            </div>
          </form>
        )}
      </details>
    </div>
  );
}
