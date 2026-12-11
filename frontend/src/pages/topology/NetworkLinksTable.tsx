// =============================================================================
// VigaBSS 5.0 — Network links, as a table
// =============================================================================
// Shown under the network map of the Topology Map page. The map draws only
// the links whose two devices have a position; this lists every link, with
// its interfaces, type, capacity and status. It was a section of the Devices
// page, which is now the device list alone. Links are drawn and removed on
// the map above it.
// =============================================================================

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';

interface NetworkLink {
  id: number;
  device_a_id: number;
  device_b_id: number;
  link_type: string;
  capacity_mbps: number | null;
  interface_a: string | null;
  interface_b: string | null;
  status: string;
}

/** Every row of a paged list, 200 at a time. */
async function fetchAll<T>(path: string): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page += 1) {
    const res = await apiFetch<{ data: T[]; meta?: { totalPages?: number } }>(`${path}?limit=200&page=${page}`);
    rows.push(...res.data);
    if (page >= (res.meta?.totalPages ?? 1) || res.data.length === 0) return rows;
  }
}

function LinkStatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    active:         { bg: 'var(--success-soft)', color: 'var(--success)' },
    down:           { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    maintenance:    { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    decommissioned: { bg: 'var(--bg-subtle)', color: 'var(--text-muted)' },
  };
  const s = map[status] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{
      background: s.bg, color: s.color,
      padding: '2px 8px', borderRadius: 12,
      fontSize: '0.72rem', fontWeight: 600, textTransform: 'capitalize',
    }}>
      {status}
    </span>
  );
}

export function NetworkLinksTable() {
  const { t } = useTranslation();
  const linksQ = useQuery({ queryKey: ['network-links'], queryFn: () => fetchAll<NetworkLink>('/network-links') });
  const devicesQ = useQuery({ queryKey: ['network-links', 'device-names'], queryFn: () => fetchAll<{ id: number; name: string }>('/devices'), staleTime: 60_000 });
  const names = new Map((devicesQ.data ?? []).map(d => [d.id, d.name]));
  const devLabel = (id: number): string => names.get(id) ?? `#${id}`;
  const links = linksQ.data ?? [];

  const LINK_TYPE_COLOR: Record<string, string> = {
    fiber:    'var(--link)',
    wireless: '#059669',
    copper:   '#b45309',
    virtual:  '#7c3aed',
    other:    '#6b7280',
  };

  return (
    <div style={{ overflowX: 'auto', marginTop: '1.5rem' }}>
      <h2 style={{ fontSize: '1rem', fontWeight: 700, margin: '0 0 0.75rem' }}>{t('ui.deviceMap.networkLinks')}</h2>
      {linksQ.isError ? (
        <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>{t('ui.deviceMap.failedToLoadNetworkData')}</p>
      ) : links.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontStyle: 'italic', fontSize: '0.85rem' }}>{t('ui.deviceMap.noNetworkLinksDefined')}</p>
      ) : (
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={th}>#</th>
              <th style={th}>{t('ui.deviceMap.deviceA')}</th>
              <th style={th}>{t('ui.deviceMap.interfaceA')}</th>
              <th style={th}>{t('ui.deviceMap.deviceB')}</th>
              <th style={th}>{t('ui.deviceMap.interfaceB')}</th>
              <th style={th}>{t('ui.deviceMap.type')}</th>
              <th style={th}>{t('ui.deviceMap.capacity')}</th>
              <th style={th}>{t('ui.deviceMap.status')}</th>
            </tr>
          </thead>
          <tbody>
            {links.map(l => (
              <tr key={l.id}>
                <td style={td}>{l.id}</td>
                <td style={{ ...td, fontWeight: 500 }}>{devLabel(l.device_a_id)}</td>
                <td style={{ ...td, fontFamily: 'monospace', fontSize: '0.8rem' }}>{l.interface_a ?? '—'}</td>
                <td style={{ ...td, fontWeight: 500 }}>{devLabel(l.device_b_id)}</td>
                <td style={{ ...td, fontFamily: 'monospace', fontSize: '0.8rem' }}>{l.interface_b ?? '—'}</td>
                <td style={td}>
                  <span style={{
                    background: 'var(--bg-subtle)', color: LINK_TYPE_COLOR[l.link_type] ?? 'var(--text-secondary)',
                    padding: '2px 7px', borderRadius: 10, fontSize: '0.72rem', fontWeight: 600,
                    textTransform: 'capitalize',
                  }}>
                    {l.link_type}
                  </span>
                </td>
                <td style={td}>{l.capacity_mbps ? `${l.capacity_mbps} Mbps` : '—'}</td>
                <td style={td}><LinkStatusBadge status={l.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const tableStyle: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', background: 'var(--bg-card)',
  borderRadius: 8, overflow: 'hidden',
  boxShadow: '0 0 0 1px var(--border)',
};
const th: React.CSSProperties = {
  padding: '10px 12px', textAlign: 'left', fontSize: '0.78rem',
  fontWeight: 700, color: 'var(--text-secondary)', background: 'var(--bg-body)',
  borderBottom: '1px solid var(--border)',
};
const td: React.CSSProperties = {
  padding: '10px 12px', fontSize: '0.85rem', color: 'var(--text-secondary)',
  borderBottom: '1px solid var(--border)',
};
