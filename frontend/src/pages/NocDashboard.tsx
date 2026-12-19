// =============================================================================
// VigaBSS 5.0 — NOC Dashboard (§12)
// =============================================================================
// Operational view with 6 panels: Network Health, Active Alarms, Ongoing
// Outages, Ticket Queue, Recent Events, and SLA Compliance.
// =============================================================================

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { styles } from './crudStyles';
import { useNoDevices, DemoDataNote } from '@/lib/networkDemo';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface NetworkHealthDevices {
  total_devices: number;
  up: number;
  down: number;
  warning: number;
}

interface NetworkHealth {
  devices: NetworkHealthDevices;
  active_alerts: Array<{ severity: string; count: number }>;
}

interface AlarmSummary {
  data: Array<{ severity: string; count: number }>;
}

interface OngoingOutage {
  id: number;
  title: string;
  severity: string;
  started_at: string | null;
  affected_clients_count: number | null;
}

interface OutagesResponse {
  data: OngoingOutage[];
}

interface TicketQueueItem {
  status: string;
  count: number;
}

interface TicketQueueResponse {
  data: TicketQueueItem[];
}

interface NocEvent {
  id: number;
  event_type: string;
  detail: string | null;
  occurred_at: string;
}

interface EventsResponse {
  data: NocEvent[];
}

interface SlaCompliance {
  total: number;
  compliant: number;
  non_compliant: number;
  compliance_pct: number;
}

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchHealth(): Promise<NetworkHealth> {
  const res = await api.GET('/noc/health', {});
  if ((res as { error?: unknown }).error) throw new Error('Failed to load network health');
  // The endpoint replies { data: { devices, active_alerts } }; unwrap to the inner object.
  return (res.data as { data: NetworkHealth }).data;
}

async function fetchAlarms(): Promise<AlarmSummary> {
  const res = await api.GET('/noc/alarms', {});
  if ((res as { error?: unknown }).error) throw new Error('Failed to load alarms');
  return (res as { data: unknown }).data as unknown as AlarmSummary;
}

async function fetchOutages(): Promise<OutagesResponse> {
  const res = await api.GET('/noc/outages', {});
  if ((res as { error?: unknown }).error) throw new Error('Failed to load outages');
  return (res as { data: unknown }).data as unknown as OutagesResponse;
}

async function fetchTicketQueue(): Promise<TicketQueueResponse> {
  const res = await api.GET('/noc/ticket-queue', {});
  if ((res as { error?: unknown }).error) throw new Error('Failed to load ticket queue');
  return (res as { data: unknown }).data as unknown as TicketQueueResponse;
}

async function fetchEvents(): Promise<EventsResponse> {
  const res = await api.GET('/noc/events', {});
  if ((res as { error?: unknown }).error) throw new Error('Failed to load events');
  return (res as { data: unknown }).data as unknown as EventsResponse;
}

async function fetchSlaCompliance(): Promise<SlaCompliance> {
  const res = await api.GET('/noc/sla-compliance', {});
  if ((res as { error?: unknown }).error) throw new Error('Failed to load SLA compliance');
  // The endpoint replies { data: { total, compliant, … } }; unwrap to the inner object.
  return (res.data as { data: SlaCompliance }).data;
}

// ---------------------------------------------------------------------------
// Sample board — what the six panels show while the system has no devices
// (see lib/networkDemo). It matches the sample network on the Topology page.
// ---------------------------------------------------------------------------

const DEMO_NOC = {
  health: { devices: { total_devices: 8, up: 6, down: 1, warning: 1 }, active_alerts: [] } as NetworkHealth,
  alarms: { data: [{ severity: 'critical', count: 1 }, { severity: 'high', count: 2 }, { severity: 'medium', count: 4 }] } as AlarmSummary,
  outages: { data: [
    { id: -1, title: 'South AP 2 is not answering', severity: 'critical', started_at: null, affected_clients_count: 31 },
    { id: -2, title: 'Fiber Cabinet maintenance window', severity: 'low', started_at: null, affected_clients_count: 0 },
  ] } as OutagesResponse,
  queue: { data: [{ status: 'open', count: 5 }, { status: 'in_progress', count: 3 }, { status: 'waiting_on_client', count: 2 }] } as TicketQueueResponse,
  events: { data: [
    { id: -1, event_type: 'device_down', detail: 'South AP 2 stopped answering', occurred_at: '' },
    { id: -2, event_type: 'threshold', detail: 'South Tower backhaul at 86% of capacity', occurred_at: '' },
    { id: -3, event_type: 'maintenance', detail: 'Fiber Cabinet set to maintenance', occurred_at: '' },
  ] } as EventsResponse,
  sla: { total: 12, compliant: 11, non_compliant: 1, compliance_pct: 91.7 } as SlaCompliance,
};

