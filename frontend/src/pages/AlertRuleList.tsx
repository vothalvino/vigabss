// =============================================================================
// Alert Rules: when a device metric crosses a threshold, raise an alert
// =============================================================================
// A page of its own next to alert channels, escalation chains and suppression
// rules. It was a tab of Settings.
// =============================================================================
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { sty, Modal, ConfirmDialog } from './settings/shared';

const API_BASE = '/api/v1';

interface AlertRule {
  id: number;
  name: string;
  description: string | null;
  metric: string;
  operator: string;
  threshold: number;
  device_id: number | null;
  duration_minutes: number;
  severity: string;
  auto_create_outage: boolean;
  escalation_chain_id?: number | null;
  is_enabled: boolean;
  created_at: string;
}

// Canonical alert-safe backend metric names. Raw if_*_octets are intentionally
// omitted: they are cumulative counter positions, not throughput, and a
// threshold against them becomes permanently breached after the first crossing.
const METRICS = [
  'cpu_usage', 'memory_usage',
  'signal_strength', 'noise_floor_dbm', 'snr_db', 'ccq_pct',
  'air_util_pct', 'tx_rate_mbps', 'rx_rate_mbps', 'gps_sync_status',
  'latency_ms', 'packet_loss', 'uptime', 'temperature_c', 'voltage_mv',
  'fan_speed_rpm',
  'sfp_tx_power_dbm', 'sfp_rx_power_dbm', 'sfp_temperature_c',
  'ups_battery_pct', 'ups_runtime_min', 'poe_power_mw', 'humidity_pct',
];
const OPERATORS = ['>', '>=', '<', '<=', '=='];
// Must match the alert_rules.severity DB enum (migration 134): info/warning/major/critical.
const SEVERITIES = ['critical', 'major', 'warning', 'info'];


