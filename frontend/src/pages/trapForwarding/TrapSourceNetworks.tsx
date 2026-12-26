// =============================================================================
// VigaBSS — whose traps come from which network (install operator)
// =============================================================================
// Shown under the forwarding rules, to the install operator only. An entry is
// needed only when two organizations share an address and a trap credential;
// the server lists those cases (`clashes`), whose traps it is dropping.
// =============================================================================

import { useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { ErrorState, LoadingState } from '@/components/FetchStates';
import { styles } from '../crudStyles';

const QUERY_KEY = ['trap-source-networks'];

async function fetchNetworks() {
  const res = await api.GET('/trap-source-networks');
  if (res.error || !res.data) throw new Error('Failed to load trap source networks');
  return res.data.data;
}

function messageOf(failure: unknown): string | undefined {
  return (failure as { error?: { message?: string } } | undefined)?.error?.message;
}

export function TrapSourceNetworks() {
  const { t } = useTranslation();
  const tr = (key: string, options?: Record<string, string>) => t(`trap_forwarding_rules.source_networks.${key}`, options);
  const id = useId();
  const queryClient = useQueryClient();
  const listQ = useQuery({ queryKey: QUERY_KEY, queryFn: fetchNetworks, retry: false });
  const [cidr, setCidr] = useState('');
  const [organizationId, setOrganizationId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(call: () => Promise<{ error?: unknown }>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      const res = await call();
      if (res.error) {
        setError(messageOf(res.error) ?? tr('save_error'));
        return false;
      }
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      return true;
    } catch {
      setError(tr('save_error'));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const added = await run(() => api.POST('/trap-source-networks', {
      body: { cidr: cidr.trim(), organization_id: Number(organizationId) },
    }));
    if (added) setCidr('');
  }

  function remove(network: { id: number; cidr: string }) {
    if (!window.confirm(tr('remove_confirm', { network: network.cidr }))) return;
    void run(() => api.DELETE('/trap-source-networks/{id}', { params: { path: { id: network.id } } }));
  }

  const { networks = [], organizations = [], clashes = [] } = listQ.data ?? {};
  // With one organization there is nothing to tell apart.
  if (listQ.data && organizations.length < 2 && networks.length === 0) return null;

  return (
    <section aria-labelledby={`${id}-title`} style={{ marginTop: '1.5rem' }}>
      <h2 id={`${id}-title`} style={{ margin: 0, fontSize: '1rem', color: 'var(--text-primary)' }}>{tr('title')}</h2>
      <p style={{ margin: '0.4rem 0 0.9rem', maxWidth: 760, fontSize: '0.85rem', lineHeight: 1.5, color: 'var(--text-secondary)' }}>{tr('intro')}</p>

      {clashes.length > 0 && (
        <div role="alert" style={{ padding: '0.8rem 0.95rem', marginBottom: '0.9rem', border: '1px solid var(--warning)', borderRadius: 7, background: 'var(--warning-soft)', color: 'var(--text-secondary)', fontSize: '0.82rem', lineHeight: 1.5 }}>
          <strong style={{ color: 'var(--warning)' }}>{tr('clash_title')}</strong>
          <div>{tr('clash_help')}</div>
          <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.1rem' }}>
            {clashes.map(clash => (
              <li key={clash.address}>{clash.address}: {clash.organizations.map(o => o.name).join(', ')}</li>
            ))}
          </ul>
        </div>
      )}

      {listQ.isLoading ? <LoadingState /> : listQ.isError ? (
        <ErrorState message={tr('load_error')} onRetry={() => { void listQ.refetch(); }} />
      ) : (
        <>
          <form onSubmit={add} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'flex-end', marginBottom: '0.9rem' }}>
            <div>
              <label htmlFor={`${id}-cidr`} style={styles.label}>{tr('network')}</label>
              <input id={`${id}-cidr`} style={styles.input} value={cidr} onChange={e => setCidr(e.target.value)} placeholder="10.20.0.0/16" maxLength={18} required />
            </div>
            <div>
              <label htmlFor={`${id}-org`} style={styles.label}>{tr('organization')}</label>
              <select id={`${id}-org`} style={styles.input} value={organizationId} onChange={e => setOrganizationId(e.target.value)} required>
                <option value="">{tr('choose')}</option>
                {organizations.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </div>
            <button type="submit" style={styles.btnPrimary} disabled={busy}>{tr('add')}</button>
          </form>
          {error && <p role="alert" style={{ ...styles.errorText, margin: '0 0 0.9rem' }}>{error}</p>}
          <div style={{ ...styles.tableCard, overflowX: 'auto' }}>
            {networks.length === 0 ? <p style={{ ...styles.emptyCell, margin: 0 }}>{tr('empty')}</p> : (
              <table style={styles.table}>
                <thead><tr><th style={styles.th}>{tr('network')}</th><th style={styles.th}>{tr('organization')}</th><th style={styles.th}>{t('common.actions')}</th></tr></thead>
                <tbody>
                  {networks.map(network => (
                    <tr key={network.id} style={styles.tr}>
                      <td style={styles.td}>{network.cidr}</td>
                      <td style={styles.td}>{network.organization_name}</td>
                      <td style={styles.td}><button type="button" style={{ ...styles.actionBtn, color: 'var(--danger)' }} disabled={busy} onClick={() => remove(network)}>{tr('remove')}</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </section>
  );
}
