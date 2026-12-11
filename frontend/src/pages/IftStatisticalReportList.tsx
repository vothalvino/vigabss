// =============================================================================
// VigaBSS 5.0 — CRT statistical reports
// =============================================================================
// The page at /ift-statistical-reports: the periodic statistical snapshots
// submitted to the regulator (subscriber counts, coverage and speed per
// reporting period). Lists them, opens one, and creates a new one. It was a
// tab of Reports while this page was a read-only copy of the same list.
// =============================================================================

import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { styles, Modal, Field, currency } from './reports/shared';

interface IftReport {
  id: number;
  report_period: string;
  status: string;
  avg_download_speed_mbps: number | null;
  avg_upload_speed_mbps: number | null;
  subscribers_by_speed_tier: Record<string, number> | null;
  subscribers_by_state: Record<string, number> | null;
  subscribers_by_technology: Record<string, number> | null;
  coverage_municipalities: number | null;
  revenue_total: number | null;
  created_at: string;
}
interface IftListData {
  data: IftReport[];
  meta: { total: number; page: number; limit: number };
}


const IFT_STATUSES: Record<string, { label: string; color: string }> = {
  draft: { label: 'Draft', color: '#95a5a6' },
  submitted: { label: 'Submitted', color: '#3498db' },
  approved: { label: 'Approved', color: '#27ae60' },
  rejected: { label: 'Rejected', color: '#e74c3c' },
};

interface IftFormState {
  report_period: string;
  avg_download_speed_mbps: string;
  avg_upload_speed_mbps: string;
  coverage_municipalities: string;
  revenue_total: string;
  status: string;
}

