// =============================================================================
// VigaBSS 5.0 — Reports Page
// =============================================================================
// Page at /reports. Its first report tabs:
//   1. Revenue     — financial summary (invoiced, collected, outstanding, net
//                    income) for a configurable date range; bar chart of
//                    revenue vs. expenses
//   2. Subscriber Growth — new vs. churned contracts per month (last 12 months);
//                    line chart + monthly table
//   3. AR Aging    — accounts-receivable aging buckets (current, 1-30, 31-60,
//                    61-90, 90+ days); bar chart + overdue invoice list
//   4. IFT Statistical — paginated list of IFT regulatory reports with
//                    status badge, period, subscriber totals, and create/view
//                    detail modal
//
// All data is fetched from:
//   GET /api/v1/reports/financial
//   GET /api/v1/reports/subscriber-growth
//   GET /api/v1/reports/aging
//   GET /api/v1/ift-statistical-reports
// =============================================================================

import { SchedulePicker, describeSchedule } from '@/components/SchedulePicker';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useTabParam } from '@/lib/useTabParam';
import { localToday } from '@/lib/dates';
import { apiFetch } from '@/api/apiFetch';
import { LineChart } from './reports/LineChart';
import { styles, Modal, Field, currency } from './reports/shared';
import { AnalyticsDashboard } from './AnalyticsDashboard';
import { DashboardEmptyNote } from './reports/DashboardEmptyNote';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

const ALL_TABS = ['dashboard', 'revenue', 'growth', 'aging', 'technicians', 'exports', 'network', 'compliance', 'scheduled', 'custom', 'widgets'] as const;
type Tab = typeof ALL_TABS[number];

// Revenue
interface FinancialData {
  generated_at: string;
  period: { from: string; to: string };
  revenue: {
    invoiced: number;
    collected: number;
    outstanding: number;
    invoice_count: number;
  };
  payments: { total: number; count: number };
  expenses: { total: number; count: number };
  net_income: number;
}

// Subscriber growth
interface GrowthMonth {
  month: string;
  new_contracts: number;
  churned: number;
}
interface GrowthData {
  generated_at: string;
  months: GrowthMonth[];
}

// AR aging
interface AgingBucket {
  current: number;
  '1-30': number;
  '31-60': number;
  '61-90': number;
  '90+': number;
}
interface AgingInvoice {
  client_id: number;
  name: string;
  email: string;
  invoice_id: number;
  invoice_number: string;
  total: number;
  currency: string;
  due_date: string;
  days_overdue: number;
  aging_bucket: string;
}
interface AgingData {
  generated_at: string;
  summary: AgingBucket;
  total_outstanding: number;
  invoice_count: number;
  details: AgingInvoice[];
}

