// =============================================================================
// VigaBSS 5.0 — NAS Detail
// =============================================================================
// Route: /nas/:id
// Data: GET /nas/{id} via REST api client
// IMPORTANT: Never display api_password_encrypted or any secret field.
// =============================================================================

import { useState } from 'react';
import { useParams, Link, useNavigate, useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LoadError, loadErrorText } from '@/api/errors';
import { SummaryTiles, countText, type SummaryTile } from '@/components/SummaryTiles';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { NasWireguardModal } from './NasWireguardModal';
// Shared NAS action modals/helpers — the per-device actions live on this page now,
// not in the list (which only navigates here).
import { type Nas, SeedModal, NasModal, ConfirmDialog, deleteNas } from './NasList';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// The NAS record shape is the shared `Nas` type imported from NasList (the GET
// /nas/:id response never includes api_password_encrypted / secret).

interface ConnectionLogRow {
  id: number;
  username: string | null;
  ip_address: string | null;
  mac: string | null; // calling_station_id AS mac (FE2-11)
  nas_port_id: string | null;
}

interface ListResp<T> { data: T[]; }

interface WgTunnelRecord {
  id?: number;
  interface_name?: string;
  tunnel_address?: string | null;
  nas_public_key?: string | null;
  nas_config_method?: string | null;
  routed_subnets?: string[] | null;
  state?: string | null;
  server_peer_synced?: boolean;
  last_handshake_at?: string | null;
  last_error?: string | null;
  provisioned_at?: string | null;
}