// ---------------------------------------------------------------------------
// Panel component
// ---------------------------------------------------------------------------

const panelStyle: React.CSSProperties = {
  background: 'var(--bg-card)',
  borderRadius: 8,
  border: '1px solid var(--border)',
  padding: '1rem',
  minHeight: 160,
  display: 'flex',
  flexDirection: 'column',
};

function Panel({ title, children, loading, error }: {
  title: string;
  children: React.ReactNode;
  loading?: boolean;
  error?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div style={panelStyle}>
      <h3 style={{ margin: '0 0 12px', fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
        {title}
      </h3>
      {loading ? (
        <span style={{ color: 'var(--text-secondary)' }}>{t('common.loading')}</span>
      ) : error ? (
        <span style={{ color: 'var(--danger)' }}>{t('common.loadError')}</span>
      ) : children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Severity badge
// ---------------------------------------------------------------------------

function SeverityBadge({ severity }: { severity: string }) {
  const colors: Record<string, { bg: string; color: string }> = {
    critical: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    high:     { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    medium:   { bg: 'var(--info-soft)', color: 'var(--info)' },
    low:      { bg: 'var(--success-soft)', color: 'var(--success)' },
  };
  const s = colors[severity] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{
      background: s.bg,
      color: s.color,
      padding: '2px 8px',
      borderRadius: 12,
      fontSize: '0.72rem',
      fontWeight: 600,
      textTransform: 'capitalize',
    }}>
      {severity}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function NocDashboard() {
  const { t } = useTranslation();

  const liveHealthQ = useQuery({ queryKey: ['noc', 'health'], queryFn: fetchHealth });
  const liveAlarmsQ = useQuery({ queryKey: ['noc', 'alarms'], queryFn: fetchAlarms });
  const liveOutagesQ = useQuery({ queryKey: ['noc', 'outages'], queryFn: fetchOutages });
  const liveQueueQ = useQuery({ queryKey: ['noc', 'ticketQueue'], queryFn: fetchTicketQueue });
  const liveEventsQ = useQuery({ queryKey: ['noc', 'events'], queryFn: fetchEvents });
  const liveSlaQ = useQuery({ queryKey: ['noc', 'slaCompliance'], queryFn: fetchSlaCompliance });

  // No devices anywhere and none on the board: every panel shows the sample.
  const noDevices = useNoDevices();
  const isDemo = noDevices && liveHealthQ.data?.devices.total_devices === 0;
  const sample = <T,>(data: T) => ({ data, isLoading: false, error: null });
  const healthQ = isDemo ? sample(DEMO_NOC.health) : liveHealthQ;
  const alarmsQ = isDemo ? sample(DEMO_NOC.alarms) : liveAlarmsQ;
  const outagesQ = isDemo ? sample(DEMO_NOC.outages) : liveOutagesQ;
  const queueQ = isDemo ? sample(DEMO_NOC.queue) : liveQueueQ;
  const eventsQ = isDemo ? sample(DEMO_NOC.events) : liveEventsQ;
  const slaQ = isDemo ? sample(DEMO_NOC.sla) : liveSlaQ;

  const gridStyle: React.CSSProperties = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
    gap: 16,
  };

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('noc.title')}</h1>
      </div>
      {isDemo && <DemoDataNote />}

      <div style={gridStyle}>
        {/* Panel 1: Network Health */}
        <Panel
          title={t('noc.networkHealth')}
          loading={healthQ.isLoading}
          error={!!healthQ.error}
        >
          {healthQ.data && (
            <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--success)' }}>
                  {healthQ.data.devices.up}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('noc.devicesUp')}</div>
              </div>
              <div>
                <div style={{ fontSize: '2rem', fontWeight: 700, color: 'var(--danger)' }}>
                  {healthQ.data.devices.down}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('noc.devicesDown')}</div>
              </div>
              {healthQ.data.devices.warning > 0 && (
                <div>
                  <div style={{ fontSize: '2rem', fontWeight: 700, color: '#d97706' }}>
                    {healthQ.data.devices.warning}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('noc.devicesWarning')}</div>
                </div>
              )}
              <div>
                <div style={{ fontSize: '2rem', fontWeight: 700 }}>
                  {healthQ.data.devices.total_devices}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('noc.devicesTotal')}</div>
              </div>
            </div>
          )}
        </Panel>

        {/* Panel 2: Active Alarms */}
        <Panel
          title={t('noc.alarms')}
          loading={alarmsQ.isLoading}
          error={!!alarmsQ.error}
        >
          {alarmsQ.data && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {alarmsQ.data.data.length === 0 ? (
                <span style={{ color: 'var(--text-secondary)' }}>{t('common.noResults')}</span>
              ) : (
                alarmsQ.data.data.map(a => (
                  <div key={a.severity} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <SeverityBadge severity={a.severity} />
                    <span style={{ fontWeight: 700, fontSize: '1.1rem' }}>{a.count}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </Panel>

        {/* Panel 3: Ongoing Outages */}
        <Panel
          title={t('noc.outages')}
          loading={outagesQ.isLoading}
          error={!!outagesQ.error}
        >
          {outagesQ.data && (
            outagesQ.data.data.length === 0 ? (
              <span style={{ color: 'var(--success)' }}>{t('noc.noOutages')}</span>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {outagesQ.data.data.slice(0, 5).map(o => (
                  <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: '0.85rem', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.title}</span>
                    <SeverityBadge severity={o.severity} />
                  </div>
                ))}
              </div>
            )
          )}
        </Panel>

        {/* Panel 4: Ticket Queue */}
        <Panel
          title={t('noc.ticketQueue')}
          loading={queueQ.isLoading}
          error={!!queueQ.error}
        >
          {queueQ.data && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {queueQ.data.data.length === 0 ? (
                <span style={{ color: 'var(--text-secondary)' }}>{t('common.noResults')}</span>
              ) : (
                queueQ.data.data.map(q => (
                  <div key={q.status} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.85rem', textTransform: 'capitalize' }}>{q.status.replace(/_/g, ' ')}</span>
                    <span style={{ fontWeight: 700 }}>{q.count}</span>
                  </div>
                ))
              )}
            </div>
          )}
        </Panel>

        {/* Panel 5: Recent Events */}
        <Panel
          title={t('noc.events')}
          loading={eventsQ.isLoading}
          error={!!eventsQ.error}
        >
          {eventsQ.data && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {eventsQ.data.data.length === 0 ? (
                <span style={{ color: 'var(--text-secondary)' }}>{t('common.noResults')}</span>
              ) : (
                eventsQ.data.data.slice(0, 5).map(ev => (
                  <div key={`${ev.event_type}-${ev.id}`} style={{ fontSize: '0.82rem', borderBottom: '1px solid var(--border)', paddingBottom: 4 }}>
                    <div style={{ fontWeight: 600 }}>{ev.event_type}</div>
                    {ev.detail && (
                      <div style={{ color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {ev.detail}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </Panel>

        {/* Panel 6: SLA Compliance */}
        <Panel
          title={t('noc.slaCompliance')}
          loading={slaQ.isLoading}
          error={!!slaQ.error}
        >
          {slaQ.data && (
            <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '2rem', fontWeight: 700, color: slaQ.data.compliance_pct >= 90 ? 'var(--success)' : 'var(--danger)' }}>
                  {`${slaQ.data.compliance_pct.toFixed(1)}%`}
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('noc.compliancePct')}</div>
              </div>
              <div>
                <div style={{ fontSize: '1.5rem', fontWeight: 700 }}>{slaQ.data.total}</div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('ui.nocDashboard.total')}</div>
              </div>
              {slaQ.data.non_compliant > 0 && (
                <div>
                  <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--danger)' }}>{slaQ.data.non_compliant}</div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{t('ui.nocDashboard.breached')}</div>
                </div>
              )}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