// Technician productivity
interface TechnicianRow {
  user_id: number;
  first_name: string;
  last_name: string;
  total_jobs: number;
  completed: number;
  cancelled: number;
  in_progress: number;
  avg_completion_hours: number | null;
}
interface TechnicianData {
  generated_at: string;
  period: { from: string; to: string };
  technicians: TechnicianRow[];
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------


// Download a CSV export through the typed client (auth + silent-refresh aware)
// and trigger a browser file download.
type ExportPath = '/export/clients' | '/export/contracts' | '/export/invoices' | '/export/payments';

async function downloadCsv(path: ExportPath, filename: string): Promise<void> {
  const { data, error } = await api.GET(path, { parseAs: 'blob' });
  if (error) throw new Error('Failed to generate export');
  const blob = data as unknown as Blob;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------
// Small helpers / formatters
// ---------------------------------------------------------------------------

function pct(a: number, b: number) {
  if (b === 0) return '—';
  return ((a / b) * 100).toFixed(1) + '%';
}

// ---------------------------------------------------------------------------
// SVG bar chart — generic horizontal bar per label
// ---------------------------------------------------------------------------

interface BarChartProps {
  rows: { label: string; value: number; color: string }[];
  width?: number;
  height?: number;
}

function BarChart({ rows, width = 480, height = 200 }: BarChartProps) {
  const max = Math.max(...rows.map(r => r.value), 1);
  const barH = Math.floor((height - 20) / rows.length) - 6;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} style={{ width: '100%', maxWidth: width, display: 'block' }}>
      {rows.map((r, i) => {
        const bw = Math.max((r.value / max) * (width - 160), 2);
        const y = i * (barH + 6) + 10;
        return (
          <g key={r.label}>
            <text x={0} y={y + barH - 4} fontSize={11} fill="#555" style={{ fontFamily: 'var(--font-sans)' }}>
              {r.label}
            </text>
            <rect x={100} y={y} width={bw} height={barH} fill={r.color} rx={3} />
            <text x={106 + bw} y={y + barH - 4} fontSize={11} fill="#333" style={{ fontFamily: 'var(--font-sans)' }}>
              {currency(r.value)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Tab: Revenue
// ---------------------------------------------------------------------------

function RevenueTab() {
  const { t } = useTranslation();
  const today = localToday();
  const firstOfMonth = today.slice(0, 7) + '-01';
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);
  const [applied, setApplied] = useState<{ from: string; to: string }>({ from: firstOfMonth, to: today });

  const { data, isFetching, error } = useQuery<{ data: FinancialData }>({
    queryKey: ['reports', 'financial', applied],
    queryFn: () => apiFetch(`/reports/financial?from=${applied.from}&to=${applied.to}`),
  });

  function handleApply(e: FormEvent) {
    e.preventDefault();
    setApplied({ from, to });
  }

  const d = data?.data;

  return (
    <div style={styles.tabContent}>
      <form onSubmit={handleApply} style={styles.filterRow}>
        <label style={styles.label}>{t('ui.reports.from')}</label>
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} />
        <label style={styles.label}>{t('ui.reports.to')}</label>
        <input type="date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} />
        <button type="submit" style={styles.btn}>{t('ui.reports.apply')}</button>
      </form>

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}
      {d && (
        <>
          <div style={styles.kpiRow}>
            <KpiCard label={t('ui.reports.invoiced')} value={currency(d.revenue.invoiced)} sub={`${d.revenue.invoice_count} invoices`} color="#4a90e2" />
            <KpiCard label={t('ui.reports.collected')} value={currency(d.revenue.collected)} sub={pct(d.revenue.collected, d.revenue.invoiced) + ' collection rate'} color="#27ae60" />
            <KpiCard label={t('ui.reports.outstanding')} value={currency(d.revenue.outstanding)} sub="Unpaid invoices" color="#e67e22" />
            <KpiCard label={t('ui.reports.netIncome')} value={currency(d.net_income)} sub={`Expenses: ${currency(d.expenses.total)}`} color={d.net_income >= 0 ? '#27ae60' : '#e74c3c'} />
          </div>

          <h3 style={styles.sectionTitle}>{t('ui.reports.revenueVsExpenses')}</h3>
          <BarChart rows={[
            { label: 'Invoiced', value: d.revenue.invoiced, color: '#4a90e2' },
            { label: 'Collected', value: d.revenue.collected, color: '#27ae60' },
            { label: 'Expenses', value: d.expenses.total, color: '#e74c3c' },
            { label: 'Net Income', value: Math.max(d.net_income, 0), color: '#9b59b6' },
          ]} />

          <p style={styles.muted}>{t('ui.reports.generated')}{new Date(d.generated_at).toLocaleString()}</p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Subscriber Growth (Churn)
// ---------------------------------------------------------------------------

function GrowthTab() {
  const { t } = useTranslation();
  const [months, setMonths] = useState(12);
  const [applied, setApplied] = useState(12);

  const { data, isFetching, error } = useQuery<{ data: GrowthData }>({
    queryKey: ['reports', 'subscriber-growth', applied],
    queryFn: () => apiFetch(`/reports/subscriber-growth?months=${applied}`),
  });

  const rows = [...(data?.data?.months ?? [])].reverse();
  const labels = rows.map(r => r.month);
  const newVals = rows.map(r => Number(r.new_contracts));
  const churnVals = rows.map(r => Number(r.churned));
  const netVals = rows.map((_, i) => newVals[i] - churnVals[i]);

  const totalNew = newVals.reduce((a, b) => a + b, 0);
  const totalChurn = churnVals.reduce((a, b) => a + b, 0);
  const churnRatio = totalNew > 0 ? ((totalChurn / totalNew) * 100).toFixed(1) : '—';

  return (
    <div style={styles.tabContent}>
      <div style={styles.filterRow}>
        <label style={styles.label}>{t('ui.reports.periodMonths')}</label>
        <select value={months} onChange={e => setMonths(Number(e.target.value))} style={{ ...styles.input, width: 100 }}>
          {[3, 6, 12, 24].map(m => <option key={m} value={m}>{m} {t('ui.reports.months')}</option>)}
        </select>
        <button onClick={() => setApplied(months)} style={styles.btn}>{t('ui.reports.apply')}</button>
      </div>

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}
      {rows.length > 0 && (
        <>
          <div style={styles.kpiRow}>
            <KpiCard label={t('ui.reports.newContracts')} value={String(totalNew)} sub={`${applied}-month total`} color="#27ae60" />
            <KpiCard label={t('ui.reports.churned')} value={String(totalChurn)} sub={`${applied}-month total`} color="#e74c3c" />
            <KpiCard label={t('ui.reports.netGrowth')} value={String(totalNew - totalChurn)} sub="New − Churned" color={totalNew - totalChurn >= 0 ? '#27ae60' : '#e74c3c'} />
            <KpiCard label={t('ui.reports.churnRatio')} value={churnRatio === '—' ? '—' : `${churnRatio}%`} sub="Churned ÷ New" color="#e67e22" />
          </div>

          <h3 style={styles.sectionTitle}>{t('ui.reports.monthlySubscriberTrend')}</h3>
          <LineChart
            labels={labels}
            series={[
              { label: 'New', values: newVals, color: '#27ae60' },
              { label: 'Churned', values: churnVals, color: '#e74c3c' },
              { label: 'Net', values: netVals, color: '#4a90e2' },
            ]}
          />

          <h3 style={styles.sectionTitle}>{t('ui.reports.monthlyDetail')}</h3>
          <table style={styles.table}>
            <thead>
              <tr>
                {['Month', 'New', 'Churned', 'Net'].map(h => (
                  <th key={h} style={styles.th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map(r => {
                const net = Number(r.new_contracts) - Number(r.churned);
                return (
                  <tr key={r.month}>
                    <td style={styles.td}>{r.month}</td>
                    <td style={{ ...styles.td, color: '#27ae60' }}>{r.new_contracts}</td>
                    <td style={{ ...styles.td, color: '#e74c3c' }}>{r.churned}</td>
                    <td style={{ ...styles.td, color: net >= 0 ? '#27ae60' : '#e74c3c', fontWeight: 600 }}>{net > 0 ? `+${net}` : net}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: AR Aging
// ---------------------------------------------------------------------------

const AGING_BUCKETS: { key: keyof AgingBucket; label: string; color: string }[] = [
  { key: 'current', label: 'Current', color: '#27ae60' },
  { key: '1-30', label: '1-30 days', color: '#f1c40f' },
  { key: '31-60', label: '31-60 days', color: '#e67e22' },
  { key: '61-90', label: '61-90 days', color: '#e74c3c' },
  { key: '90+', label: '90+ days', color: '#8e44ad' },
];

function AgingTab() {
  const { t } = useTranslation();
  const { data, isFetching, error } = useQuery<{ data: AgingData }>({
    queryKey: ['reports', 'aging'],
    queryFn: () => apiFetch('/reports/aging'),
  });

  const d = data?.data;
  const [search, setSearch] = useState('');

  const filtered = (d?.details ?? []).filter(inv => {
    const q = search.toLowerCase();
    return !q
      || (inv.name ?? '').toLowerCase().includes(q)
      || inv.invoice_number.toLowerCase().includes(q)
      || inv.email.toLowerCase().includes(q);
  });

  return (
    <div style={styles.tabContent}>
      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}
      {d && (
        <>
          <div style={styles.kpiRow}>
            <KpiCard label={t('ui.reports.totalOutstanding')} value={currency(d.total_outstanding)} sub={`${d.invoice_count} invoices`} color="#e74c3c" />
            {AGING_BUCKETS.slice(1).map(b => (
              <KpiCard key={b.key} label={b.label} value={currency(d.summary[b.key])} sub={pct(d.summary[b.key], d.total_outstanding)} color={b.color} />
            ))}
          </div>

          <h3 style={styles.sectionTitle}>{t('ui.reports.agingBreakdown')}</h3>
          <BarChart rows={AGING_BUCKETS.map(b => ({ label: b.label, value: d.summary[b.key], color: b.color }))} />

          <div style={{ ...styles.filterRow, marginTop: 20 }}>
            <input
              placeholder={t('ui.reports.searchClientOrInvoice')}
              value={search}
              onChange={e => setSearch(e.target.value)}
              style={{ ...styles.input, width: 260 }}
            />
          </div>

          <h3 style={styles.sectionTitle}>{t('ui.reports.overdueInvoices')}{filtered.length})</h3>
          <table style={styles.table}>
            <thead>
              <tr>
                {['Invoice', 'Client', 'Total', 'Due Date', 'Days Overdue', 'Bucket'].map(h => (
                  <th key={h} style={styles.th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(inv => {
                const bucket = AGING_BUCKETS.find(b => b.key === inv.aging_bucket);
                return (
                  <tr key={inv.invoice_id}>
                    <td style={styles.td}>{inv.invoice_number}</td>
                    <td style={styles.td}>{inv.name}</td>
                    <td style={styles.td}>{currency(inv.total, inv.currency)}</td>
                    <td style={styles.td}>{inv.due_date?.slice(0, 10)}</td>
                    <td style={{ ...styles.td, color: inv.days_overdue > 60 ? '#e74c3c' : 'var(--text-secondary)' }}>
                      {inv.days_overdue <= 0 ? '—' : `${inv.days_overdue}d`}
                    </td>
                    <td style={styles.td}>
                      <span style={{ ...styles.badge, background: bucket?.color ?? '#999' }}>
                        {bucket?.label ?? inv.aging_bucket}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr><td colSpan={6} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>{t('ui.reports.noOverdueInvoices')}</td></tr>
              )}
            </tbody>
          </table>
          <p style={styles.muted}>{t('ui.reports.generated')}{new Date(d.generated_at).toLocaleString()}</p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Technician Productivity
// ---------------------------------------------------------------------------

function TechnicianTab() {
  const { t } = useTranslation();
  const today = localToday();
  const firstOfMonth = today.slice(0, 7) + '-01';
  const [from, setFrom] = useState(firstOfMonth);
  const [to, setTo] = useState(today);
  const [applied, setApplied] = useState<{ from: string; to: string }>({ from: firstOfMonth, to: today });

  const { data, isFetching, error } = useQuery<{ data: TechnicianData }>({
    queryKey: ['reports', 'technicians', applied],
    queryFn: () => apiFetch(`/reports/technicians?from=${applied.from}&to=${applied.to}`),
  });

  function handleApply(e: FormEvent) {
    e.preventDefault();
    setApplied({ from, to });
  }

  const techs = data?.data?.technicians ?? [];
  const totalCompleted = techs.reduce((a, t) => a + Number(t.completed), 0);
  const totalJobs = techs.reduce((a, t) => a + Number(t.total_jobs), 0);
  const avgHours = techs.length > 0
    ? (techs.reduce((a, t) => a + (t.avg_completion_hours ?? 0), 0) / techs.length).toFixed(1)
    : '—';

  return (
    <div style={styles.tabContent}>
      <form onSubmit={handleApply} style={styles.filterRow}>
        <label style={styles.label}>{t('ui.reports.from')}</label>
        <input type="date" value={from} onChange={e => setFrom(e.target.value)} style={styles.input} />
        <label style={styles.label}>{t('ui.reports.to')}</label>
        <input type="date" value={to} onChange={e => setTo(e.target.value)} style={styles.input} />
        <button type="submit" style={styles.btn}>{t('ui.reports.apply')}</button>
      </form>

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}
      {data && (
        <>
          <div style={styles.kpiRow}>
            <KpiCard label={t('ui.reports.totalJobs')} value={String(totalJobs)} sub={`${applied.from} – ${applied.to}`} color="#4a90e2" />
            <KpiCard label={t('ui.reports.completed')} value={String(totalCompleted)} sub={totalJobs > 0 ? pct(totalCompleted, totalJobs) + ' completion' : '—'} color="#27ae60" />
            <KpiCard label={t('ui.reports.avgCompletion')} value={avgHours === '—' ? '—' : `${avgHours}h`} sub="Across technicians" color="#9b59b6" />
            <KpiCard label={t('ui.reports.technicians')} value={String(techs.length)} sub="With assigned jobs" color="#e67e22" />
          </div>

          <h3 style={styles.sectionTitle}>{t('ui.reports.perTechnicianBreakdown')}</h3>
          <table style={styles.table}>
            <thead>
              <tr>
                {['Technician', 'Total', 'Completed', 'In Progress', 'Cancelled', 'Avg Completion'].map(h => (
                  <th key={h} style={styles.th}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {techs.map(t => (
                <tr key={t.user_id}>
                  <td style={styles.td}>{t.first_name} {t.last_name}</td>
                  <td style={styles.td}>{t.total_jobs}</td>
                  <td style={{ ...styles.td, color: '#27ae60', fontWeight: 600 }}>{t.completed}</td>
                  <td style={styles.td}>{t.in_progress}</td>
                  <td style={{ ...styles.td, color: '#e74c3c' }}>{t.cancelled}</td>
                  <td style={styles.td}>{t.avg_completion_hours != null ? `${t.avg_completion_hours}h` : '—'}</td>
                </tr>
              ))}
              {techs.length === 0 && (
                <tr><td colSpan={6} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>{t('ui.reports.noDataForThisPeriod')}</td></tr>
              )}
            </tbody>
          </table>
          {data.data && <p style={styles.muted}>{t('ui.reports.generated')}{new Date(data.data.generated_at).toLocaleString()}</p>}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// KPI card
// ---------------------------------------------------------------------------

function KpiCard({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <div style={{ ...styles.kpiCard, borderTop: `4px solid ${color}` }}>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: '1.4rem', fontWeight: 700, color }}>{value}</div>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 2 }}>{sub}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Types for §15 new tabs
// ---------------------------------------------------------------------------

// Network report
interface NetworkReportData {
  device_reboots: number;
  capacity_forecast: { month: string; predicted_subscribers: number }[];
  pon_utilization: { olt_id: number; olt_name?: string; utilization_pct: number }[];
}

// Compliance report
interface RetentionRow {
  table_name: string;
  old_record_count: number;
}
interface ConnectionLoggingReadinessSummary {
  active_nas: number;
  status: string;
  session_logger: {
    configured: boolean;
  };
}
interface InterceptionReadiness {
  has_nas: boolean;
  has_radius_setup?: boolean;
  ready: boolean;
  status?: string;
  connection_logging?: ConnectionLoggingReadinessSummary;
  disclaimer?: string | null;
}
interface ComplianceReportData {
  data_retention: RetentionRow[];
  interception_readiness: InterceptionReadiness;
}

function connectionLoggingStatusKey(status: string | undefined): string {
  switch (status) {
    case 'ready':
      return 'reports.connectionLogging.statuses.ready';
    case 'waiting_for_traffic':
      return 'reports.connectionLogging.statuses.waitingForTraffic';
    case 'not_configured':
      return 'reports.connectionLogging.statuses.notConfigured';
    case 'not_applicable':
      return 'reports.connectionLogging.statuses.notApplicable';
    default:
      return 'reports.connectionLogging.statuses.unknown';
  }
}

function connectionLoggingStatusColor(status: string | undefined): string {
  switch (status) {
    case 'ready': return '#27ae60';
    case 'waiting_for_traffic': return '#e67e22';
    case 'not_configured': return '#e74c3c';
    default: return '#6b7280';
  }
}

// Scheduled reports
interface ScheduledReport {
  id: number;
  report_def_name: string;
  format: string;
  cron_expression: string;
  is_enabled: number | boolean;
  last_run_at: string | null;
  recipients?: string | null;
}
interface ScheduledReportListData {
  data: ScheduledReport[];
  meta: { total: number; page: number; limit: number };
}

// Custom reports
interface CustomReport {
  id: number;
  name: string;
  query_type: string;
  is_public: number | boolean;
  sql_query?: string;
}
interface CustomReportListData {
  data: CustomReport[];
  meta: { total: number; page: number; limit: number };
}
interface CustomReportResult {
  rows: Record<string, unknown>[];
  fields: string[];
}

// Dashboard widgets
interface DashboardWidget {
  id: number;
  widget_type: string;
  title: string;
  position_x: number;
  position_y: number;
  width: number;
  height: number;
}
interface DashboardWidgetListData {
  data: DashboardWidget[];
  meta: { total: number; page: number; limit: number };
}

const WIDGET_TYPES = [
  'revenue_chart',
  'subscriber_growth',
  'aging_summary',
  'capacity_forecast',
  'custom',
] as const;

// ---------------------------------------------------------------------------
// Tab: Network
// ---------------------------------------------------------------------------

function NetworkTab() {
  const { t } = useTranslation();
  const { data, isFetching, error } = useQuery<{ data: NetworkReportData }>({
    queryKey: ['reports', 'network'],
    queryFn: () => apiFetch('/reports/network'),
  });

  const d = data?.data;

  return (
    <div style={styles.tabContent}>
      <h2 style={styles.sectionTitle}>{t('reports.networkReports')}</h2>
      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}
      {d && (
        <>
          <div style={styles.kpiRow}>
            <KpiCard
              label={t('reports.deviceReboots')}
              value={String(d.device_reboots ?? 0)}
              sub=""
              color="#e67e22"
            />
          </div>

          {d.capacity_forecast && d.capacity_forecast.length > 0 && (
            <>
              <h3 style={styles.sectionTitle}>{t('reports.capacityForecast')}</h3>
              <LineChart
                labels={d.capacity_forecast.map(r => r.month)}
                series={[
                  {
                    label: 'Predicted Subscribers',
                    values: d.capacity_forecast.map(r => Number(r.predicted_subscribers)),
                    color: '#4a90e2',
                  },
                ]}
              />
            </>
          )}

          {d.pon_utilization && d.pon_utilization.length > 0 && (
            <>
              <h3 style={styles.sectionTitle}>{t('reports.ponUtilization')}</h3>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>OLT ID</th>
                    <th style={styles.th}>{t('ui.reports.name')}</th>
                    <th style={styles.th}>{t('ui.reports.utilization')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.pon_utilization.map(row => (
                    <tr key={row.olt_id}>
                      <td style={styles.td}>{row.olt_id}</td>
                      <td style={styles.td}>{row.olt_name ?? '—'}</td>
                      <td style={styles.td}>{Number(row.utilization_pct).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Compliance
// ---------------------------------------------------------------------------

function ComplianceTab() {
  const { t } = useTranslation();
  const { data, isFetching, error } = useQuery<{ data: ComplianceReportData }>({
    queryKey: ['reports', 'compliance'],
    queryFn: () => apiFetch('/reports/compliance'),
  });

  const d = data?.data;
  const readiness = d?.interception_readiness;
  const connectionLogging = readiness?.connection_logging;
  const hasNas = connectionLogging
    ? connectionLogging.active_nas > 0
    : Boolean(readiness?.has_nas);
  const loggerConfigured = connectionLogging?.session_logger.configured
    ?? readiness?.has_radius_setup
    ?? false;
  const operationalStatus = readiness?.status
    ?? connectionLogging?.status
    ?? (readiness?.ready ? 'ready' : undefined);
  const disclaimer = readiness?.disclaimer?.trim()
    || t('reports.connectionLogging.disclaimerFallback');

  return (
    <div style={styles.tabContent}>
      <h2 style={styles.sectionTitle}>{t('reports.complianceReports')}</h2>
      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}
      {d && (
        <>
          {/* Operational connection-logging health; this is not legal certification. */}
          <h3 style={styles.sectionTitle}>{t('reports.operationalConnectionLoggingReadiness')}</h3>
          {readiness && (
            <div style={{ ...styles.kpiCard, maxWidth: 560, marginBottom: 20 }}>
              <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                    {t('reports.connectionLogging.activeNas')}
                  </div>
                  <span style={{
                    ...styles.badge,
                    background: hasNas ? '#27ae60' : '#e74c3c',
                  }} aria-label={t('reports.connectionLogging.activeNas')}>
                    {t(hasNas ? 'reports.connectionLogging.yes' : 'reports.connectionLogging.no')}
                  </span>
                </div>
                <div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                    {t('reports.connectionLogging.sessionAccountingConfigured')}
                  </div>
                  <span style={{
                    ...styles.badge,
                    background: loggerConfigured ? '#27ae60' : '#e74c3c',
                  }} aria-label={t('reports.connectionLogging.sessionAccountingConfigured')}>
                    {t(loggerConfigured ? 'reports.connectionLogging.yes' : 'reports.connectionLogging.no')}
                  </span>
                </div>
                <div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                    {t('reports.connectionLogging.operationalStatus')}
                  </div>
                  <span style={{
                    ...styles.badge,
                    background: connectionLoggingStatusColor(operationalStatus),
                  }} aria-label={t('reports.connectionLogging.operationalStatus')}>
                    {t(connectionLoggingStatusKey(operationalStatus))}
                  </span>
                </div>
              </div>
              <p role="note" style={{ ...styles.muted, margin: '12px 0 0' }}>
                {disclaimer}
              </p>
            </div>
          )}

          {/* Data retention table */}
          {d.data_retention && d.data_retention.length > 0 && (
            <>
              <h3 style={styles.sectionTitle}>{t('reports.dataRetention')}</h3>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>{t('ui.reports.table')}</th>
                    <th style={styles.th}>{t('ui.reports.oldRecordCount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {d.data_retention.map(row => (
                    <tr key={row.table_name}>
                      <td style={styles.td}>{row.table_name}</td>
                      <td style={styles.td}>{row.old_record_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Scheduled Reports
// ---------------------------------------------------------------------------

interface ScheduledReportForm {
  report_def_name: string;
  format: string;
  cron_expression: string;
  recipients: string;
}

function ScheduledTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<ScheduledReportForm>({
    report_def_name: '',
    format: 'csv',
    cron_expression: '0 8 * * 1',
    recipients: '',
  });
  const [createError, setCreateError] = useState('');

  const { data, isFetching, error } = useQuery<ScheduledReportListData>({
    queryKey: ['scheduled-reports'],
    queryFn: () => apiFetch('/scheduled-reports'),
  });

  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/scheduled-reports', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['scheduled-reports'] });
      setShowCreate(false);
      setForm({ report_def_name: '', format: 'csv', cron_expression: '0 8 * * 1', recipients: '' });
      setCreateError('');
    },
    onError: (err: Error) => setCreateError(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/scheduled-reports/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['scheduled-reports'] }),
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMut.mutate({
      report_def_name: form.report_def_name,
      format: form.format,
      cron_expression: form.cron_expression,
      recipients: form.recipients ? form.recipients.split(',').map(s => s.trim()) : [],
    });
  }

  const rows = data?.data ?? [];

  return (
    <div style={styles.tabContent}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ ...styles.sectionTitle, margin: 0 }}>{t('reports.scheduledReports')}</h3>
        <button onClick={() => setShowCreate(true)} style={styles.btnPrimary}>
          + {t('reports.createScheduledReport')}
        </button>
      </div>

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}

      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.th}>ID</th>
            <th style={styles.th}>{t('reports.reportDefName')}</th>
            <th style={styles.th}>{t('reports.format')}</th>
            <th style={styles.th}>{t('reports.schedule')}</th>
            <th style={styles.th}>{t('ui.reports.enabled')}</th>
            <th style={styles.th}>{t('ui.reports.lastRun')}</th>
            <th style={styles.th}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id}>
              <td style={styles.td}>{r.id}</td>
              <td style={styles.td}>{r.report_def_name}</td>
              <td style={styles.td}>{r.format}</td>
              <td style={styles.td} title={r.cron_expression}>{describeSchedule(r.cron_expression, t)}</td>
              <td style={styles.td}>
                <span style={{ ...styles.badge, background: r.is_enabled ? '#27ae60' : '#95a5a6' }}>
                  {r.is_enabled ? 'Yes' : 'No'}
                </span>
              </td>
              <td style={styles.td}>{r.last_run_at ? r.last_run_at.slice(0, 16).replace('T', ' ') : '—'}</td>
              <td style={styles.td}>
                <button
                  onClick={() => deleteMut.mutate(r.id)}
                  disabled={deleteMut.isPending}
                  style={{ ...styles.btnSm, color: '#e74c3c' }}
                >
                  {t('ui.reports.delete')}
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && !isFetching && (
            <tr>
              <td colSpan={7} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>
                {t('ui.reports.noScheduledReports')}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {showCreate && (
        <Modal
          title={t('reports.createScheduledReport')}
          onClose={() => { setShowCreate(false); setCreateError(''); }}
        >
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label={t('reports.reportDefName')}>
              <input
                required
                value={form.report_def_name}
                onChange={e => setForm(f => ({ ...f, report_def_name: e.target.value }))}
                style={styles.input}
              />
            </Field>
            <Field label={t('reports.format')}>
              <select
                value={form.format}
                onChange={e => setForm(f => ({ ...f, format: e.target.value }))}
                style={styles.input}
              >
                <option value="csv">CSV</option>
                <option value="pdf">PDF</option>
                <option value="xlsx">{t('ui.reports.xlsx')}</option>
                <option value="json">JSON</option>
              </select>
            </Field>
            <SchedulePicker value={form.cron_expression} onChange={cron => setForm(f => ({ ...f, cron_expression: cron }))} inputStyle={styles.input} />
            <Field label={t('reports.recipients')}>
              <input
                value={form.recipients}
                onChange={e => setForm(f => ({ ...f, recipients: e.target.value }))}
                style={styles.input}
                placeholder={t('ui.reports.email1ExampleComEmail2Example')}
              />
            </Field>
            {createError && <p style={styles.error}>{createError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                onClick={() => { setShowCreate(false); setCreateError(''); }}
                style={styles.btnSm}
              >
                {t('ui.reports.cancel')}
              </button>
              <button type="submit" disabled={createMut.isPending} style={styles.btnPrimary}>
                {createMut.isPending ? 'Creating…' : t('reports.createScheduledReport')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Custom Reports
// ---------------------------------------------------------------------------

interface CustomReportForm {
  name: string;
  query_type: string;
  sql_query: string;
}

function CustomTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const mayManageSql = user?.is_install_operator === true;
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<CustomReportForm>({ name: '', query_type: 'sql', sql_query: '' });
  const [createError, setCreateError] = useState('');
  const [execResult, setExecResult] = useState<CustomReportResult | null>(null);
  const [execError, setExecError] = useState('');

  const { data, isFetching, error } = useQuery<CustomReportListData>({
    queryKey: ['custom-reports'],
    queryFn: () => apiFetch('/custom-reports'),
  });

  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/custom-reports', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['custom-reports'] });
      setShowCreate(false);
      setForm({ name: '', query_type: 'sql', sql_query: '' });
      setCreateError('');
    },
    onError: (err: Error) => setCreateError(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/custom-reports/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['custom-reports'] }),
  });

  const execMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch<CustomReportResult>(`/custom-reports/${id}/execute`, { method: 'POST' }),
    onSuccess: (result) => {
      setExecResult(result);
      setExecError('');
    },
    onError: (err: Error) => setExecError(err.message),
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMut.mutate({
      name: form.name,
      query_type: form.query_type,
      sql_query: form.sql_query,
    });
  }

  const rows = data?.data ?? [];

  return (
    <div style={styles.tabContent}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ ...styles.sectionTitle, margin: 0 }}>{t('reports.customReports')}</h3>
        {mayManageSql && (
          <button onClick={() => setShowCreate(true)} style={styles.btnPrimary}>
            + {t('reports.createCustomReport')}
          </button>
        )}
      </div>

      {!mayManageSql && <p style={styles.muted}>{t('reports.customReportsOperatorOnly')}</p>}

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}

      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.th}>ID</th>
            <th style={styles.th}>{t('ui.reports.name')}</th>
            <th style={styles.th}>{t('reports.queryType')}</th>
            <th style={styles.th}>{t('ui.reports.public')}</th>
            <th style={styles.th}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id}>
              <td style={styles.td}>{r.id}</td>
              <td style={styles.td}>{r.name}</td>
              <td style={styles.td}>{r.query_type}</td>
              <td style={styles.td}>
                <span style={{ ...styles.badge, background: r.is_public ? '#27ae60' : '#95a5a6' }}>
                  {r.is_public ? 'Yes' : 'No'}
                </span>
              </td>
              <td style={{ ...styles.td, display: 'flex', gap: 6 }}>
                {mayManageSql && (
                  <button
                    onClick={() => execMut.mutate(r.id)}
                    disabled={execMut.isPending}
                    style={styles.btnSm}
                  >
                    {t('reports.execute')}
                  </button>
                )}
                <button
                  onClick={() => deleteMut.mutate(r.id)}
                  disabled={deleteMut.isPending}
                  style={{ ...styles.btnSm, color: '#e74c3c' }}
                >
                  {t('ui.reports.delete')}
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && !isFetching && (
            <tr>
              <td colSpan={5} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>
                {t('ui.reports.noCustomReports')}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {execError && <p style={{ ...styles.error, marginTop: 8 }}>{execError}</p>}

      {execResult && (
        <>
          <h3 style={styles.sectionTitle}>{t('reports.executeResult')}</h3>
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  {execResult.fields.map(f => (
                    <th key={f} style={styles.th}>{f}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {execResult.rows.map((row, i) => (
                  <tr key={i}>
                    {execResult.fields.map(f => (
                      <td key={f} style={styles.td}>{String(row[f] ?? '—')}</td>
                    ))}
                  </tr>
                ))}
                {execResult.rows.length === 0 && (
                  <tr>
                    <td colSpan={execResult.fields.length} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>
                      {t('ui.reports.noRowsReturned')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {showCreate && mayManageSql && (
        <Modal
          title={t('reports.createCustomReport')}
          onClose={() => { setShowCreate(false); setCreateError(''); }}
        >
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label={t('ui.reports.name')}>
              <input
                required
                value={form.name}
                onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                style={styles.input}
              />
            </Field>
            <Field label={t('reports.queryType')}>
              <select
                value={form.query_type}
                onChange={e => setForm(f => ({ ...f, query_type: e.target.value }))}
                style={styles.input}
              >
                <option value="sql">{t('ui.reports.sql')}</option>
              </select>
            </Field>
            <Field label={t('reports.sqlQuery')}>
              <textarea
                required
                value={form.sql_query}
                onChange={e => setForm(f => ({ ...f, sql_query: e.target.value }))}
                style={{ ...styles.input, height: 120, resize: 'vertical', fontFamily: 'var(--font-mono, monospace)' }}
                placeholder={t('ui.reports.selectFromClientsLimit10')}
              />
            </Field>
            {createError && <p style={styles.error}>{createError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                onClick={() => { setShowCreate(false); setCreateError(''); }}
                style={styles.btnSm}
              >
                {t('ui.reports.cancel')}
              </button>
              <button type="submit" disabled={createMut.isPending} style={styles.btnPrimary}>
                {createMut.isPending ? 'Creating…' : t('reports.createCustomReport')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Tab: Dashboard Widgets
// ---------------------------------------------------------------------------

interface WidgetForm {
  widget_type: string;
  title: string;
}

function WidgetsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState<WidgetForm>({ widget_type: 'revenue_chart', title: '' });
  const [createError, setCreateError] = useState('');

  const { data, isFetching, error } = useQuery<DashboardWidgetListData>({
    queryKey: ['dashboard-widgets'],
    queryFn: () => apiFetch('/dashboard-widgets'),
  });

  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch('/dashboard-widgets', { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['dashboard-widgets'] });
      setShowCreate(false);
      setForm({ widget_type: 'revenue_chart', title: '' });
      setCreateError('');
    },
    onError: (err: Error) => setCreateError(err.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      apiFetch(`/dashboard-widgets/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['dashboard-widgets'] }),
  });

  const savePositionsMut = useMutation({
    mutationFn: (widgets: DashboardWidget[]) =>
      apiFetch('/dashboard-widgets/batch', {
        method: 'PUT',
        body: JSON.stringify({
          widgets: widgets.map(w => ({
            id: w.id,
            position_x: w.position_x,
            position_y: w.position_y,
            width: w.width,
            height: w.height,
          })),
        }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['dashboard-widgets'] }),
  });

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMut.mutate({ widget_type: form.widget_type, title: form.title });
  }

  const rows = data?.data ?? [];

  return (
    <div style={styles.tabContent}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
        <h3 style={{ ...styles.sectionTitle, margin: 0 }}>{t('reports.dashboardWidgets')}</h3>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            onClick={() => savePositionsMut.mutate(rows)}
            disabled={savePositionsMut.isPending || rows.length === 0}
            style={styles.btn}
          >
            {savePositionsMut.isPending ? 'Saving…' : t('reports.savePositions')}
          </button>
          <button onClick={() => setShowCreate(true)} style={styles.btnPrimary}>
            + {t('reports.createWidget')}
          </button>
        </div>
      </div>

      {isFetching && <p style={styles.muted}>{t('ui.reports.loading')}</p>}
      {error && <p style={styles.error}>{String(error)}</p>}

      <table style={styles.table}>
        <thead>
          <tr>
            <th style={styles.th}>ID</th>
            <th style={styles.th}>{t('reports.widgetType')}</th>
            <th style={styles.th}>{t('reports.title')}</th>
            <th style={styles.th}>X</th>
            <th style={styles.th}>Y</th>
            <th style={styles.th}>W</th>
            <th style={styles.th}>H</th>
            <th style={styles.th}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id}>
              <td style={styles.td}>{r.id}</td>
              <td style={styles.td}>
                <span style={{ ...styles.badge, background: '#4a90e2' }}>{r.widget_type}</span>
              </td>
              <td style={styles.td}>{r.title}</td>
              <td style={styles.td}>{r.position_x}</td>
              <td style={styles.td}>{r.position_y}</td>
              <td style={styles.td}>{r.width}</td>
              <td style={styles.td}>{r.height}</td>
              <td style={styles.td}>
                <button
                  onClick={() => deleteMut.mutate(r.id)}
                  disabled={deleteMut.isPending}
                  style={{ ...styles.btnSm, color: '#e74c3c' }}
                >
                  {t('ui.reports.delete')}
                </button>
              </td>
            </tr>
          ))}
          {rows.length === 0 && !isFetching && (
            <tr>
              <td colSpan={8} style={{ ...styles.td, textAlign: 'center', color: 'var(--text-muted)' }}>
                {t('ui.reports.noWidgetsConfigured')}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {showCreate && (
        <Modal
          title={t('reports.createWidget')}
          onClose={() => { setShowCreate(false); setCreateError(''); }}
        >
          <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Field label={t('reports.widgetType')}>
              <select
                value={form.widget_type}
                onChange={e => setForm(f => ({ ...f, widget_type: e.target.value }))}
                style={styles.input}
              >
                {WIDGET_TYPES.map(wt => (
                  <option key={wt} value={wt}>{wt}</option>
                ))}
              </select>
            </Field>
            <Field label={t('reports.title')}>
              <input
                required
                value={form.title}
                onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                style={styles.input}
              />
            </Field>
            {createError && <p style={styles.error}>{createError}</p>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                onClick={() => { setShowCreate(false); setCreateError(''); }}
                style={styles.btnSm}
              >
                {t('ui.reports.cancel')}
              </button>
              <button type="submit" disabled={createMut.isPending} style={styles.btnPrimary}>
                {createMut.isPending ? 'Creating…' : t('reports.createWidget')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

function ReportsTabBar({ tab, shown, onTabChange }: { tab: Tab; shown: readonly Tab[]; onTabChange: (t: Tab) => void }) {
  const { t } = useTranslation();
  const TABS = ([
    { key: 'dashboard', label: t('reports.dashboardTab') },
    { key: 'revenue', label: '💰 Revenue' },
    { key: 'growth', label: '📈 Subscriber Growth' },
    { key: 'aging', label: '⏳ AR Aging' },
    { key: 'technicians', label: '🔧 Technicians' },
    { key: 'exports', label: '⬇ Export' },
    { key: 'network', label: t('reports.networkTab') },
    { key: 'compliance', label: t('reports.complianceTab') },
    { key: 'scheduled', label: t('reports.scheduledTab') },
    { key: 'custom', label: t('reports.customTab') },
    { key: 'widgets', label: t('reports.widgetsTab') },
  ] as { key: Tab; label: string }[]).filter(tabDef => shown.includes(tabDef.key));
  return (
    <div style={styles.tabs}>
      {TABS.map(tabDef => (
        <button
          key={tabDef.key}
          onClick={() => onTabChange(tabDef.key)}
          style={{ ...styles.tabBtn, ...(tab === tabDef.key ? styles.tabBtnActive : {}) }}
        >
          {tabDef.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Export panel — CSV downloads for core datasets
// ---------------------------------------------------------------------------

const EXPORTS: { path: ExportPath; filename: string; label: string }[] = [
  { path: '/export/clients', filename: 'clients.csv', label: 'Clients' },
  { path: '/export/contracts', filename: 'contracts.csv', label: 'Contracts' },
  { path: '/export/invoices', filename: 'invoices.csv', label: 'Invoices' },
  { path: '/export/payments', filename: 'payments.csv', label: 'Payments' },
];

function ExportPanel() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<ExportPath | null>(null);
  const [error, setError] = useState('');

  async function handleExport(path: ExportPath, filename: string) {
    setBusy(path);
    setError('');
    try {
      await downloadCsv(path, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate export');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div style={styles.tabContent}>
      <h2 style={{ margin: '0 0 4px', fontSize: '1.05rem' }}>{t('ui.reports.exportDataCsv')}</h2>
      <p style={{ margin: '0 0 14px', color: 'var(--text-muted)', fontSize: '0.85rem' }}>
        {t('ui.reports.downloadACsvSnapshotOf')}
      </p>
      {error && <div style={styles.exportError}>{error}</div>}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {EXPORTS.map(e => (
          <button
            key={e.path}
            style={styles.btnPrimary}
            onClick={() => handleExport(e.path, e.filename)}
            disabled={busy !== null}
          >
            {busy === e.path ? 'Exporting…' : `⬇ ${e.label}`}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Reports() {
  const { t } = useTranslation();
  const { user } = useAuth();
  // The dashboard and its Widgets tab need the widget permissions. Without
  // them Reports opens on Revenue instead of on a refused request.
  const shown = ALL_TABS.filter(key => (key === 'dashboard' ? can(user, 'dashboard_widgets.view')
    : key === 'widgets' ? can(user, 'dashboard_widgets.view')
      : key === 'technicians' ? can(user, 'reports.technicians') || can(user, 'audit_logs.view') : true));
  const [tab, setTab] = useTabParam<Tab>(shown);

  return (
    <div style={styles.page}>
      <h1 style={styles.pageTitle}>{t('ui.reports.reports')}</h1>

      <ReportsTabBar tab={tab} shown={shown} onTabChange={setTab} />

      {tab === 'dashboard' && <AnalyticsDashboard whenEmpty={<><DashboardEmptyNote onAdd={shown.includes('widgets') ? () => setTab('widgets') : undefined} /><RevenueTab /></>} />}
      {tab === 'revenue' && <RevenueTab />}
      {tab === 'growth' && <GrowthTab />}
      {tab === 'aging' && <AgingTab />}
      {tab === 'technicians' && <TechnicianTab />}
      {tab === 'exports' && <ExportPanel />}
      {tab === 'network' && <NetworkTab />}
      {tab === 'compliance' && <ComplianceTab />}
      {tab === 'scheduled' && <ScheduledTab />}
      {tab === 'custom' && <CustomTab />}
      {tab === 'widgets' && <WidgetsTab />}
    </div>
  );
}
