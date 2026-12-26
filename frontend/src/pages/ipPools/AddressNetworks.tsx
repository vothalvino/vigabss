// =============================================================================
// VigaBSS — IP addresses → Networks: which addresses are this organization's
// =============================================================================
// Pools, devices and routers register their addresses when they are saved.
// Here an organization registers a network that is none of those (the range its
// equipment is managed on), and sees which of its records use addresses that
// another organization has. The install operator also sees every range and can
// take one back.
// =============================================================================

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { ErrorState, LoadingState } from '@/components/FetchStates';
import { styles } from '../crudStyles';

const heading: React.CSSProperties = { margin: '0 0 0.3rem', fontSize: '1.05rem', color: 'var(--text-primary)' };
const text: React.CSSProperties = { margin: '0 0 0.9rem', maxWidth: 760, fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--text-secondary)' };
const warning: React.CSSProperties = {
  padding: '0.8rem 0.95rem', marginBottom: '1.25rem', border: '1px solid var(--warning)', borderRadius: 7,
  background: 'var(--warning-soft)', color: 'var(--text-secondary)', fontSize: '0.82rem', lineHeight: 1.5,
};
const mono: React.CSSProperties = { fontFamily: 'monospace', fontSize: '0.82rem' };

async function fetchOwn() {
  const res = await api.GET('/ip-networks');
  if (res.error || !res.data) throw new Error('networks');
  return res.data.data;
}

async function fetchAll(search: string) {
  const res = await api.GET('/ip-networks/all', { params: { query: search ? { search } : {} } });
  if (res.error || !res.data) throw new Error('ranges');
  return res.data.data;
}

const messageOf = (failure: unknown) => (failure as { error?: { message?: string } } | undefined)?.error?.message;

