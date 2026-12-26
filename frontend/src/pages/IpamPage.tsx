// =============================================================================
// VigaBSS 5.0 — IP address overview (IPAM)
// =============================================================================
// One page for every address the provider owns: IPv4 and IPv6 pools grouped by
// site, how full each one is, who it serves, and — on opening a pool — the
// addresses handed out from it. Pools are created and edited on the IP Pools
// tab; this page is for seeing the whole plan at once and finding an address.
// =============================================================================
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { styles } from './crudStyles';
import { AddressNetworks } from './ipPools/AddressNetworks';
import { SitePoolsModal } from './ipPools/SitePoolsModal';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useTabParam } from '@/lib/useTabParam';
import { IpPoolList } from './IpPoolList';
import { type PoolRow, type SiteOption, type AssignmentRow, groupBySite, matches, summarize, usageColor } from './ipPools/ipam';

type Version = 'all' | '4' | '6';

async function fetchPools(): Promise<PoolRow[]> {
  const res = await api.GET('/ip-pools/utilization');
  if (res.error) throw new Error('pools');
  return (res.data as { data?: PoolRow[] } | undefined)?.data ?? [];
}

async function fetchSites(): Promise<SiteOption[]> {
  const res = await api.GET('/sites', { params: { query: { limit: 100 } } });
  if (res.error) throw new Error('sites');
  return (res.data as { data?: SiteOption[] } | undefined)?.data ?? [];
}

async function fetchAssignments(poolId: number): Promise<{ rows: AssignmentRow[]; total: number }> {
  const res = await api.GET('/ip-assignments', { params: { query: { pool_id: poolId, limit: 100 } } });
  if (res.error) throw new Error('assignments');
  const body = res.data as { data?: AssignmentRow[]; meta?: { total?: number } } | undefined;
  return { rows: body?.data ?? [], total: body?.meta?.total ?? body?.data?.length ?? 0 };
}

const tile: React.CSSProperties = {
  flex: '1 1 180px', padding: '0.9rem 1rem', borderRadius: 10,
  border: '1px solid var(--border-color)', background: 'var(--bg-card)',
};
const tileNumber: React.CSSProperties = { fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-primary)' };
const tileLabel: React.CSSProperties = { fontSize: '0.8rem', color: 'var(--text-secondary)' };
const mono: React.CSSProperties = { fontFamily: 'monospace', fontSize: '0.82rem' };

function UsageBar({ percent, label }: { percent: number; label: string }) {
  const width = Math.min(100, Math.max(0, percent));
  return (
    <div style={{ minWidth: 160 }}>
      <div
        role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={width} aria-label={label}
        style={{ height: 8, borderRadius: 4, background: 'var(--border-color)', overflow: 'hidden' }}
      >
        <div style={{ width: `${width}%`, height: '100%', background: usageColor(percent) }} />
      </div>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: 2 }}>{label}</div>
    </div>
  );
}

function PoolAddresses({ poolId }: { poolId: number }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['ipam', 'assignments', poolId], queryFn: () => fetchAssignments(poolId) });
  if (q.isLoading) return <p style={styles.msg}>{t('ipam.loading')}</p>;
  if (q.isError) return <p style={styles.msgError}>{t('ipam.addressesError')}</p>;
  const { rows, total } = q.data ?? { rows: [], total: 0 };
  if (rows.length === 0) return <p style={styles.msg}>{t('ipam.noAddresses')}</p>;
  return (
    <div>
      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.th}>{t('ipam.address')}</th>
            <th style={styles.th}>{t('ipam.kind')}</th>
            <th style={styles.th}>{t('ipam.usedBy')}</th>
            <th style={styles.th}>{t('ipam.notes')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.id}>
              <td style={{ ...styles.td, ...mono }}>{row.ip_address}{row.prefix_len ? `/${row.prefix_len}` : ''}</td>
              <td style={styles.td}>{t(`ipam.kinds.${row.type ?? 'dynamic'}`, row.type ?? '')}</td>
              <td style={styles.td}>
                {row.contract_id
                  ? <Link to={`/contracts/${row.contract_id}`}>{t('ipam.contract', { id: row.contract_id })}</Link>
                  : row.device_id
                    ? <Link to={`/devices/${row.device_id}`}>{t('ipam.device', { id: row.device_id })}</Link>
                    : '—'}
              </td>
              <td style={styles.td}>{row.notes || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {total > rows.length && (
        <p style={styles.msg}>
          {t('ipam.moreAddresses', { shown: rows.length, total })}{' '}
          <Link to="/ip-assignments">{t('ipam.seeAll')}</Link>
        </p>
      )}
    </div>
  );
}

