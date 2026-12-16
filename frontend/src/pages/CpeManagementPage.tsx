// =============================================================================
// VigaBSS 5.0 — CPE Management Page (§8.1)
// =============================================================================
// Tabbed page:
//   Tab 1: CPE Devices  — list with status badge, manufacturer, model, last inform
//   Tab 2: Firmware Versions — list/create/delete
//   Tab 3: Firmware Campaigns — list/create with status tracking
// =============================================================================

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { styles, modalStyles, RequiredMark } from './crudStyles';
import { parseApiError } from '@/api/errors';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useTabParam } from '@/lib/useTabParam';
import { CpeProfilesPage } from './CpeProfilesPage';
import { CpeDiagnosticsPage } from './CpeDiagnosticsPage';
import { CpeInventoryPage } from './CpeInventoryPage';
import { RouterPanel } from '@/components/RouterPanel';
import { RouterConnectionPanel } from '@/components/RouterConnectionPanel';
import { Modal } from '@/components/ui';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CpeDevice {
  id: number;
  serial_number: string;
  oui: string;
  manufacturer: string | null;
  model_name: string | null;
  status: string;
  last_inform_at: string | null;
  last_inform_ip: string | null;
  wan_ip: string | null;
  cpe_profile_id: number | null;
  contract_id: number | null;
  organization_id: number | null;
}

interface CpeDeviceListResponse {
  data: CpeDevice[];
  meta: { total: number; page: number; limit: number };
}

interface FirmwareVersion {
  id: number;
  manufacturer: string;
  model_name: string;
  version: string;
  firmware_url: string;
  is_stable: number;
  checksum_type: string | null;
  release_notes: string | null;
}

interface FirmwareVersionListResponse {
  data: FirmwareVersion[];
  meta: { total: number; page: number; limit: number };
}

interface FirmwareCampaign {
  id: number;
  name: string;
  firmware_version_id: number;
  firmware_version_label?: string;
  status: string;
  scheduled_at: string | null;
  total_devices: number;
  completed_devices: number;
  failed_devices: number;
}