/** Run a change, keep its error message, and reload both lists after it. */
function useChange(fallback: string) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(call: () => Promise<{ error?: unknown }>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await call();
      if (res.error) {
        setError(messageOf(res.error) ?? fallback);
        return false;
      }
      void queryClient.invalidateQueries({ queryKey: ['ip-networks'] });
      return true;
    } catch {
      setError(fallback);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function OwnNetworks() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const id = useId();
  const ownQ = useQuery({ queryKey: ['ip-networks', 'own'], queryFn: fetchOwn });
  const { busy, error, run } = useChange(t('ipam.networks.save_error'));
  const [cidr, setCidr] = useState('');
  const [name, setName] = useState('');

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const added = await run(() => api.POST('/ip-networks', { body: { cidr: cidr.trim(), name: name.trim() || undefined } }));
    if (added) { setCidr(''); setName(''); }
  }

  if (ownQ.isLoading) return <LoadingState />;
  if (ownQ.isError || !ownQ.data) return <ErrorState message={t('ipam.networks.load_error')} onRetry={() => { void ownQ.refetch(); }} />;
  const { networks, conflicts } = ownQ.data;

  return (
    <section aria-labelledby={`${id}-title`} style={{ marginBottom: '2rem' }}>
      <h2 id={`${id}-title`} style={heading}>{t('ipam.networks.title')}</h2>
      <p style={text}>{t('ipam.networks.intro')}</p>

      {conflicts.length > 0 && (
        <div role="alert" style={warning}>
          <strong style={{ color: 'var(--warning)' }}>{t('ipam.networks.conflicts_title')}</strong>
          <div>{t('ipam.networks.conflicts_help')}</div>
          <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.1rem' }}>
            {conflicts.map(row => (
              <li key={row.id}><span style={mono}>{row.cidr}</span> · {t(`ipam.networks.sources.${row.source}`)}{row.source_id ? ` #${row.source_id}` : ''}</li>
            ))}
          </ul>
        </div>
      )}

      {can(user, 'ip_pools.create') && (
        <form onSubmit={add} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'flex-end', marginBottom: '0.9rem' }}>
          <div>
            <label htmlFor={`${id}-cidr`} style={styles.label}>{t('ipam.networks.network')}</label>
            <input id={`${id}-cidr`} style={styles.input} value={cidr} onChange={e => setCidr(e.target.value)} placeholder="10.20.0.0/16" maxLength={50} required />
          </div>
          <div>
            <label htmlFor={`${id}-name`} style={styles.label}>{t('ipam.networks.name')}</label>
            <input id={`${id}-name`} style={styles.input} value={name} onChange={e => setName(e.target.value)} maxLength={100} />
          </div>
          <button type="submit" style={styles.btnPrimary} disabled={busy}>{t('ipam.networks.add')}</button>
        </form>
      )}
      {error && <p role="alert" style={{ ...styles.errorText, margin: '0 0 0.9rem' }}>{error}</p>}

      {networks.length === 0 ? <p style={styles.msg}>{t('ipam.networks.empty')}</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead><tr><th style={styles.th}>{t('ipam.networks.network')}</th><th style={styles.th}>{t('ipam.networks.name')}</th><th style={styles.th}>{t('common.actions')}</th></tr></thead>
            <tbody>
              {networks.map(row => (
                <tr key={row.id}>
                  <td style={{ ...styles.td, ...mono }}>{row.cidr}</td>
                  <td style={styles.td}>{row.name || '—'}</td>
                  <td style={styles.td}>
                    {can(user, 'ip_pools.delete') && (
                      <button
                        type="button" style={{ ...styles.actionBtn, color: 'var(--danger)' }} disabled={busy}
                        onClick={() => {
                          if (!window.confirm(t('ipam.networks.remove_confirm', { network: row.cidr }))) return;
                          void run(() => api.DELETE('/ip-networks/{id}', { params: { path: { id: row.id } } }));
                        }}
                      >
                        {t('ipam.networks.remove')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AllRanges() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const id = useId();
  const [search, setSearch] = useState('');
  const allQ = useQuery({ queryKey: ['ip-networks', 'all', search], queryFn: () => fetchAll(search), placeholderData: previous => previous });
  const { busy, error, run } = useChange(t('ipam.networks.save_error'));
  const { ranges = [], total = 0, duplicates = [] } = allQ.data ?? {};

  return (
    <section aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} style={heading}>{t('ipam.networks.all_title')}</h2>
      <p style={text}>{t('ipam.networks.all_intro')}</p>

      {duplicates.length > 0 && (
        <div role="alert" style={warning}>
          <strong style={{ color: 'var(--warning)' }}>{t('ipam.networks.duplicates_title')}</strong>
          <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.1rem' }}>
            {duplicates.map(row => (
              <li key={row.id}>
                <span style={mono}>{row.cidr}</span> · {t('ipam.networks.duplicate_line', { organization: row.organization_name, source: t(`ipam.networks.sources.${row.source}`), holder: row.held_by ?? '—' })}
              </li>
            ))}
          </ul>
        </div>
      )}

      <input
        type="search" aria-label={t('ipam.networks.search')} placeholder={t('ipam.networks.search')}
        value={search} onChange={e => setSearch(e.target.value)} maxLength={100}
        style={{ ...styles.input, minWidth: 260, marginBottom: '0.9rem' }}
      />
      {error && <p role="alert" style={{ ...styles.errorText, margin: '0 0 0.9rem' }}>{error}</p>}
      {allQ.isLoading ? <LoadingState /> : allQ.isError ? (
        <ErrorState message={t('ipam.networks.load_error')} onRetry={() => { void allQ.refetch(); }} />
      ) : ranges.length === 0 ? <p style={styles.msg}>{t('ipam.networks.all_empty')}</p> : (
        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>{t('ipam.networks.network')}</th>
                <th style={styles.th}>{t('ipam.networks.organization')}</th>
                <th style={styles.th}>{t('ipam.networks.registered_by')}</th>
                <th style={styles.th}>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {ranges.map(row => (
                <tr key={row.id}>
                  <td style={{ ...styles.td, ...mono }}>{row.cidr}</td>
                  <td style={styles.td}>{row.organization_name}</td>
                  <td style={styles.td}>{t(`ipam.networks.sources.${row.source}`)}{row.name ? ` · ${row.name}` : ''}</td>
                  <td style={styles.td}>
                    {can(user, 'ip_pools.delete') && (
                      <button
                        type="button" style={{ ...styles.actionBtn, color: 'var(--danger)' }} disabled={busy}
                        onClick={() => {
                          if (!window.confirm(t('ipam.networks.release_confirm', { network: row.cidr, organization: row.organization_name }))) return;
                          void run(() => api.POST('/ip-networks/{id}/release', { params: { path: { id: row.id } } }));
                        }}
                      >
                        {t('ipam.networks.release')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {total > ranges.length && <p style={styles.msg}>{t('ipam.networks.more', { shown: ranges.length, total })}</p>}
        </div>
      )}
    </section>
  );
}

export function AddressNetworks() {
  const { user } = useAuth();
  return (
    <>
      <OwnNetworks />
      {user?.is_install_operator === true && <AllRanges />}
    </>
  );
}