function severityBadge(level: string) {
  const colours: Record<string, string> = {
    critical: '#dc2626', major: '#ea580c', warning: '#ca8a04', info: '#0284c7',
  };
  return {
    padding: '2px 8px', borderRadius: 10, fontSize: '0.75rem', fontWeight: 600,
    background: colours[level] ?? '#888', color: 'var(--bg-card)',
  };
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

const EMPTY_RULE = {
  name: '', description: '', metric: 'cpu_usage', operator: '>',
  threshold: '90', device_id: '', duration_minutes: '5', severity: 'major',
  auto_create_outage: false, is_enabled: true, escalation_chain_id: '',
};

export function AlertRuleList() {
  const { t } = useTranslation();
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<AlertRule | null>(null);
  const [form, setForm] = useState({ ...EMPTY_RULE });
  const [formError, setFormError] = useState('');
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ['alert-rules'],
    queryFn: () =>
      apiFetch<{ data: AlertRule[]; meta: { total: number } }>(`${API_BASE}/alerts/rules?limit=100`),
  });
  const { data: chainData } = useQuery({
    queryKey: ['alert-escalation-chains'],
    queryFn: () =>
      apiFetch<{ data: { id: number; name: string }[] }>(`${API_BASE}/alerts/escalation-chains?limit=100`),
  });
  const chains = chainData?.data ?? [];

  const saveMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      editing
        ? apiFetch(`${API_BASE}/alerts/rules/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : apiFetch(`${API_BASE}/alerts/rules`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['alert-rules'] }); closeModal(); },
    onError: (err: Error) => setFormError(err.message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`${API_BASE}/alerts/rules/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['alert-rules'] }); setDeleteId(null); },
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, is_enabled }: { id: number; is_enabled: boolean }) =>
      apiFetch(`${API_BASE}/alerts/rules/${id}`, { method: 'PUT', body: JSON.stringify({ is_enabled }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['alert-rules'] }),
  });

  function openNew() { setEditing(null); setForm({ ...EMPTY_RULE }); setFormError(''); setShowModal(true); }
  function openEdit(r: AlertRule) {
    setEditing(r);
    setForm({
      name: r.name, description: r.description ?? '', metric: r.metric,
      operator: r.operator, threshold: String(r.threshold),
      device_id: r.device_id ? String(r.device_id) : '',
      duration_minutes: String(r.duration_minutes),
      severity: r.severity, auto_create_outage: r.auto_create_outage, is_enabled: r.is_enabled,
      escalation_chain_id: r.escalation_chain_id ? String(r.escalation_chain_id) : '',
    });
    setFormError(''); setShowModal(true);
  }
  function closeModal() { setShowModal(false); setEditing(null); }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim()) { setFormError('Name is required'); return; }
    const threshold = parseFloat(form.threshold);
    if (isNaN(threshold)) { setFormError('Threshold must be a number'); return; }
    saveMutation.mutate({
      name: form.name, description: form.description || undefined,
      metric: form.metric, operator: form.operator, threshold,
      device_id: form.device_id ? parseInt(form.device_id, 10) : undefined,
      duration_minutes: parseInt(form.duration_minutes, 10) || 5,
      severity: form.severity, auto_create_outage: form.auto_create_outage,
      // null clears a chain on edit.
      escalation_chain_id: form.escalation_chain_id ? parseInt(form.escalation_chain_id, 10) : (editing ? null : undefined),
      is_enabled: form.is_enabled,
    });
  }

  const rules = data?.data ?? [];

  return (
    <div style={{ padding: '1.5rem' }}>
      <div style={sty.tabBar}>
        <h1 style={{ ...sty.sectionTitle, fontSize: '1.4rem' }}>{t('ui.settings.alertRules')}</h1>
        <button style={sty.btnPrimary} onClick={openNew}>{t('ui.settings.newRule')}</button>
      </div>

      {isLoading && <p style={sty.muted}>{t('ui.settings.loadingRules')}</p>}
      {error && <p style={sty.errorText}>{t('ui.settings.failedToLoadAlertRules')}</p>}
      {!isLoading && rules.length === 0 && <p style={sty.muted}>{t('ui.settings.noAlertRulesDefined')}</p>}

      {rules.length > 0 && (
        <table style={sty.table}>
          <thead>
            <tr>{['Rule', 'Metric', 'Condition', 'Severity', 'Enabled', ''].map(h => <th key={h} style={sty.th}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rules.map(r => (
              <tr key={r.id}>
                <td style={sty.td}>
                  <div style={{ fontWeight: 500 }}>{r.name}</div>
                  {r.description && <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{r.description}</div>}
                </td>
                <td style={sty.td}><code style={sty.code}>{r.metric}</code></td>
                <td style={sty.td}>{r.operator} {r.threshold} {t('ui.settings.for')}{r.duration_minutes}m</td>
                <td style={sty.td}><span style={severityBadge(r.severity)}>{r.severity}</span></td>
                <td style={sty.td}>
                  <button
                    style={r.is_enabled ? sty.btnPrimary : sty.btnGhost}
                    onClick={() => toggleMutation.mutate({ id: r.id, is_enabled: !r.is_enabled })}
                    disabled={toggleMutation.isPending}
                  >
                    {r.is_enabled ? 'On' : 'Off'}
                  </button>
                </td>
                <td style={sty.td}>
                  <span style={sty.rowActions}>
                    <button style={sty.btnGhost} onClick={() => openEdit(r)}>{t('ui.settings.edit')}</button>
                    <button style={sty.btnDanger} onClick={() => setDeleteId(r.id)}>{t('ui.settings.delete')}</button>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {showModal && (
        <Modal title={editing ? 'Edit Alert Rule' : 'New Alert Rule'} onClose={closeModal}>
          <form onSubmit={handleSubmit} style={sty.form}>
            <label style={sty.label}>{t('ui.settings.name')}
              <input style={sty.input} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
            </label>
            <label style={sty.label}>{t('ui.settings.description')}
              <input style={sty.input} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
            </label>
            <div style={sty.row2}>
              <label style={sty.label}>{t('ui.settings.metric')}
                <select style={sty.select} value={form.metric} onChange={e => setForm(f => ({ ...f, metric: e.target.value }))}>
                  {METRICS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </label>
              <label style={sty.label}>{t('ui.settings.operator')}
                <select style={sty.select} value={form.operator} onChange={e => setForm(f => ({ ...f, operator: e.target.value }))}>
                  {OPERATORS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
            </div>
            <div style={sty.row2}>
              <label style={sty.label}>{t('ui.settings.threshold')}
                <input style={sty.input} type="number" step="any" value={form.threshold}
                  onChange={e => setForm(f => ({ ...f, threshold: e.target.value }))} required />
              </label>
              <label style={sty.label}>{t('ui.settings.durationMin')}
                <input style={sty.input} type="number" min="1" value={form.duration_minutes}
                  onChange={e => setForm(f => ({ ...f, duration_minutes: e.target.value }))} />
              </label>
            </div>
            <div style={sty.row2}>
              <label style={sty.label}>{t('ui.settings.severity')}
                <select style={sty.select} value={form.severity} onChange={e => setForm(f => ({ ...f, severity: e.target.value }))}>
                  {SEVERITIES.map(sv => <option key={sv} value={sv}>{sv}</option>)}
                </select>
              </label>
              <label style={sty.label}>{t('ui.settings.deviceIdOptional')}
                <input style={sty.input} type="number" value={form.device_id} placeholder={t('ui.settings.leaveBlankForAll')}
                  onChange={e => setForm(f => ({ ...f, device_id: e.target.value }))} />
              </label>
            </div>
            <label style={sty.label}>{t('alertRulesTab.escalationChain')}
              <select style={sty.select} value={form.escalation_chain_id}
                onChange={e => setForm(f => ({ ...f, escalation_chain_id: e.target.value }))}>
                <option value="">{t('alertRulesTab.noEscalation')}</option>
                {chains.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
              </select>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{t('alertRulesTab.escalationHint')}</span>
            </label>
            <div style={sty.checkRow}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.auto_create_outage}
                  onChange={e => setForm(f => ({ ...f, auto_create_outage: e.target.checked }))} />
                {t('ui.settings.autoCreateOutageWhenTriggered')}
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.is_enabled}
                  onChange={e => setForm(f => ({ ...f, is_enabled: e.target.checked }))} />
                {t('ui.settings.enabled')}
              </label>
            </div>
            {formError && <p style={sty.errorText}>{formError}</p>}
            <div style={sty.modalFooter}>
              <button type="button" style={sty.btnGhost} onClick={closeModal}>{t('ui.settings.cancel')}</button>
              <button type="submit" style={sty.btnPrimary} disabled={saveMutation.isPending}>
                {saveMutation.isPending ? 'Saving…' : editing ? 'Update' : 'Create'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleteId !== null && (
        <ConfirmDialog
          message="Delete this alert rule?"
          onConfirm={() => deleteMutation.mutate(deleteId!)}
          onCancel={() => setDeleteId(null)}
          loading={deleteMutation.isPending}
        />
      )}
    </div>
  );
}