interface WgTunnelResponse {
  tunnel: WgTunnelRecord | null;
  serverPublicKey?: string | null;
  serverEndpoint?: string | null;
  serverTunnelIp?: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const s = String(dateStr).trim();
  const n = Number(s);
  const d = /^\d{10,}$/.test(s) ? new Date(n < 1e12 ? n * 1000 : n) : new Date(s);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const STATUS_COLORS: StatusColors = {
  active:   { bg: 'var(--success-soft)', color: 'var(--success)' },
  inactive: { bg: 'var(--bg-subtle)', color: 'var(--text-muted)' },
  up:       { bg: 'var(--success-soft)', color: 'var(--success)' },
  down:     { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  unknown:  { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
};

function WgStateBadge({ state }: { state: string | null | undefined }) {
  const colorMap: Record<string, { bg: string; color: string }> = {
    active:   { bg: 'var(--success-soft)', color: 'var(--success)' },
    manual:   { bg: 'var(--info-soft)', color: 'var(--info)' },
    pending:  { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    degraded: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    error:    { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    disabled: { bg: 'var(--bg-subtle)', color: 'var(--text-muted)' },
  };
  const s = colorMap[state ?? ''] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{ background: s.bg, color: s.color, padding: '2px 8px', borderRadius: 12, fontSize: '0.72rem', fontWeight: 600, textTransform: 'capitalize' }}>
      {state ?? 'none'}
    </span>
  );
}

function InfoRow({ label, value, mono }: { label: string; value: string | null | undefined; mono?: boolean }) {
  if (!value) return null;
  return (
    <div style={styles.infoRow}>
      <span style={styles.infoLabel}>{label}</span>
      <span style={{ ...styles.infoValue, ...(mono ? { fontFamily: 'monospace' } : {}) }}>{value}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

type TabId = 'overview' | 'health' | 'sessions' | 'wireguard';

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

type MoveResult = { ip_address?: string; radius_address?: string; other_radius_clients?: number };

/**
 * Shown on the Tunnel tab of a router registered by its own address: it sends
 * RADIUS to the server's public IP, which has to be changed by hand if the
 * installation moves. The button moves it into the tunnel.
 */
export function RadiusOutsideTunnel({ nasId, hasTunnel, hubAddress, onMoved }: {
  nasId: number; hasTunnel: boolean; hubAddress: string | null; onMoved: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<MoveResult | null>(null);

  async function move(byHand: boolean) {
    setBusy(true);
    setError(null);
    const res = await api.POST('/nas/{id}/use-tunnel', { params: { path: { id: nasId } }, body: { manual: byHand } });
    setBusy(false);
    const failure = (res as { error?: { error?: { code?: string; message?: string } } }).error;
    if (failure) {
      if (failure.error?.code === 'MANUAL_CHANGE_REQUIRED') { setManual(true); return; }
      setError(failure.error?.message || t('nasDetail.tunnel.outsideFailed'));
      return;
    }
    setDone((res.data as { data?: MoveResult } | undefined)?.data ?? {});
    onMoved();
  }

  const box = { padding: '0.75rem 1rem', marginBottom: '1rem', borderRadius: 6, fontSize: '0.85rem', border: '1px solid var(--warning-border, var(--border))', background: 'var(--warning-soft)' } as const;
  if (done) {
    return (
      <div role="status" style={{ ...box, background: 'var(--success-soft)', borderColor: 'var(--border)' }}>
        <p style={{ margin: 0 }}>{t('nasDetail.tunnel.outsideDone', { address: done.ip_address, radius: done.radius_address })}</p>
        {(done.other_radius_clients ?? 0) > 0 && (
          <p style={{ margin: '0.5rem 0 0' }}>{t('nasDetail.tunnel.outsideOthers', { count: done.other_radius_clients })}</p>
        )}
      </div>
    );
  }
  return (
    <div style={box}>
      <strong>{t('nasDetail.tunnel.outsideTitle')}</strong>
      <p style={{ margin: '0.35rem 0 0.6rem' }}>{t('nasDetail.tunnel.outsideWhat')}</p>
      {!hasTunnel ? (
        <p style={{ margin: 0 }}>{t('nasDetail.tunnel.outsideNeedsTunnel')}</p>
      ) : manual ? (
        <>
          <p style={{ margin: '0 0 0.6rem' }}>{t('nasDetail.tunnel.outsideManual', { address: hubAddress ?? '' })}</p>
          <button type="button" style={styles.actionBtn} disabled={busy} onClick={() => void move(true)}>
            {t('nasDetail.tunnel.outsideManualConfirm')}
          </button>
        </>
      ) : (
        <button type="button" style={styles.actionBtn} disabled={busy} onClick={() => void move(false)}>
          {t('nasDetail.tunnel.outsideButton')}
        </button>
      )}
      {error && <p role="alert" style={{ margin: '0.6rem 0 0', color: 'var(--danger)' }}>{error}</p>}
    </div>
  );
}

export function NasDetail() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  // A router behind NAT was just added: open its tunnel tab with the setup
  // script, which is the next thing to do with it.
  const setupTunnel = (useLocation().state as { setupTunnel?: boolean } | null)?.setupTunnel === true;
  const [activeTab, setActiveTab] = useState<TabId>(setupTunnel ? 'wireguard' : 'overview');
  const [actionResult, setActionResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState<string | null>(null);
  // Where to render the action feedback so it appears next to the button that ran:
  // 'header' for Seed/VoIP, 'health' for Run-health-check / Test-connection.
  const [actionKind, setActionKind] = useState<'header' | 'health' | null>(null);
  const [showWgModal, setShowWgModal] = useState(setupTunnel);
  const [showSeed, setShowSeed] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [showRemoveVoip, setShowRemoveVoip] = useState(false);
  const [voipMenu, setVoipMenu] = useState(false);

  // Mirror the backend route guards: health-check requires nas.health,
  // seed/test/voip/edit require devices.update, delete requires devices.delete.
  // The probe writes health status: nas.health_check, not the read slug (DB-23).
  const canHealthCheck = can(user, 'nas.health_check');
  const canTestConn = can(user, 'devices.update');
  const canManage = can(user, 'devices.update');
  const canDelete = can(user, 'devices.delete');

  const TABS: { id: TabId; label: string }[] = [
    { id: 'overview',   label: t('nasDetail.tabs.overview') },
    { id: 'health',     label: t('nasDetail.tabs.health') },
    { id: 'sessions',   label: t('nasDetail.tabs.liveSessions') },
    { id: 'wireguard',  label: t('nasDetail.tabs.tunnel') },
  ];

  const { data: nas, isLoading, error } = useQuery({
    queryKey: ['nas-detail', id],
    queryFn: async () => {
      const res = await api.GET('/nas/{id}', { params: { path: { id: Number(id) } } });
      if ((res as { error?: unknown }).error) throw new LoadError((res as { response?: Response }).response?.status ?? 0);
      const d = (res as { data: unknown }).data;
      return (((d as { data?: Nas }).data) ?? d) as Nas;
    },
    enabled: Boolean(id),
  });

  const { data: sessions } = useQuery({
    queryKey: ['nas-sessions', id, nas?.ip_address],
    queryFn: async () => {
      if (!nas?.ip_address) return [];
      const res = await api.GET('/connection-logs/active', {
        params: { query: { nas_ip_address: nas.ip_address, limit: 50 } },
      });
      if ((res as { error?: unknown }).error) return [];
      const d = (res as { data: unknown }).data as ListResp<ConnectionLogRow> | ConnectionLogRow[];
      return Array.isArray(d) ? d : (d as ListResp<ConnectionLogRow>).data ?? [];
    },
    enabled: Boolean(id) && Boolean(nas?.ip_address) && (activeTab === 'sessions' || activeTab === 'overview'),
  });

  const { data: wgData, refetch: refetchWg } = useQuery({
    queryKey: ['nas-wg', id],
    queryFn: async () => {
      const res = await api.GET('/nas/{id}/wg', {
        params: { path: { id: Number(id) } },
      });
      if ((res as { error?: unknown }).error) return null;
      const d = (res as { data: unknown }).data;
      return (((d as { data?: WgTunnelResponse }).data) ?? d) as WgTunnelResponse;
    },
    // Always fetch: the WG tab needs the tunnel, and the Seed modal needs
    // serverTunnelIp to default the RADIUS address to the hub over the tunnel.
    enabled: Boolean(id),
  });

  async function runHealthCheck() {
    setActionPending('health-check');
    setActionKind('health');
    setActionResult(null);
    setActionError(null);
    try {
      const res = await api.POST('/nas/{id}/health-check', {
        params: { path: { id: Number(id) } },
      });
      if ((res as { error?: unknown }).error) {
        const msg = ((res as { error: { error?: { message?: string } } }).error?.error?.message) ?? 'Health check failed';
        setActionError(msg);
      } else {
        const d = (res as { data: unknown }).data;
        setActionResult(JSON.stringify(d, null, 2));
        queryClient.invalidateQueries({ queryKey: ['nas-detail', id] });
      }
    } catch {
      setActionError('Health check request failed.');
    } finally {
      setActionPending(null);
    }
  }

  async function runTestConnection() {
    setActionPending('test-connection');
    setActionKind('health');
    setActionResult(null);
    setActionError(null);
    try {
      const res = await api.POST('/nas/{id}/test-connection', {
        params: { path: { id: Number(id) } },
      });
      if ((res as { error?: unknown }).error) {
        const msg = ((res as { error: { error?: { message?: string } } }).error?.error?.message) ?? 'Connection test failed';
        setActionError(msg);
      } else {
        const d = (res as { data: unknown }).data;
        setActionResult(JSON.stringify(d, null, 2));
      }
    } catch {
      setActionError('Connection test request failed.');
    } finally {
      setActionPending(null);
    }
  }

  // The way back from seeding real-time priority: removes what VigaBSS put on
  // the router for it (rules, queue, list entries) and nothing else.
  async function runVoipRemove() {
    setActionPending('voip-remove');
    setActionKind('header');
    setActionResult(null);
    setActionError(null);
    try {
      const res = (await api.DELETE('/nas/{id}/realtime-priority', {
        params: { path: { id: Number(id) } },
      })) as {
        data?: { data?: { removed?: boolean; mangle?: number; queues?: number; addresses?: number; kept_addresses?: number } };
        error?: { error?: { message?: string } };
      };
      if (res.error) {
        setActionError(res.error?.error?.message ?? t('nasVoip.removeFailed'));
        return;
      }
      const d = res.data?.data ?? {};
      setActionResult(d.removed
        ? t('nasVoip.removed', { rules: d.mangle ?? 0, queues: d.queues ?? 0, addresses: d.addresses ?? 0, kept: d.kept_addresses ?? 0 })
        : t('nasVoip.nothingToRemove'));
    } catch {
      setActionError(t('nasVoip.removeFailed'));
    } finally {
      setActionPending(null);
    }
  }

  async function runVoipRefresh() {
    setActionPending('voip-refresh');
    setActionKind('header');
    setActionResult(null);
    setActionError(null);
    try {
      const res = (await api.POST('/nas/{id}/voip/refresh', {
        params: { path: { id: Number(id) } },
      })) as {
        data?: { data?: { added?: number; removed?: number; kept?: number; ranges?: number; skipped?: boolean; reason?: string } };
        error?: { error?: { message?: string } };
      };
      if (res.error) {
        setActionError(res.error?.error?.message ?? 'VoIP refresh failed — router unreachable');
        return;
      }
      const d = res.data?.data ?? {};
      setActionResult(d.skipped
        ? `Skipped: ${d.reason ?? 'real-time priority not seeded on this NAS'}`
        : `VoIP ranges reconciled — added ${d.added ?? 0}, removed ${d.removed ?? 0}, kept ${d.kept ?? 0} (of ${d.ranges ?? 0} ranges)`);
    } catch {
      setActionError('VoIP refresh request failed.');
    } finally {
      setActionPending(null);
    }
  }

  async function handleDelete() {
    try {
      await deleteNas(Number(id));
      // Invalidate the list cache so the soft-deleted NAS doesn't linger on /nas
      // (this ran in the old inline-list delete; keep it now that delete lives here).
      queryClient.invalidateQueries({ queryKey: ['nas'] });
      navigate('/nas');
    } catch {
      setShowDelete(false);
      setActionError('Failed to delete this NAS.');
    }
  }


  // Overview: the key facts of this NAS, each tile opening the tab behind it.
  const tunnel = wgData?.tunnel ?? null;
  const overviewTiles: SummaryTile[] = [
    {
      key: 'health',
      label: t('nasDetail.overview.reachable'),
      value: t(`nasDetail.overview.health.${nas?.health_status === 'up' || nas?.health_status === 'down' ? nas.health_status : 'unknown'}`),
      note: nas?.maintenance_mode
        ? t('nasDetail.overview.maintenance')
        : nas?.last_health_check_at ? t('nasDetail.overview.checked', { date: fmt(nas.last_health_check_at) }) : t('nasDetail.overview.neverChecked'),
      tone: nas?.health_status === 'up' ? 'ok' : nas?.health_status === 'down' ? 'bad' : undefined,
      onOpen: () => setActiveTab('health'),
    },
    {
      key: 'sessions',
      label: t('nasDetail.overview.activeSessions'),
      value: countText(sessions, 50),
      onOpen: () => setActiveTab('sessions'),
    },
    {
      key: 'tunnel',
      label: t('nasDetail.overview.tunnel'),
      value: tunnel ? String(tunnel.state ?? '—') : t('nasDetail.overview.noTunnel'),
      note: tunnel?.last_handshake_at ? t('nasDetail.overview.lastContact', { date: fmt(tunnel.last_handshake_at) }) : undefined,
      tone: tunnel?.state === 'active' ? 'ok' : tunnel?.state === 'degraded' || tunnel?.state === 'error' ? 'bad' : undefined,
      onOpen: () => setActiveTab('wireguard'),
    },
  ];
  if (isLoading) {
    return <div style={styles.page}><p style={styles.msg}>{t('nasDetail.loading')}</p></div>;
  }

  if (error || !nas) {
    return (
      <div style={styles.page}>
        <p style={styles.msgError}>{loadErrorText(error, t('nasDetail.notFound'), t)}</p>
        <Link to="/nas" style={styles.backLink}>← {t('nasDetail.backToList')}</Link>
      </div>
    );
  }

  // Shared action feedback — rendered next to whichever button triggered it.
  const feedback = (actionError || actionResult) ? (
    <div style={{ marginBottom: '0.75rem' }}>
      {actionError && <div style={styles.feedbackError}>{actionError}</div>}
      {actionResult && <pre style={styles.feedbackResult}>{actionResult}</pre>}
    </div>
  ) : null;

  return (
    <div style={styles.page}>
      {/* Breadcrumb */}
      <div style={styles.breadcrumb}>
        <Link to="/nas" style={styles.breadcrumbLink}>{t('ui.nasDetail.nasDevices')}</Link>
        <span style={styles.breadcrumbSep}>›</span>
        <span style={styles.breadcrumbCurrent}>{nas.name}</span>
      </div>

      {/* Header */}
      <div style={styles.header}>
        <div>
          <h1 style={styles.title}>{nas.name}</h1>
          <div style={styles.headerMeta}>
            <StatusBadge status={nas.status} colors={STATUS_COLORS} />
            <span style={styles.idLabel}>ID #{nas.id}</span>
          </div>
        </div>
        {/* Per-device actions (moved here from the NAS list) */}
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' as const }}>
          {canManage && (
            <button style={styles.actionBtn} onClick={() => setShowSeed(true)} title={t('ui.nasDetail.seedRadiusPppAaaCoa')}>
              {t('ui.nasDetail.seed')}
            </button>
          )}
          {canManage && (
            <div style={{ position: 'relative' }}>
              <button
                style={styles.actionBtn}
                onClick={() => setVoipMenu(open => !open)}
                disabled={actionPending !== null}
                aria-haspopup="menu"
                aria-expanded={voipMenu}
                title={t('nasVoip.menuTitle')}
              >
                {actionPending === 'voip-refresh' || actionPending === 'voip-remove' ? 'VoIP…' : 'VoIP ▾'}
              </button>
              {voipMenu && (
                <div role="menu" style={styles.voipMenu}>
                  <button role="menuitem" style={styles.voipMenuItem} title={t('ui.nasDetail.refreshTheVigabssVoipRtc')} onClick={() => { setVoipMenu(false); void runVoipRefresh(); }}>
                    {t('nasVoip.refresh')}
                  </button>
                  <button role="menuitem" style={{ ...styles.voipMenuItem, color: 'var(--danger)' }} title={t('nasVoip.removeTitle')} onClick={() => { setVoipMenu(false); setShowRemoveVoip(true); }}>
                    {t('nasVoip.remove')}
                  </button>
                </div>
              )}
            </div>
          )}
          {canManage && (
            <button style={styles.actionBtn} onClick={() => setShowEdit(true)} title={t('ui.nasDetail.editThisNas')}>
              {t('ui.nasDetail.edit')}
            </button>
          )}
          {canDelete && (
            <button style={{ ...styles.actionBtn, color: 'var(--danger)', borderColor: '#fecaca' }} onClick={() => setShowDelete(true)} title={t('ui.nasDetail.deleteThisNas')}>
              {t('ui.nasDetail.delete')}
            </button>
          )}
        </div>
      </div>

      {/* Header-action feedback (Seed / VoIP) renders here, right below the buttons */}
      {actionKind === 'header' && feedback}

      {/* Info card */}
      <div style={styles.infoCard}>
        <div style={styles.infoGrid}>
          <InfoRow label={t('nasDetail.fields.ipAddress')}         value={nas.ip_address}                          mono />
          <InfoRow label={t('nasDetail.fields.ipv6Address')}       value={nas.ipv6_address}                         mono />
          <InfoRow label={t('nasDetail.fields.type')}              value={nas.type}                                 />
          <InfoRow label={t('nasDetail.fields.ports')}             value={nas.ports != null ? String(nas.ports) : null} />
          <InfoRow label={t('nasDetail.fields.coaPort')}           value={nas.coa_port != null ? String(nas.coa_port) : null} />
          <InfoRow label={t('nasDetail.fields.location')}          value={nas.location}                             />
          <InfoRow label={t('nasDetail.fields.siteId')}            value={nas.site_id != null ? String(nas.site_id) : null} />
          <InfoRow label={t('nasDetail.fields.healthStatus')}      value={nas.health_status}                        />
          <InfoRow label={t('nasDetail.fields.lastHealthCheckAt')} value={fmt(nas.last_health_check_at)}            />
          <InfoRow label={t('nasDetail.fields.apiPort')}           value={nas.api_port != null ? String(nas.api_port) : null} />
          <InfoRow label={t('nasDetail.fields.apiUsername')}       value={nas.api_username}                         />
          <InfoRow label={t('nasDetail.fields.apiUseTls')}         value={nas.api_use_tls != null ? (nas.api_use_tls ? 'Yes' : 'No') : null} />
          <InfoRow
            label={t('nasDetail.fields.maintenanceMode')}
            value={Boolean(nas.maintenance_mode)
              ? t('nasDetail.maintenanceMode.enabled')
              : t('nasDetail.maintenanceMode.disabled')}
          />
        </div>

        {Boolean(nas.maintenance_mode) && (
          <p style={{
            margin: '0 0 1rem',
            padding: '0.65rem 0.8rem',
            border: '1px solid #c7d2fe',
            borderRadius: 7,
            background: '#eef2ff',
            color: '#3730a3',
            fontSize: '0.82rem',
            lineHeight: 1.45,
          }}>
            <strong>{t('nasDetail.maintenanceMode.enabled')}:</strong>{' '}
            {t('nasDetail.maintenanceMode.hint')}
          </p>
        )}
        {nas.site_id && (
          <div style={{ marginTop: '0.75rem', fontSize: '0.85rem' }}>
            <Link to={`/sites/${nas.site_id}`} style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 500 }}>
              {t('nasDetail.viewSite')} →
            </Link>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div style={styles.tabBar}>
        {TABS.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{ ...styles.tabBtn, ...(activeTab === tab.id ? styles.tabBtnActive : {}) }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div style={styles.tabContent}>
        {activeTab === 'overview' && (
          <SummaryTiles tiles={overviewTiles} />
        )}

        {activeTab === 'health' && (
          <div style={{ padding: '1.25rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1rem' }}>
              <StatusBadge status={nas.health_status} colors={STATUS_COLORS} />
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                {t('nasDetail.health.lastCheck')}: {fmt(nas.last_health_check_at)}
              </span>
            </div>

            {(canHealthCheck || canTestConn) && (
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
                {canHealthCheck && (
                  <button
                    style={styles.actionBtn}
                    onClick={runHealthCheck}
                    disabled={actionPending !== null}
                  >
                    {actionPending === 'health-check' ? t('nasDetail.health.running') : t('nasDetail.health.runHealthCheck')}
                  </button>
                )}
                {canTestConn && (
                  <button
                    style={styles.actionBtn}
                    onClick={runTestConnection}
                    disabled={actionPending !== null}
                  >
                    {actionPending === 'test-connection' ? t('nasDetail.health.running') : t('nasDetail.health.testConnection')}
                  </button>
                )}
              </div>
            )}

            {actionKind === 'health' && feedback}
          </div>
        )}

        {activeTab === 'sessions' && (
          <div style={{ overflowX: 'auto' }}>
            {!sessions?.length ? (
              <p style={styles.msg}>{t('nasDetail.sessions.empty')}</p>
            ) : (
              <table style={styles.table}>
                <thead>
                  <tr>
                    {[t('nasDetail.sessions.username'), t('nasDetail.sessions.ipAddress'), t('nasDetail.sessions.macAddress'), t('nasDetail.sessions.nasPortId')].map(h => (
                      <th key={h} style={styles.th}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(sessions ?? []).map(s => (
                    <tr key={s.id} style={styles.tr}>
                      <td style={styles.td}>{s.username ?? '—'}</td>
                      <td style={{ ...styles.td, fontFamily: 'monospace' }}>{s.ip_address ?? '—'}</td>
                      <td style={{ ...styles.td, fontFamily: 'monospace' }}>{s.mac ?? '—'}</td>
                      <td style={styles.td}>{s.nas_port_id ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeTab === 'wireguard' && (() => {
          const wgTunnel = wgData?.tunnel ?? null;
          const serverPublicKey = wgData?.serverPublicKey ?? null;
          const serverEndpoint = wgData?.serverEndpoint ?? null;
          const serverTunnelIp = wgData?.serverTunnelIp ?? null;
          return (
            <div style={{ padding: '1.25rem' }}>
              {nas.access_mode !== 'nated' && canManage && (
                <RadiusOutsideTunnel
                  nasId={nas.id}
                  hasTunnel={Boolean(wgTunnel)}
                  hubAddress={serverTunnelIp}
                  onMoved={() => {
                    void queryClient.invalidateQueries({ queryKey: ['nas-detail', id] });
                    void queryClient.invalidateQueries({ queryKey: ['nas'] });
                    void refetchWg();
                  }}
                />
              )}
              {!wgTunnel ? (
                /* No tunnel provisioned yet */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
                    {t('nasDetail.tunnel.notProvisioned')}
                  </p>
                  {can(user, 'devices.update') && (
                    <button style={styles.actionBtn} onClick={() => setShowWgModal(true)}>
                      {t('nasDetail.tunnel.configure')}
                    </button>
                  )}
                </div>
              ) : (
                /* Tunnel exists — show details */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                  {/* State + actions row */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' as const }}>
                    <WgStateBadge state={wgTunnel.state} />
                    {can(user, 'devices.update') && (
                      <button style={styles.actionBtn} onClick={() => setShowWgModal(true)}>
                        {t('nasDetail.tunnel.rebootstrap')}
                      </button>
                    )}
                  </div>

                  {/* Key-value details */}
                  <div style={styles.infoGrid}>
                    <InfoRow label={t('nasDetail.tunnel.tunnelIp')}      value={wgTunnel.tunnel_address}   mono />
                    <InfoRow label={t('ui.nasDetail.vigabssHubIp')}                     value={serverTunnelIp}            mono />
                    <InfoRow label={t('nasDetail.tunnel.configMethod')}    value={wgTunnel.nas_config_method} />
                    <InfoRow label={t('nasDetail.tunnel.serverPublicKey')} value={serverPublicKey}            mono />
                    <InfoRow label={t('nasDetail.tunnel.endpoint')}        value={serverEndpoint}            mono />
                    <InfoRow label={t('nasDetail.tunnel.lastHandshake')}   value={fmt(wgTunnel.last_handshake_at)} />
                    <InfoRow label={t('nasDetail.tunnel.provisionedAt')}   value={fmt(wgTunnel.provisioned_at)} />
                  </div>

                  {/* Routed subnets */}
                  {Array.isArray(wgTunnel.routed_subnets) && wgTunnel.routed_subnets.length > 0 && (
                    <div>
                      <p style={{ margin: '0 0 0.4rem', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.04em', color: 'var(--text-dimmed)' }}>
                        {t('nasDetail.tunnel.routedSubnets')}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 6 }}>
                        {wgTunnel.routed_subnets.map(s => (
                          <span
                            key={s}
                            style={{ fontFamily: 'monospace', fontSize: '0.82rem', background: 'var(--bg-subtle, #f3f4f6)', padding: '2px 8px', borderRadius: 4, color: 'var(--text-secondary)' }}
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Last error */}
                  {wgTunnel.last_error && (
                    <div style={{ padding: '0.65rem', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', borderRadius: 6, color: 'var(--danger)', fontSize: '0.82rem' }}>
                      <strong>{t('nasDetail.tunnel.lastError')}:</strong> {wgTunnel.last_error}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* WireGuard provisioning modal */}
      {showWgModal && nas && (
        <NasWireguardModal
          nas={nas}
          onClose={() => {
            setShowWgModal(false);
            refetchWg();
          }}
        />
      )}

      {/* Seed — RADIUS address defaults to the hub tunnel IP so RADIUS rides the WG tunnel */}
      {showSeed && nas && (
        <SeedModal
          nas={nas}
          // Only for a router registered by its tunnel address: RADIUS that a
          // directly registered router sent into the tunnel would arrive from
          // an address the server does not know it by.
          defaultRadiusAddress={nas.access_mode === 'nated' ? wgData?.serverTunnelIp ?? undefined : undefined}
          onClose={() => setShowSeed(false)}
        />
      )}

      {/* Edit */}
      {showEdit && nas && (
        <NasModal
          nas={nas}
          onClose={() => setShowEdit(false)}
          onSaved={() => {
            // Refresh both the detail view and the list (name/status may have changed).
            queryClient.invalidateQueries({ queryKey: ['nas-detail', id] });
            queryClient.invalidateQueries({ queryKey: ['nas'] });
          }}
        />
      )}

      {showRemoveVoip && (
        <ConfirmDialog
          message={t('nasVoip.removeConfirm')}
          onConfirm={() => { setShowRemoveVoip(false); void runVoipRemove(); }}
          onCancel={() => setShowRemoveVoip(false)}
        />
      )}

      {/* Delete → soft-delete then back to the list */}
      {showDelete && (
        <ConfirmDialog
          message="Delete this NAS? It will be soft-deleted."
          onConfirm={handleDelete}
          onCancel={() => setShowDelete(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = {
  page: { padding: '2rem', fontFamily: 'var(--font-sans)', maxWidth: 1100 },
  breadcrumb: { display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '1.25rem', fontSize: '0.85rem' },
  breadcrumbLink: { color: 'var(--accent)', textDecoration: 'none', fontWeight: 500 },
  breadcrumbSep:  { color: 'var(--text-dimmed)' },
  breadcrumbCurrent: { color: 'var(--text-secondary)' },
  backLink: { color: 'var(--accent)', textDecoration: 'none', fontWeight: 500, fontSize: '0.85rem' },
  header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '1rem' },
  title:  { margin: '0 0 0.35rem', color: 'var(--text-primary)', fontSize: '1.6rem', fontWeight: 700 },
  headerMeta: { display: 'flex', alignItems: 'center', gap: '0.75rem' },
  idLabel: { color: 'var(--text-dimmed)', fontSize: '0.8rem' },
  infoCard: { background: 'var(--bg-card)', borderRadius: 8, boxShadow: '0 0 0 1px var(--border)', padding: '1rem 1.25rem', marginBottom: '1.5rem' },
  infoGrid: { display: 'grid' as const, gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '0.6rem 1.5rem' },
  // minWidth:0 lets a row shrink inside its grid cell; without it a long mono value
  // (tunnel IP, server endpoint, WG key) overflows and the grid looks broken.
  infoRow:  { display: 'flex', gap: '0.5rem', alignItems: 'baseline', fontSize: '0.85rem', minWidth: 0 },
  infoLabel: { color: 'var(--text-dimmed)', fontSize: '0.75rem', textTransform: 'uppercase' as const, letterSpacing: '0.04em', minWidth: 80, flexShrink: 0 },
  infoValue: { color: 'var(--text-secondary)', minWidth: 0, overflowWrap: 'anywhere' as const },
  tabBar: { display: 'flex', gap: '0.25rem', borderBottom: '2px solid var(--border)', marginBottom: '0' },
  tabBtn: { padding: '0.6rem 1rem', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '0.85rem', color: 'var(--text-muted)', borderBottom: '2px solid transparent', marginBottom: '-2px', fontFamily: 'var(--font-sans)', fontWeight: 500, whiteSpace: 'nowrap' as const, transition: 'color .15s' },
  tabBtnActive: { color: 'var(--accent)', borderBottom: '2px solid var(--accent)', fontWeight: 600 },
  tabContent: { background: 'var(--bg-card)', borderRadius: '0 0 8px 8px', boxShadow: '0 0 0 1px var(--border)', minHeight: 200 },
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: '0.85rem' },
  th: { padding: '0.6rem 0.75rem', textAlign: 'left' as const, color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase' as const, letterSpacing: '0.04em', borderBottom: '2px solid var(--border-subtle)', whiteSpace: 'nowrap' as const },
  tr: { borderBottom: '1px solid var(--border-subtle)' },
  td: { padding: '0.65rem 0.75rem', color: 'var(--text-secondary)', verticalAlign: 'middle' as const },
  msg:      { padding: '2rem 1.5rem', color: 'var(--text-muted)', fontStyle: 'italic' as const, margin: 0 },
  msgError: { padding: '2rem 1.5rem', color: 'var(--danger)', margin: 0 },
  actionBtn: {
    padding: '0.45rem 0.85rem',
    background: 'transparent',
    color: 'var(--text-secondary)',
    border: '1px solid var(--border-strong)',
    borderRadius: 6,
    cursor: 'pointer',
    fontSize: '0.82rem',
    fontWeight: 500,
  } as React.CSSProperties,
  voipMenu: { position: 'absolute', top: '100%', right: 0, marginTop: 4, zIndex: 20, minWidth: 220, display: 'flex', flexDirection: 'column', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', borderRadius: 6, boxShadow: '0 4px 12px rgba(0,0,0,0.25)', padding: 4 } as React.CSSProperties,
  voipMenuItem: { textAlign: 'left', padding: '0.45rem 0.7rem', background: 'transparent', border: 'none', borderRadius: 4, cursor: 'pointer', fontSize: '0.85rem', color: 'var(--text-primary)' } as React.CSSProperties,
  feedbackError: { padding: '0.65rem 0.85rem', background: 'var(--danger-soft)', border: '1px solid var(--danger-border)', borderRadius: 6, color: 'var(--danger)', fontSize: '0.85rem' } as React.CSSProperties,
  feedbackResult: { background: 'var(--bg-subtle, #f9fafb)', border: '1px solid var(--border)', borderRadius: 6, padding: '0.75rem', fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0, whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const },
};
