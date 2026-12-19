// =============================================================================
// VigaBSS 5.0 — Network Health Viewer
// =============================================================================
// Read-only analytics page at /network-health. Lists daily network health
// snapshots per device/link (uptime, latency, throughput, packet loss and
// downtime) for capacity planning and SLA reporting. Snapshots are aggregated
// by background jobs, so this is a read/analytics view and exposes no
// create/edit/delete actions.
// =============================================================================

import { RecordLink } from '@/components/RecordLink';
import { useState } from 'react';
import { useNoDevices, DemoDataNote } from '@/lib/networkDemo';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { styles, fmtDate } from './crudStyles';
import { useTranslation } from 'react-i18next';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface NetworkHealthSnapshot {
  id: number;
  device_id: number | null;
  network_link_id: number | null;
  snapshot_date: string;
  uptime_pct: number | string | null;
  avg_latency_ms: number | string | null;
  max_latency_ms: number | string | null;
  avg_throughput_in_mbps: number | string | null;
  avg_throughput_out_mbps: number | string | null;
  packet_loss_pct: number | string | null;
  total_downtime_minutes: number | null;
}

interface NetworkHealthResponse {
  data: NetworkHealthSnapshot[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

const DEFAULT_PAGE_SIZE = 50;

// What the history shows while the system has no devices (see lib/networkDemo):
// the last three days of the sample network on the Topology page.
const DEMO_DEVICES: Array<[string, number, number, number, number]> = [
  // name, uptime %, latency ms, Mbps in, downtime minutes
  ['Core Router', 100, 2, 412, 0],
  ['North Tower', 99.95, 4, 168, 1],
  ['South Tower', 99.2, 9, 231, 12],
  ['South AP 2', 96.4, 14, 38, 52],
];
function demoSnapshots(): Array<NetworkHealthSnapshot & { device_name: string }> {
  return [1, 2, 3].flatMap(daysAgo => DEMO_DEVICES.map(([name, uptime, latency, mbps, down], i) => ({
    id: (4 - daysAgo) * 4 - i,
    device_id: null, device_name: name, network_link_id: null,
    snapshot_date: new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10),
    uptime_pct: daysAgo === 1 ? uptime : Math.min(100, uptime + 0.3),
    avg_latency_ms: latency, max_latency_ms: latency * 4,
    avg_throughput_in_mbps: mbps, avg_throughput_out_mbps: Math.round(mbps / 6),
    packet_loss_pct: uptime < 99 ? 1.2 : 0, total_downtime_minutes: daysAgo === 1 ? down : Math.round(down / 3),
  })));
}

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

async function fetchNetworkHealth(page: number): Promise<NetworkHealthResponse> {
  const query = { page, limit: DEFAULT_PAGE_SIZE };
  const res = await api.GET('/network-health', { params: { query: query as never } });
  if (res.error) throw new Error('Failed to load network health snapshots');
  return res.data as unknown as NetworkHealthResponse;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtNum(v: number | string | null, suffix: string): string {
  if (v == null) return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return `${n}${suffix}`;
}

function UptimeBadge({ value }: { value: number | string | null }) {
  if (value == null) return <span>—</span>;
  const n = Number(value);
  if (Number.isNaN(n)) return <span>—</span>;
  const ok = n >= 99.9;
  const warn = n >= 99 && n < 99.9;
  const bg = ok ? 'var(--success-soft)' : warn ? 'var(--warning-soft)' : 'var(--danger-soft)';
  const color = ok ? 'var(--success)' : warn ? 'var(--warning)' : 'var(--danger)';
  return (
    <span
      style={{
        background: bg,
        color,
        padding: '2px 8px',
        borderRadius: 12,
        fontSize: '0.72rem',
        fontWeight: 600,
      }}
    >
      {n.toFixed(2)}%
    </span>
  );
}

// ---------------------------------------------------------------------------
// NetworkHealthList component
// ---------------------------------------------------------------------------

export function NetworkHealthList() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);

  const snapshotsQ = useQuery({
    queryKey: ['network-health', page],
    queryFn: () => fetchNetworkHealth(page),
  });

  // No devices and no day recorded yet: show the sample days.
  const isDemo = useNoDevices() && snapshotsQ.data?.meta?.total === 0;
  const snapshots: Array<NetworkHealthSnapshot & { device_name?: string }> = isDemo ? demoSnapshots() : snapshotsQ.data?.data ?? [];
  // Names for the devices on this page; someone who may not view devices gets
  // none and sees the numbers as plain text.
  const deviceNamesQ = useQuery({
    queryKey: ['device-names'],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const res = await api.GET('/devices', { params: { query: { limit: 100 } } });
      if ((res as { error?: unknown }).error) return [];
      const body = (res as { data: unknown }).data as { data?: Array<{ id: number; name: string }> };
      return body?.data ?? [];
    },
  });
  const deviceNames = new Map((deviceNamesQ.data ?? []).map(d => [d.id, d.name]));
  const meta = isDemo ? undefined : snapshotsQ.data?.meta;
  const totalPages = meta?.totalPages ?? (meta ? Math.max(1, Math.ceil(meta.total / meta.limit)) : 1);

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.networkHealthList.networkHealth')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.networkHealthList.total')}</span>}
      </div>

      {isDemo && <DemoDataNote />}
      <div style={styles.tableCard}>
        {snapshotsQ.isLoading ? (
          <p style={styles.msg}>{t('ui.networkHealthList.loading')}</p>
        ) : snapshotsQ.error ? (
          <p style={styles.msgError}>{t('ui.networkHealthList.failedToLoadNetworkHealth')}</p>
        ) : snapshots.length === 0 ? (
          <p style={styles.msg}>{t('ui.networkHealthList.noNetworkHealthSnapshotsFound')}</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {['ID', 'Date', 'Device', 'Link', 'Uptime', 'Avg Latency', 'Max Latency', 'Avg In', 'Avg Out', 'Loss', 'Downtime'].map(
                      h => <th key={h} style={styles.th}>{h}</th>,
                    )}
                  </tr>
                </thead>
                <tbody>
                  {snapshots.map(s => (
                    <tr key={s.id} style={styles.tr}>
                      <td style={styles.td}>#{s.id}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{s.snapshot_date ? fmtDate(s.snapshot_date) : '—'}</td>
                      <td style={styles.td}>
                        {s.device_name ?? <RecordLink kind="device" id={s.device_id} name={s.device_id != null ? deviceNames.get(s.device_id) : null} />}
                      </td>
                      <td style={styles.td}>{s.network_link_id != null ? `#${s.network_link_id}` : '—'}</td>
                      <td style={styles.td}><UptimeBadge value={s.uptime_pct} /></td>
                      <td style={styles.td}>{fmtNum(s.avg_latency_ms, ' ms')}</td>
                      <td style={styles.td}>{fmtNum(s.max_latency_ms, ' ms')}</td>
                      <td style={styles.td}>{fmtNum(s.avg_throughput_in_mbps, ' Mbps')}</td>
                      <td style={styles.td}>{fmtNum(s.avg_throughput_out_mbps, ' Mbps')}</td>
                      <td style={styles.td}>{fmtNum(s.packet_loss_pct, '%')}</td>
                      <td style={styles.td}>{s.total_downtime_minutes != null ? `${s.total_downtime_minutes} min` : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                  {t('ui.networkHealthList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.networkHealthList.page')}{page} {t('ui.networkHealthList.of')}{totalPages}</span>
                <button
                  style={styles.pageBtn}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  {t('ui.networkHealthList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