const PAGE_TABS = ['overview', 'pools', 'networks'] as const;
type PageTab = typeof PAGE_TABS[number];
const TAB_PERMISSION: Record<PageTab, string> = { overview: 'ip_pools.utilization', pools: 'ip_pools.view', networks: 'ip_pools.view' };

const tabBtn = (active: boolean): React.CSSProperties => ({
  padding: '0.4rem 1rem', border: 'none', background: 'transparent', cursor: 'pointer',
  borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
  fontWeight: active ? 700 : 400, color: active ? 'var(--primary)' : 'var(--text-secondary)',
});

export function IpamPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [version, setVersion] = useState<Version>('all');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [showSitePools, setShowSitePools] = useState(false);
  // Pools (create, edit, delete) was a page of its own at /ip-pools. Each tab
  // is shown to whoever could open its old page.
  const { user } = useAuth();
  const tabs = PAGE_TABS.filter(key => can(user, TAB_PERMISSION[key]));
  const [tab, setTab] = useTabParam<PageTab>(tabs.length ? tabs : ['overview']);

  const poolsQ = useQuery({ queryKey: ['ipam', 'pools'], queryFn: fetchPools, enabled: tab === 'overview' });
  const sitesQ = useQuery({ queryKey: ['ipam', 'sites'], queryFn: fetchSites, staleTime: 60_000 });

  const sites = useMemo(() => sitesQ.data ?? [], [sitesQ.data]);
  const all = useMemo(() => poolsQ.data ?? [], [poolsQ.data]);
  const siteNames = useMemo(() => new Map(sites.map(s => [s.id, s.name])), [sites]);
  const shown = useMemo(
    () => all.filter(p => (version === 'all' || p.ip_version === version) && matches(p, search, siteNames)),
    [all, version, search, siteNames],
  );
  const groups = useMemo(() => groupBySite(shown, siteNames, t('ipam.noSite')), [shown, siteNames, t]);
  const totals = useMemo(() => summarize(all), [all]);
  const number = (n: number) => n.toLocaleString();

  const header = (
    <>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ipam.title')}</h1>
        {tab === 'overview' && (
          <button style={{ ...styles.btnSecondary, marginLeft: 'auto' }} onClick={() => setShowSitePools(true)}>
            {t('sitePools.open')}
          </button>
        )}
      </div>
      {tabs.length > 1 && (
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border)', marginBottom: '1.25rem' }}>
          {tabs.map(key => (
            <button key={key} type="button" style={tabBtn(tab === key)} onClick={() => setTab(key)}>{t(`ipam.tabs.${key}`)}</button>
          ))}
        </div>
      )}
    </>
  );
  if (tab === 'networks') return <div style={styles.page}>{header}<AddressNetworks /></div>;
  if (tab === 'pools') return <div style={styles.page}>{header}<IpPoolList /></div>;

  return (
    <div style={styles.page}>
      {header}

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div style={tile}>
          <div style={tileNumber}>{number(totals.v4.assigned)} / {number(totals.v4.usable)}</div>
          <div style={tileLabel}>{t('ipam.tiles.v4', { pools: totals.v4.pools })}</div>
        </div>
        <div style={tile}>
          <div style={tileNumber}>{number(totals.v6.assigned)} / {number(totals.v6.usable)}</div>
          <div style={tileLabel}>{t('ipam.tiles.v6', { pools: totals.v6.pools })}</div>
        </div>
        <div style={tile}>
          <div style={{ ...tileNumber, color: totals.nearlyFull ? 'var(--danger)' : tileNumber.color }}>{totals.nearlyFull}</div>
          <div style={tileLabel}>{t('ipam.tiles.nearlyFull')}</div>
        </div>
      </div>

      <div style={styles.filterRow}>
        <div role="group" aria-label={t('ipam.version')} style={{ display: 'flex', gap: 6 }}>
          {(['all', '4', '6'] as const).map(v => (
            <button
              key={v} type="button" aria-pressed={version === v} onClick={() => setVersion(v)}
              style={version === v ? styles.btnPrimary : styles.btnSecondary}
            >
              {t(`ipam.versions.${v}`)}
            </button>
          ))}
        </div>
        <input
          type="search" aria-label={t('ipam.search')} placeholder={t('ipam.search')}
          value={search} onChange={e => setSearch(e.target.value)}
          style={{ marginLeft: 'auto', minWidth: 260, padding: '0.45rem 0.7rem', borderRadius: 6, border: '1px solid var(--border-color)', background: 'var(--bg-card)', color: 'var(--text-primary)' }}
        />
      </div>

      {poolsQ.isLoading && <p style={styles.msg}>{t('ipam.loading')}</p>}
      {poolsQ.isError && <p style={styles.msgError}>{t('ipam.error')}</p>}
      {!poolsQ.isLoading && !poolsQ.isError && groups.length === 0 && (
        <p style={styles.msg}>{all.length === 0 ? t('ipam.empty') : t('ipam.noMatch')}</p>
      )}

      {groups.map(group => (
        <section key={group.key} aria-label={group.name} style={{ marginBottom: '1.5rem' }}>
          <h2 style={{ fontSize: '1.05rem', margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
            {group.name} <span style={{ fontWeight: 400, color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{t('ipam.poolCount', { count: group.pools.length })}</span>
          </h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>{t('ipam.pool')}</th>
                  <th style={styles.th}>{t('ipam.block')}</th>
                  <th style={styles.th}>{t('ipam.serves')}</th>
                  <th style={styles.th}>{t('ipam.usage')}</th>
                  <th style={styles.th} />
                </tr>
              </thead>
              <tbody>
                {group.pools.map(pool => {
                  const isOpen = open === pool.pool_id;
                  const mask = pool.subnet_mask && !pool.network.includes('/') ? ` ${pool.subnet_mask}` : '';
                  return [
                    <tr key={pool.pool_id} style={pool.status === 'inactive' ? { opacity: 0.55 } : undefined}>
                      <td style={styles.td}>
                        {pool.pool_name}
                        {pool.status === 'inactive' && <span style={{ color: 'var(--text-secondary)' }}> · {t('ipam.inactive')}</span>}
                      </td>
                      <td style={{ ...styles.td, ...mono }}>
                        {t(`ipam.versions.${pool.ip_version}`)} · {pool.network}{mask}
                        {pool.default_prefix_len ? <span style={{ color: 'var(--text-secondary)' }}> → /{pool.default_prefix_len}</span> : null}
                      </td>
                      <td style={styles.td}>
                        {t(`ip_pools.service_types.${pool.service_type ?? 'mixed'}`)}
                        {pool.access_technology !== 'both' && ` · ${t(`ipam.technologies.${pool.access_technology}`)}`}
                      </td>
                      <td style={styles.td}>
                        <UsageBar
                          percent={pool.percent_used}
                          label={t('ipam.usageLabel', { assigned: number(pool.assigned), usable: number(pool.total_usable), percent: pool.percent_used })}
                        />
                      </td>
                      <td style={styles.td}>
                        <button
                          type="button" style={styles.btnSecondary} aria-expanded={isOpen}
                          onClick={() => setOpen(isOpen ? null : pool.pool_id)}
                        >
                          {isOpen ? t('ipam.hideAddresses') : t('ipam.showAddresses')}
                        </button>
                      </td>
                    </tr>,
                    isOpen && (
                      <tr key={`${pool.pool_id}-addresses`}>
                        <td style={{ ...styles.td, background: 'var(--bg-secondary)' }} colSpan={5}>
                          <PoolAddresses poolId={pool.pool_id} />
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {showSitePools && (
        <SitePoolsModal
          sites={sites}
          onClose={() => setShowSitePools(false)}
          onCreated={() => {
            queryClient.invalidateQueries({ queryKey: ['ipam', 'pools'] });
            queryClient.invalidateQueries({ queryKey: ['ip-pools'] });
          }}
        />
      )}
    </div>
  );
}