// The `ift_statistical_reports` table stores period_start/period_end (DATE NOT
// NULL) alongside the human-readable report_period, and the create schema
// requires both as YYYY-MM-DD strings. Derive them from the period identifier
// (YYYY-Qn quarterly or YYYY-MM monthly) so the operator only enters it once.
// Returns null when report_period is malformed — the schema's report_period
// pattern surfaces that error on submit.
function derivePeriodBounds(reportPeriod: string): { start: string; end: string } | null {
  const quarter = /^(\d{4})-Q([1-4])$/.exec(reportPeriod);
  if (quarter) {
    const year = quarter[1];
    const q = Number(quarter[2]);
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = q * 3;
    const endDay = endMonth === 3 || endMonth === 12 ? 31 : 30; // Mar/Dec have 31 days
    return {
      start: `${year}-${String(startMonth).padStart(2, '0')}-01`,
      end: `${year}-${String(endMonth).padStart(2, '0')}-${endDay}`,
    };
  }
  const month = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(reportPeriod);
  if (month) {
    const lastDay = new Date(Number(month[1]), Number(month[2]), 0).getDate();
    return {
      start: `${month[1]}-${month[2]}-01`,
      end: `${month[1]}-${month[2]}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  return null;
}

export function IftStatisticalReportList() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState<IftReport | null>(null);
  const [form, setForm] = useState<IftFormState>({
    report_period: '',
    avg_download_speed_mbps: '',
    avg_upload_speed_mbps: '',
    coverage_municipalities: '',
    revenue_total: '',
    status: 'draft',
  });
  const [createError, setCreateError] = useState('');

  const { data, isFetching, error } = useQuery<IftListData>({
    queryKey: ['ift-statistical-reports', page],
    queryFn: () => apiFetch(`/ift-statistical-reports?page=${page}&limit=20`),
  });

  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/ift-statistical-reports', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ift-statistical-reports'] });
      setShowCreate(false);
      setForm({ report_period: '', avg_download_speed_mbps: '', avg_upload_speed_mbps: '', coverage_municipalities: '', revenue_total: '', status: 'draft' });
      setCreateError('');
    },
    onError: (err: Error) => setCreateError(err.message),
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    const bounds = derivePeriodBounds(form.report_period.trim());
    if (!bounds) {
      setCreateError('Report period must be a quarter (e.g. 2025-Q1) or a month (e.g. 2025-06).');
      return;
    }
    setCreateError('');
    createMut.mutate({
      report_period: form.report_period.trim(),
      period_start: bounds.start,
      period_end: bounds.end,
      avg_download_speed_mbps: form.avg_download_speed_mbps ? Number(form.avg_download_speed_mbps) : undefined,
      avg_upload_speed_mbps: form.avg_upload_speed_mbps ? Number(form.avg_upload_speed_mbps) : undefined,
      coverage_municipalities: form.coverage_municipalities ? Number(form.coverage_municipalities) : undefined,
      revenue_total: form.revenue_total ? Number(form.revenue_total) : undefined,
      status: form.status,
    });
  }

  const rows = data?.data ?? [];
  const meta = data?.meta;

  return (
    <div style={styles.page}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h1 style={{ ...styles.pageTitle, margin: 0 }}>{t('ui.reports.iftStatisticalReports')}</h1>
        <button onClick={() => setShowCreate(true)} style={styles.btnPrimary}>{t('ui.reports.newReport')}</button>
      </div>

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}

      <table style={styles.table}>
        <thead>
          <tr>
            {['Period', 'Status', 'Avg ↓ Mbps', 'Avg ↑ Mbps', 'Municipalities', 'Revenue', 'Created'].map(h => (
              <th key={h} style={styles.th}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const st = IFT_STATUSES[r.status] ?? { label: r.status, color: 'var(--text-muted)' };
            return (
              <tr key={r.id} onClick={() => setSelected(r)} style={{ cursor: 'pointer' }}>
                <td style={styles.td}>{r.report_period ?? '—'}</td>
                <td style={styles.td}><span style={{ ...styles.badge, background: st.color }}>{st.label}</span></td>
                <td style={styles.td}>{r.avg_download_speed_mbps ?? '—'}</td>
                <td style={styles.td}>{r.avg_upload_speed_mbps ?? '—'}</td>
                <td style={styles.td}>{r.coverage_municipalities ?? '—'}</td>
                <td style={styles.td}>{r.revenue_total != null ? currency(r.revenue_total) : '—'}</td>
                <td style={styles.td}>{r.created_at?.slice(0, 10)}</td>
              </tr>
            );
          })}
          {rows.length === 0 && !isFetching && (
            <tr><td colSpan={7} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>{t('ui.reports.noIftReportsYet')}</td></tr>
          )}
        </tbody>
      </table>

      {/* Pagination */}
      {meta && meta.total > meta.limit && (
        <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
          <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} style={styles.btnSm}>{t('ui.reports.prev')}</button>
          <span style={styles.muted}>{t('ui.reports.page')}{page} {t('ui.reports.of')}{Math.ceil(meta.total / meta.limit)}</span>
          <button disabled={page * meta.limit >= meta.total} onClick={() => setPage(p => p + 1)} style={styles.btnSm}>{t('ui.reports.next')}</button>
        </div>
      )}

      {/* Detail modal */}
      {selected && (
        <Modal title={`CRT Report — ${selected.report_period ?? selected.id}`} onClose={() => setSelected(null)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 20px', fontSize: '0.9rem' }}>
            {[
              ['Period', selected.report_period],
              ['Status', <span key="s" style={{ ...styles.badge, background: IFT_STATUSES[selected.status]?.color ?? '#999' }}>{IFT_STATUSES[selected.status]?.label ?? selected.status}</span>],
              ['Avg ↓ Mbps', selected.avg_download_speed_mbps ?? '—'],
              ['Avg ↑ Mbps', selected.avg_upload_speed_mbps ?? '—'],
              ['Municipalities', selected.coverage_municipalities ?? '—'],
              ['Revenue', selected.revenue_total != null ? currency(selected.revenue_total) : '—'],
              ['Created', selected.created_at?.slice(0, 10)],
            ].map(([k, v]) => (
              <div key={String(k)} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.75rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{k}</span>
                <span style={{ fontWeight: 500 }}>{v}</span>
              </div>
            ))}
          </div>

          {selected.subscribers_by_technology && (
            <>
              <h4 style={{ marginTop: 16, marginBottom: 6, fontSize: '0.85rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('ui.reports.subscribersByTechnology')}</h4>
              <table style={{ ...styles.table, marginBottom: 0 }}>
                <thead><tr><th style={styles.th}>{t('ui.reports.technology')}</th><th style={styles.th}>{t('ui.reports.subscribers')}</th></tr></thead>
                <tbody>
                  {Object.entries(selected.subscribers_by_technology).map(([tech, cnt]) => (
                    <tr key={tech}><td style={styles.td}>{tech}</td><td style={styles.td}>{cnt}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Modal>
      )}

      {/* Create modal */}
      {showCreate && (
        <Modal title={t('ui.reports.newIftStatisticalReport')} onClose={() => { setShowCreate(false); setCreateError(''); }}>
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label={t('ui.reports.reportPeriodEG2025')}>
              <input required value={form.report_period} onChange={e => setForm(f => ({ ...f, report_period: e.target.value }))} style={styles.input} />
            </Field>
            <Field label={t('ui.reports.status')}>
              <select value={form.status} onChange={e => setForm(f => ({ ...f, status: e.target.value }))} style={styles.input}>
                {Object.entries(IFT_STATUSES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </Field>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Field label={t('ui.reports.avgDownloadMbps')}>
                <input type="number" step="0.1" value={form.avg_download_speed_mbps} onChange={e => setForm(f => ({ ...f, avg_download_speed_mbps: e.target.value }))} style={styles.input} />
              </Field>
              <Field label={t('ui.reports.avgUploadMbps')}>
                <input type="number" step="0.1" value={form.avg_upload_speed_mbps} onChange={e => setForm(f => ({ ...f, avg_upload_speed_mbps: e.target.value }))} style={styles.input} />
              </Field>
              <Field label={t('ui.reports.coverageMunicipalities')}>
                <input type="number" value={form.coverage_municipalities} onChange={e => setForm(f => ({ ...f, coverage_municipalities: e.target.value }))} style={styles.input} />
              </Field>
              <Field label={t('ui.reports.revenueMxn')}>
                <input type="number" step="0.01" value={form.revenue_total} onChange={e => setForm(f => ({ ...f, revenue_total: e.target.value }))} style={styles.input} />
              </Field>
            </div>
            {createError && <p style={styles.error}>{createError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button type="button" onClick={() => { setShowCreate(false); setCreateError(''); }} style={styles.btnSm}>{t('ui.reports.cancel')}</button>
              <button type="submit" disabled={createMut.isPending} style={styles.btnPrimary}>
                {createMut.isPending ? 'Creating…' : 'Create Report'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
