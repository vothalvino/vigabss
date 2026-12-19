// =============================================================================
// VigaBSS 5.0 — Outage Viewer
// =============================================================================
// Read-only page at /outages. Lists logged network outages (planned and
// unplanned) with their severity, lifecycle status, affected scope and
// start/resolved timestamps for operational visibility and post-mortems. This
// is a monitoring/history view and exposes no create/edit/delete actions.
// =============================================================================

import { formatDateTime } from '@/lib/dates';
import { useState } from 'react';
import { useNoDevices, DemoDataNote } from '@/lib/networkDemo';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { styles } from './crudStyles';
import { useTranslation } from 'react-i18next';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface Outage {
  id: number;
  site_id: number | null;
  device_id: number | null;
  outage_type: string;
  title: string;
  description: string | null;
  severity: string;
  started_at: string | null;
  resolved_at: string | null;
  affected_clients_count: number | null;
  status: string;
}

interface OutageResponse {
  data: Outage[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

const DEFAULT_PAGE_SIZE = 50;

// What the list shows while the system has no devices (see lib/networkDemo):
// the outages of the sample network on the Topology page.
function demoOutages(): Outage[] {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const row = { site_id: null, device_id: null, description: null };
  return [
    { ...row, id: 3, outage_type: 'unplanned', title: 'South AP 2 is not answering', severity: 'critical', started_at: ago(18), resolved_at: null, affected_clients_count: 31, status: 'ongoing' },
    { ...row, id: 2, outage_type: 'planned', title: 'Fiber Cabinet maintenance window', severity: 'low', started_at: ago(95), resolved_at: null, affected_clients_count: 0, status: 'ongoing' },
    { ...row, id: 1, outage_type: 'unplanned', title: 'North Tower power failure', severity: 'high', started_at: ago(4320), resolved_at: ago(4245), affected_clients_count: 84, status: 'resolved' },
  ];
}
const STATUS_FILTER_OPTIONS = ['', 'ongoing', 'resolved', 'post_mortem'];

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

async function fetchOutages(page: number, statusFilter: string): Promise<OutageResponse> {
  const query: Record<string, string | number> = { page, limit: DEFAULT_PAGE_SIZE };
  if (statusFilter) query.status = statusFilter;
  const res = await api.GET('/outages', { params: { query: query } });
  if (res.error) throw new Error('Failed to load outages');
  return res.data as unknown as OutageResponse;
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    ongoing: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    resolved: { bg: 'var(--success-soft)', color: 'var(--success)' },
    post_mortem: { bg: 'var(--info-soft)', color: 'var(--info)' },
  };
  const s = map[status] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span
      style={{
        background: s.bg,
        color: s.color,
        padding: '2px 8px',
        borderRadius: 12,
        fontSize: '0.72rem',
        fontWeight: 600,
        textTransform: 'capitalize',
      }}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}

function SeverityBadge({ severity }: { severity: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    minor: { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
    major: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    critical: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  };
  const s = map[severity] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span
      style={{
        background: s.bg,
        color: s.color,
        padding: '2px 8px',
        borderRadius: 12,
        fontSize: '0.72rem',
        fontWeight: 600,
        textTransform: 'capitalize',
      }}
    >
      {severity}
    </span>
  );
}

// ---------------------------------------------------------------------------
// OutageList component
// ---------------------------------------------------------------------------

export function OutageList() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');

  const outagesQ = useQuery({
    queryKey: ['outages', page, statusFilter],
    queryFn: () => fetchOutages(page, statusFilter),
  });

  function handleFilterChange(value: string) {
    setStatusFilter(value);
    setPage(1);
  }

  // No devices and no outage ever recorded: show the sample ones.
  const noDevices = useNoDevices();
  const isDemo = noDevices && !statusFilter && outagesQ.data?.meta?.total === 0;
  const outages = isDemo ? demoOutages() : outagesQ.data?.data ?? [];
  const meta = isDemo ? undefined : outagesQ.data?.meta;
  const totalPages = meta?.totalPages ?? (meta ? Math.max(1, Math.ceil(meta.total / meta.limit)) : 1);

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.outageList.outages')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.outageList.total')}</span>}
      </div>

      <div style={styles.filterRow}>
        <label style={styles.filterLabel}>{t('ui.outageList.status')}</label>
        <select
          style={styles.filterSelect}
          value={statusFilter}
          onChange={e => handleFilterChange(e.target.value)}
        >
          {STATUS_FILTER_OPTIONS.map(s => (
            <option key={s} value={s}>{s ? s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()) : 'All'}</option>
          ))}
        </select>
        {statusFilter && (
          <button type="button" style={styles.btnSecondary} onClick={() => handleFilterChange('')}>
            {t('ui.outageList.clearFilter')}
          </button>
        )}
      </div>

      {isDemo && <DemoDataNote />}
      <div style={styles.tableCard}>
        {outagesQ.isLoading ? (
          <p style={styles.msg}>{t('ui.outageList.loading')}</p>
        ) : outagesQ.error ? (
          <p style={styles.msgError}>{t('ui.outageList.failedToLoadOutages')}</p>
        ) : outages.length === 0 ? (
          <p style={styles.msg}>{t('ui.outageList.noOutagesFound')}{statusFilter ? ` with status "${statusFilter.replace(/_/g, ' ')}"` : ''}.</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {['ID', 'Title', 'Type', 'Severity', 'Status', 'Affected', 'Started', 'Resolved'].map(
                      h => <th key={h} style={styles.th}>{h}</th>,
                    )}
                  </tr>
                </thead>
                <tbody>
                  {outages.map(o => (
                    <tr key={o.id} style={styles.tr}>
                      <td style={styles.td}>#{o.id}</td>
                      <td style={{ ...styles.td, fontWeight: 500, maxWidth: 280, overflowWrap: 'anywhere' }}>{o.title}</td>
                      <td style={{ ...styles.td, textTransform: 'capitalize' }}>{o.outage_type}</td>
                      <td style={styles.td}><SeverityBadge severity={o.severity} /></td>
                      <td style={styles.td}><StatusBadge status={o.status} /></td>
                      <td style={styles.td}>{o.affected_clients_count != null ? o.affected_clients_count : '—'}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{o.started_at ? formatDateTime(o.started_at) : '—'}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{o.resolved_at ? formatDateTime(o.resolved_at) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                  {t('ui.outageList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.outageList.page')}{page} {t('ui.outageList.of')}{totalPages}</span>
                <button
                  style={styles.pageBtn}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  {t('ui.outageList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