interface FirmwareCampaignListResponse {
  data: FirmwareCampaign[];
  meta: { total: number; page: number; limit: number };
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAGE_SIZE = 25;
function statusColor(status: string): string {
  switch (status) {
    case 'active': return '#16a34a';
    case 'provisioning': return '#2563eb';
    case 'new': return '#9ca3af';
    case 'error': return '#dc2626';
    case 'offline': return '#6b7280';
    case 'running': return '#2563eb';
    case 'done': return '#16a34a';
    case 'failed': return '#dc2626';
    case 'cancelled': return '#9ca3af';
    default: return '#9ca3af';
  }
}

// ---------------------------------------------------------------------------
// Tab bar
// ---------------------------------------------------------------------------

const tabStyle = (active: boolean) => ({
  padding: '8px 20px',
  borderRadius: 6,
  border: 'none',
  cursor: 'pointer',
  fontWeight: active ? 600 : 400,
  background: active ? '#2563eb' : 'var(--bg-subtle)',
  color: active ? '#fff' : 'var(--text-secondary)',
  marginRight: 8,
});

// ---------------------------------------------------------------------------
// Devices Tab
// ---------------------------------------------------------------------------

function DevicesTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [opened, setOpened] = useState<CpeDevice | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ serial_number: '', oui: '', manufacturer: '', model_name: '' });
  const [createError, setCreateError] = useState('');

  const { data, isLoading, error } = useQuery<CpeDeviceListResponse>({
    queryKey: ['cpe-devices', page],
    queryFn: async () => {
      const res = await api.GET('/cpe-management/devices', {
        params: { query: { page, limit: PAGE_SIZE } },
      });
      if ((res as { error?: unknown }).error) throw new Error('Failed to load devices');
      return (res as { data: unknown }).data as unknown as CpeDeviceListResponse;
    },
  });

  const createMut = useMutation({
    mutationFn: async (body: typeof form) => {
      const res = await api.POST('/cpe-management/devices', { body });
      if ((res as { error?: unknown }).error) throw new Error('Create failed');
      return (res as { data: unknown }).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cpe-devices'] });
      setShowCreate(false);
      setForm({ serial_number: '', oui: '', manufacturer: '', model_name: '' });
    },
    onError: (e: Error) => setCreateError(e.message),
  });

  // The server refuses to delete an installed or inventory-tracked unit and
  // says which flow to use (FE2-04); show that instead of failing silently.
  const [deleteError, setDeleteError] = useState('');
  const deleteMut = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await api.DELETE('/cpe-management/devices/{id}', { params: { path: { id } } }) as { error?: { error?: { message?: string } } };
      if (error) throw new Error(error.error?.message || 'Could not delete the device');
    },
    onSuccess: () => { setDeleteError(''); qc.invalidateQueries({ queryKey: ['cpe-devices'] }); },
    onError: (e: Error) => setDeleteError(e.message),
  });

  const devices = data?.data ?? [];
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <span style={{ color: 'var(--text-muted)' }}>{total} {t('cpeManagement.devices.title')}</span>
        <button style={styles.btnPrimary} onClick={() => setShowCreate(true)}>
          + {t('cpeManagement.devices.newDevice')}
        </button>
      </div>

      {deleteError && <p role="alert" style={{ color: 'var(--danger)' }}>{deleteError}</p>}
      {isLoading && <p>{t('common.loading')}</p>}
      {error && <p style={{ color: 'var(--danger)' }}>{t('cpeManagement.devices.error')}</p>}

      {!isLoading && devices.length === 0 && (
        <p style={{ color: 'var(--text-muted)' }}>{t('cpeManagement.devices.empty')}</p>
      )}

      {devices.length > 0 && (
        <div style={styles.tableCard}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>ID</th>
                <th style={styles.th}>{t('cpeManagement.devices.serialNumber')}</th>
                <th style={styles.th}>{t('cpeManagement.devices.oui')}</th>
                <th style={styles.th}>{t('cpeManagement.devices.manufacturer')}</th>
                <th style={styles.th}>{t('cpeManagement.devices.model')}</th>
                <th style={styles.th}>{t('cpeManagement.devices.status')}</th>
                <th style={styles.th}>{t('cpeManagement.devices.lastInform')}</th>
                <th style={styles.th}></th>
              </tr>
            </thead>
            <tbody>
              {devices.map(d => (
                <tr key={d.id} style={styles.tr}>
                  <td style={styles.td}>{d.id}</td>
                  <td style={styles.td}><code>{d.serial_number}</code></td>
                  <td style={styles.td}><code>{d.oui}</code></td>
                  <td style={styles.td}>{d.manufacturer ?? '—'}</td>
                  <td style={styles.td}>{d.model_name ?? '—'}</td>
                  <td style={styles.td}>
                    <span style={{ color: statusColor(d.status), fontWeight: 600 }}>{d.status}</span>
                  </td>
                  <td style={styles.td}>
                    {d.last_inform_at ? new Date(d.last_inform_at).toLocaleString() : '—'}
                  </td>
                  <td style={styles.td}>
                    <button style={{ ...styles.btnSecondary, marginRight: 8 }} onClick={() => setOpened(d)}>
                      {t('cpeManagement.devices.open')}
                    </button>
                    <button
                      style={styles.btnDanger}
                      onClick={() => { if (confirm('Delete this CPE device?')) deleteMut.mutate(d.id); }}
                    >
                      {t('common.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button style={styles.btnSecondary} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
            {t('common.prev')}
          </button>
          <span style={{ padding: '6px 12px' }}>{page} / {totalPages}</span>
          <button style={styles.btnSecondary} disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
            {t('common.next')}
          </button>
        </div>
      )}

      <Modal open={opened !== null} title={t('routerPanel.title')} onClose={() => setOpened(null)}>
        {opened && <RouterPanel cpeId={opened.id} />}
      </Modal>

      {showCreate && (
        <div style={modalStyles.backdrop}>
          <div style={modalStyles.panel}>
            <h3 style={{ marginTop: 0 }}>{t('cpeManagement.devices.createTitle')}</h3>
            {createError && <p style={{ color: 'var(--danger)' }}>{createError}</p>}
            <label style={modalStyles.label}>{t('cpeManagement.devices.serialNumber')}<RequiredMark /></label>
            <input style={modalStyles.input} value={form.serial_number} onChange={e => setForm(f => ({ ...f, serial_number: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.devices.oui')}<RequiredMark /></label>
            <input style={modalStyles.input} placeholder={t('ui.cpeManagementPage.ec1724')} maxLength={6} value={form.oui} onChange={e => setForm(f => ({ ...f, oui: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.devices.manufacturer')}</label>
            <input style={modalStyles.input} value={form.manufacturer} onChange={e => setForm(f => ({ ...f, manufacturer: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.devices.model')}</label>
            <input style={modalStyles.input} value={form.model_name} onChange={e => setForm(f => ({ ...f, model_name: e.target.value }))} />
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button style={styles.btnPrimary} disabled={createMut.isPending} onClick={() => createMut.mutate(form)}>
                {createMut.isPending ? t('common.saving') : t('common.save')}
              </button>
              <button style={styles.btnSecondary} onClick={() => { setShowCreate(false); setCreateError(''); }}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Firmware Versions Tab
// ---------------------------------------------------------------------------

function FirmwareTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ manufacturer: '', model_name: '', version: '', firmware_url: '' });
  const [createError, setCreateError] = useState('');

  const { data, isLoading, error } = useQuery<FirmwareVersionListResponse>({
    queryKey: ['cpe-firmware-versions', page],
    queryFn: async () => {
      const res = await api.GET('/cpe-management/firmware-versions', {
        params: { query: { page, limit: PAGE_SIZE } as never },
      });
      if ((res as { error?: unknown }).error) throw new Error('Failed to load firmware versions');
      return (res as { data: unknown }).data as unknown as FirmwareVersionListResponse;
    },
  });

  const createMut = useMutation({
    mutationFn: async (body: typeof form) => {
      const res = await api.POST('/cpe-management/firmware-versions', { body });
      if ((res as { error?: unknown }).error) throw new Error('Create failed');
      return (res as { data: unknown }).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cpe-firmware-versions'] });
      setShowCreate(false);
      setForm({ manufacturer: '', model_name: '', version: '', firmware_url: '' });
    },
    onError: (e: Error) => setCreateError(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await api.DELETE('/cpe-management/firmware-versions/{id}', { params: { path: { id } } }) as { error?: unknown };
      if (error) throw new Error(parseApiError(error, t('common.error')));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cpe-firmware-versions'] }),
  });

  const versions = data?.data ?? [];
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <span style={{ color: 'var(--text-muted)' }}>{total} {t('cpeManagement.firmware.title')}</span>
        <button style={styles.btnPrimary} onClick={() => setShowCreate(true)}>
          + {t('cpeManagement.firmware.newVersion')}
        </button>
      </div>

      {deleteMut.error && <p role="alert" style={{ color: 'var(--danger)' }}>{deleteMut.error.message}</p>}
      {isLoading && <p>{t('common.loading')}</p>}
      {error && <p style={{ color: 'var(--danger)' }}>{t('cpeManagement.firmware.error')}</p>}

      {!isLoading && versions.length === 0 && (
        <p style={{ color: 'var(--text-muted)' }}>{t('cpeManagement.firmware.empty')}</p>
      )}

      {versions.length > 0 && (
        <div style={styles.tableCard}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>ID</th>
                <th style={styles.th}>{t('cpeManagement.firmware.manufacturer')}</th>
                <th style={styles.th}>{t('cpeManagement.firmware.model')}</th>
                <th style={styles.th}>{t('cpeManagement.firmware.version')}</th>
                <th style={styles.th}>{t('cpeManagement.firmware.stable')}</th>
                <th style={styles.th}></th>
              </tr>
            </thead>
            <tbody>
              {versions.map(v => (
                <tr key={v.id} style={styles.tr}>
                  <td style={styles.td}>{v.id}</td>
                  <td style={styles.td}>{v.manufacturer}</td>
                  <td style={styles.td}>{v.model_name}</td>
                  <td style={styles.td}><code>{v.version}</code></td>
                  <td style={styles.td}>{v.is_stable ? '✓' : '—'}</td>
                  <td style={styles.td}>
                    <button style={styles.btnDanger} onClick={() => { if (confirm('Delete?')) deleteMut.mutate(v.id); }}>
                      {t('common.delete')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button style={styles.btnSecondary} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
            {t('common.prev')}
          </button>
          <span style={{ padding: '6px 12px' }}>{page} / {totalPages}</span>
          <button style={styles.btnSecondary} disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
            {t('common.next')}
          </button>
        </div>
      )}

      {showCreate && (
        <div style={modalStyles.backdrop}>
          <div style={modalStyles.panel}>
            <h3 style={{ marginTop: 0 }}>{t('cpeManagement.firmware.createTitle')}</h3>
            {createError && <p style={{ color: 'var(--danger)' }}>{createError}</p>}
            <label style={modalStyles.label}>{t('cpeManagement.firmware.manufacturer')}<RequiredMark /></label>
            <input style={modalStyles.input} value={form.manufacturer} onChange={e => setForm(f => ({ ...f, manufacturer: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.firmware.model')}<RequiredMark /></label>
            <input style={modalStyles.input} value={form.model_name} onChange={e => setForm(f => ({ ...f, model_name: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.firmware.version')}<RequiredMark /></label>
            <input style={modalStyles.input} value={form.version} onChange={e => setForm(f => ({ ...f, version: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.firmware.url')}<RequiredMark /></label>
            <input style={modalStyles.input} value={form.firmware_url} onChange={e => setForm(f => ({ ...f, firmware_url: e.target.value }))} />
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button style={styles.btnPrimary} disabled={createMut.isPending} onClick={() => createMut.mutate(form)}>
                {createMut.isPending ? t('common.saving') : t('common.save')}
              </button>
              <button style={styles.btnSecondary} onClick={() => { setShowCreate(false); setCreateError(''); }}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Campaigns Tab
// ---------------------------------------------------------------------------

function CampaignsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: '', firmware_version_id: '' });
  const [createError, setCreateError] = useState('');

  const { data, isLoading, error } = useQuery<FirmwareCampaignListResponse>({
    queryKey: ['cpe-firmware-campaigns', page],
    queryFn: async () => {
      const res = await api.GET('/cpe-management/firmware-campaigns', {
        params: { query: { page, limit: PAGE_SIZE } as never },
      });
      if ((res as { error?: unknown }).error) throw new Error('Failed to load campaigns');
      return (res as { data: unknown }).data as unknown as FirmwareCampaignListResponse;
    },
  });

  const createMut = useMutation({
    mutationFn: async (body: { name: string; firmware_version_id: number }) => {
      const res = await api.POST('/cpe-management/firmware-campaigns', { body });
      const error = (res as { error?: unknown }).error;
      if (error) throw new Error(parseApiError(error, 'Create failed'));
      return (res as { data: unknown }).data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cpe-firmware-campaigns'] });
      setShowCreate(false);
      setForm({ name: '', firmware_version_id: '' });
    },
    onError: (e: Error) => setCreateError(e.message),
  });

  // Launch queues a TR-069 Download for every targeted CPE (NET-26); cancel
  // drops the ones no CPE has taken yet.
  const [actionError, setActionError] = useState('');
  const actionMut = useMutation({
    mutationFn: async ({ id, action }: { id: number; action: 'launch' | 'cancel' }) => {
      const opts = { params: { path: { id } } };
      const res = action === 'launch'
        ? await api.POST('/cpe-management/firmware-campaigns/{id}/launch', opts)
        : await api.POST('/cpe-management/firmware-campaigns/{id}/cancel', opts);
      const error = (res as { error?: unknown }).error;
      if (error) throw new Error(parseApiError(error, t('common.error')));
    },
    onSuccess: () => { setActionError(''); qc.invalidateQueries({ queryKey: ['cpe-firmware-campaigns'] }); },
    onError: (e: Error) => setActionError(e.message),
  });

  const campaigns = data?.data ?? [];
  const total = data?.meta?.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <span style={{ color: 'var(--text-muted)' }}>{total} {t('cpeManagement.campaigns.title')}</span>
        <button style={styles.btnPrimary} onClick={() => setShowCreate(true)}>
          + {t('cpeManagement.campaigns.newCampaign')}
        </button>
      </div>

      {isLoading && <p>{t('common.loading')}</p>}
      {error && <p style={{ color: 'var(--danger)' }}>{t('cpeManagement.campaigns.error')}</p>}
      {actionError && <p role="alert" style={{ color: 'var(--danger)' }}>{actionError}</p>}

      {!isLoading && campaigns.length === 0 && (
        <p style={{ color: 'var(--text-muted)' }}>{t('cpeManagement.campaigns.empty')}</p>
      )}

      {campaigns.length > 0 && (
        <div style={styles.tableCard}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>ID</th>
                <th style={styles.th}>{t('cpeManagement.campaigns.name')}</th>
                <th style={styles.th}>{t('cpeManagement.campaigns.firmwareVersion')}</th>
                <th style={styles.th}>{t('cpeManagement.campaigns.status')}</th>
                <th style={styles.th}>{t('cpeManagement.campaigns.scheduledAt')}</th>
                <th style={styles.th}>{t('cpeManagement.campaigns.devices')}</th>
                <th style={styles.th} />
              </tr>
            </thead>
            <tbody>
              {campaigns.map(c => (
                <tr key={c.id} style={styles.tr}>
                  <td style={styles.td}>{c.id}</td>
                  <td style={styles.td}>{c.name}</td>
                  <td style={styles.td}>{c.firmware_version_label ?? c.firmware_version_id}</td>
                  <td style={styles.td}>
                    <span style={{ color: statusColor(c.status), fontWeight: 600 }}>{c.status}</span>
                  </td>
                  <td style={styles.td}>{c.scheduled_at ? new Date(c.scheduled_at).toLocaleString() : '—'}</td>
                  <td style={styles.td}>
                    {c.completed_devices}/{c.total_devices}
                    {c.failed_devices > 0 && <span style={{ color: 'var(--danger)' }}> ({c.failed_devices} {t('cpeManagement.campaigns.failed')})</span>}
                  </td>
                  <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                    {c.status === 'scheduled' && (
                      <button
                        style={{ ...styles.btnPrimary, marginRight: 6 }}
                        disabled={actionMut.isPending}
                        onClick={() => { if (confirm(t('cpeManagement.campaigns.confirmLaunch'))) actionMut.mutate({ id: c.id, action: 'launch' }); }}
                      >
                        {t('cpeManagement.campaigns.launch')}
                      </button>
                    )}
                    {(c.status === 'scheduled' || c.status === 'running') && (
                      <button style={styles.btnSecondary} disabled={actionMut.isPending} onClick={() => actionMut.mutate({ id: c.id, action: 'cancel' })}>
                        {t('cpeManagement.campaigns.cancel')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button style={styles.btnSecondary} disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
            {t('common.prev')}
          </button>
          <span style={{ padding: '6px 12px' }}>{page} / {totalPages}</span>
          <button style={styles.btnSecondary} disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>
            {t('common.next')}
          </button>
        </div>
      )}

      {showCreate && (
        <div style={modalStyles.backdrop}>
          <div style={modalStyles.panel}>
            <h3 style={{ marginTop: 0 }}>{t('cpeManagement.campaigns.createTitle')}</h3>
            {createError && <p style={{ color: 'var(--danger)' }}>{createError}</p>}
            <label style={modalStyles.label}>{t('cpeManagement.campaigns.name')}<RequiredMark /></label>
            <input style={modalStyles.input} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
            <label style={modalStyles.label}>{t('cpeManagement.campaigns.firmwareVersion')}<RequiredMark /></label>
            <input style={modalStyles.input} type="number" placeholder={t('ui.cpeManagementPage.firmwareVersionId')} value={form.firmware_version_id} onChange={e => setForm(f => ({ ...f, firmware_version_id: e.target.value }))} />
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <button
                style={styles.btnPrimary}
                disabled={createMut.isPending}
                onClick={() => createMut.mutate({ name: form.name, firmware_version_id: Number(form.firmware_version_id) })}
              >
                {createMut.isPending ? t('common.saving') : t('common.save')}
              </button>
              <button style={styles.btnSecondary} onClick={() => { setShowCreate(false); setCreateError(''); }}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page component
// ---------------------------------------------------------------------------

// Profiles, Diagnostics and Lifecycle were pages of their own (/cpe-profiles,
// /cpe-diagnostics, /cpe-inventory). Each is a tab here, with its own inner
// tabs, for whoever could open the old page.
const TAB_PERMISSIONS = {
  devices: ['cpe_devices.view'],
  connection: ['cpe_devices.view'],
  firmware: ['cpe_firmware_versions.view'],
  campaigns: ['cpe_firmware_campaigns.view'],
  profiles: ['cpe_profiles.view'],
  diagnostics: ['cpe_diagnostics.view', 'cpe_session_logs.view'],
  lifecycle: ['cpe_lifecycle_history.view', 'cpe_inventory.view'],
} as const;
type TabKey = keyof typeof TAB_PERMISSIONS;
const ALL_TABS = Object.keys(TAB_PERMISSIONS) as TabKey[];

export function CpeManagementPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const tabs = ALL_TABS.filter(key => TAB_PERMISSIONS[key].some(permission => can(user, permission)));
  // Someone with none of them sees the device list's own refusal, not an empty page.
  const [tab, setTab] = useTabParam<TabKey>(tabs.length ? tabs : ['devices']);

  return (
    <div style={{ padding: 24 }}>
      <h1 style={{ margin: '0 0 4px' }}>{t('cpeManagement.title')}</h1>
      <p style={{ color: 'var(--text-muted)', marginTop: 0, marginBottom: 24 }}>{t('cpeManagement.subtitle')}</p>

      <div style={{ marginBottom: 24 }}>
        {tabs.map(k => (
          <button key={k} style={tabStyle(tab === k)} onClick={() => setTab(k)}>
            {t(`cpeManagement.tabs.${k}`)}
          </button>
        ))}
      </div>

      {tab === 'devices' && <DevicesTab />}
      {tab === 'connection' && <RouterConnectionPanel />}
      {tab === 'firmware' && <FirmwareTab />}
      {tab === 'campaigns' && <CampaignsTab />}
      {tab === 'profiles' && <CpeProfilesPage />}
      {tab === 'diagnostics' && <CpeDiagnosticsPage />}
      {tab === 'lifecycle' && <CpeInventoryPage />}
    </div>
  );
}
