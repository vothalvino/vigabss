// =============================================================================
// VigaBSS 5.0 — Regulatory Filing Viewer
// =============================================================================
// Page at /regulatory-filings. Lists the IFT/CRT regulatory filings (annual
// reports, statistics, tariff registrations, coverage/QoS reports, spectrum
// usage) tracked for the organization, with their reporting period, submission
// date, acknowledgement number and lifecycle status, and lets staff with the
// right record a filing and update it.
// =============================================================================

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { api } from '@/api/client';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { extractApiError, overlay, modalBox, errorBox, labelStyle, inputStyle, submitBtn, cancelBtn } from '@/components/ClientFormModal';
import { styles, capitalize, fmtDate } from './crudStyles';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';
import { useTranslation } from 'react-i18next';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface RegulatoryFiling {
  id: number;
  concession_title_id?: number | null;
  filing_type: string;
  period_start: string | null;
  period_end: string | null;
  filed_at: string | null;
  acknowledgement_number: string | null;
  status: string;
  notes: string | null;
}

interface FilingsResponse {
  data: RegulatoryFiling[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

const DEFAULT_PAGE_SIZE = 50;
const STATUSES = ['pending', 'filed', 'accepted', 'rejected', 'overdue'];
const TYPES = ['annual_report', 'quarterly_stats', 'tariff_registration', 'qos_report', 'coverage_report', 'spectrum_usage', 'other'] as const;

interface TitleOption { id: number; title_number: string }

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

async function fetchFilings(page: number, status: string): Promise<FilingsResponse> {
  const query: Record<string, string | number> = { page, limit: DEFAULT_PAGE_SIZE };
  if (status) query.status = status;
  const res = await api.GET('/regulatory-filings', { params: { query: query } });
  if (res.error) throw new Error('Failed to load regulatory filings');
  return res.data as unknown as FilingsResponse;
}

// ---------------------------------------------------------------------------
// Status badge
// ---------------------------------------------------------------------------

const STATUS_COLORS: StatusColors = {
  pending: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
  filed: { bg: 'var(--info-soft)', color: 'var(--info)' },
  accepted: { bg: 'var(--success-soft)', color: 'var(--success)' },
  rejected: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  overdue: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
};

function fmtPeriod(start: string | null, end: string | null): string {
  if (!start && !end) return '—';
  const s = start ? fmtDate(start) : '…';
  const e = end ? fmtDate(end) : '…';
  return `${s} → ${e}`;
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

const dateOnly = (value: string | null | undefined) => (value ? value.slice(0, 10) : '');

function FilingFormModal({ initial, onClose, onSaved }: { initial?: RegulatoryFiling; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [form, setForm] = useState({
    filing_type: initial?.filing_type ?? 'annual_report',
    concession_title_id: initial?.concession_title_id ? String(initial.concession_title_id) : '',
    period_start: dateOnly(initial?.period_start),
    period_end: dateOnly(initial?.period_end),
    filed_at: dateOnly(initial?.filed_at),
    acknowledgement_number: initial?.acknowledgement_number ?? '',
    status: initial?.status ?? 'pending',
    notes: initial?.notes ?? '',
  });
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(p => ({ ...p, [key]: e.target.value }));

  // The title is chosen by its number, never typed as an id.
  const canPickTitle = can(user, 'concession_titles.view');
  const titlesQ = useQuery({
    queryKey: ['regulatory-filings', 'titles'],
    queryFn: async () => {
      const res = await api.GET('/concession-titles', { params: { query: { page: 1, limit: 100 } } });
      if (res.error) throw new Error('Failed to load concession titles');
      return (res.data as { data?: TitleOption[] }).data ?? [];
    },
    enabled: canPickTitle,
  });
  const titleOptions = titlesQ.data ?? [];
  const linkedMissing = form.concession_title_id !== '' && !titleOptions.some(o => String(o.id) === form.concession_title_id);

  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => (initial
      ? apiFetch(`/regulatory-filings/${initial.id}`, { method: 'PUT', body: JSON.stringify(body) })
      : apiFetch('/regulatory-filings', { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => { onSaved(); onClose(); },
    onError: (err: unknown) => setError(extractApiError(err, t('regulatoryFilings.saveFailed'))),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (form.period_start && form.period_end && form.period_end < form.period_start) {
      setError(t('regulatoryFilings.periodOrder'));
      return;
    }
    const body: Record<string, unknown> = { filing_type: form.filing_type, status: form.status };
    if (form.concession_title_id) body.concession_title_id = Number(form.concession_title_id);
    const optional = { period_start: form.period_start, period_end: form.period_end, filed_at: form.filed_at, acknowledgement_number: form.acknowledgement_number.trim(), notes: form.notes.trim() };
    for (const [key, value] of Object.entries(optional)) {
      if (value) body[key] = value;
    }
    setError('');
    mutation.mutate(body);
  }

  const heading = initial ? t('regulatoryFilings.editFiling', { id: initial.id }) : t('regulatoryFilings.newFiling');
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={heading}>
      <div style={{ ...modalBox, width: 500, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 1rem' }}>{heading}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <label style={labelStyle} htmlFor="rf-type">{t('regulatoryFilings.fields.type')}</label>
          <select id="rf-type" style={inputStyle} value={form.filing_type} onChange={set('filing_type')}>
            {TYPES.map(v => <option key={v} value={v}>{t(`regulatoryFilings.type.${v}`)}</option>)}
          </select>

          {(canPickTitle || linkedMissing) && (
            <>
              <label style={labelStyle} htmlFor="rf-title">{t('regulatoryFilings.fields.title')}</label>
              <select id="rf-title" style={inputStyle} value={form.concession_title_id} onChange={set('concession_title_id')} disabled={!canPickTitle}>
                <option value="">{t('regulatoryFilings.fields.noTitle')}</option>
                {linkedMissing && <option value={form.concession_title_id}>#{form.concession_title_id}</option>}
                {titleOptions.map(o => <option key={o.id} value={o.id}>{o.title_number}</option>)}
              </select>
            </>
          )}

          <label style={labelStyle} htmlFor="rf-start">{t('regulatoryFilings.fields.periodStart')}</label>
          <input id="rf-start" style={inputStyle} type="date" value={form.period_start} onChange={set('period_start')} />

          <label style={labelStyle} htmlFor="rf-end">{t('regulatoryFilings.fields.periodEnd')}</label>
          <input id="rf-end" style={inputStyle} type="date" value={form.period_end} onChange={set('period_end')} />

          <label style={labelStyle} htmlFor="rf-status">{t('regulatoryFilings.fields.status')}</label>
          <select id="rf-status" style={inputStyle} value={form.status} onChange={set('status')}>
            {STATUSES.map(v => <option key={v} value={v}>{t(`regulatoryFilings.status.${v}`)}</option>)}
          </select>

          <label style={labelStyle} htmlFor="rf-filed">{t('regulatoryFilings.fields.filedOn')}</label>
          <input id="rf-filed" style={inputStyle} type="date" value={form.filed_at} onChange={set('filed_at')} />

          <label style={labelStyle} htmlFor="rf-ack">{t('regulatoryFilings.fields.ack')}</label>
          <input id="rf-ack" style={inputStyle} type="text" maxLength={100} value={form.acknowledgement_number} onChange={set('acknowledgement_number')} />

          <label style={labelStyle} htmlFor="rf-notes">{t('regulatoryFilings.fields.notes')}</label>
          <textarea id="rf-notes" style={{ ...inputStyle, minHeight: 56 }} value={form.notes} onChange={set('notes')} />

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('common.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// RegulatoryFilingList component
// ---------------------------------------------------------------------------

export function RegulatoryFilingList() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const { user } = useAuth();
  const qc = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<RegulatoryFiling | null>(null);
  const canCreate = can(user, 'regulatory_filings.create');
  const canUpdate = can(user, 'regulatory_filings.update');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['regulatory-filings'] }); };

  const filingsQ = useQuery({
    queryKey: ['regulatory-filings', page, status],
    queryFn: () => fetchFilings(page, status),
  });

  function setStatusFilter(value: string) {
    setStatus(value);
    setPage(1);
  }

  const filings = filingsQ.data?.data ?? [];
  const meta = filingsQ.data?.meta;
  const totalPages = meta?.totalPages ?? 1;

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.regulatoryFilingList.regulatoryFilings')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.regulatoryFilingList.total')}</span>}
        {canCreate && (
          <button type="button" style={{ ...submitBtn, marginLeft: 'auto' }} onClick={() => setShowCreate(true)}>{t('regulatoryFilings.add')}</button>
        )}
      </div>

      <div style={styles.filterRow}>
        <label style={styles.filterLabel}>{t('ui.regulatoryFilingList.status')}</label>
        <select
          style={styles.filterSelect}
          value={status}
          onChange={e => setStatusFilter(e.target.value)}
        >
          <option value="">{t('ui.regulatoryFilingList.all')}</option>
          {STATUSES.map(s => <option key={s} value={s}>{capitalize(s)}</option>)}
        </select>
      </div>

      <div style={styles.tableCard}>
        {filingsQ.isLoading ? (
          <p style={styles.msg}>{t('ui.regulatoryFilingList.loading')}</p>
        ) : filingsQ.error ? (
          <p style={styles.msgError}>{t('ui.regulatoryFilingList.failedToLoadRegulatoryFilings')}</p>
        ) : filings.length === 0 ? (
          <p style={styles.msg}>{t('ui.regulatoryFilingList.noRegulatoryFilingsFound')}{status ? ' for the selected status' : ''}.</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {(['id', 'type', 'period', 'filedOn', 'ack', 'status', 'notes'] as const).map(
                      c => <th key={c} style={styles.th}>{t(`regulatoryFilings.columns.${c}`)}</th>,
                    )}
                    {canUpdate && <th style={styles.th} aria-label={t('regulatoryFilings.columns.actions')} />}
                  </tr>
                </thead>
                <tbody>
                  {filings.map(f => (
                    <tr key={f.id} style={styles.tr}>
                      <td style={styles.td}>#{f.id}</td>
                      <td style={{ ...styles.td, fontWeight: 500 }}>
                        {f.filing_type ? t(`regulatoryFilings.type.${f.filing_type}`, { defaultValue: f.filing_type.replace(/_/g, ' ') }) : '—'}
                      </td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{fmtPeriod(f.period_start, f.period_end)}</td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>{f.filed_at ? fmtDate(f.filed_at) : '—'}</td>
                      <td style={{ ...styles.td, fontFamily: 'monospace' }}>{f.acknowledgement_number ?? '—'}</td>
                      <td style={styles.td}><StatusBadge status={f.status} colors={STATUS_COLORS} /></td>
                      <td style={{ ...styles.td, maxWidth: 280, overflowWrap: 'anywhere' }}>{f.notes ?? '—'}</td>
                      {canUpdate && (
                        <td style={styles.td}>
                          <button type="button" style={{ ...cancelBtn, padding: '4px 10px' }} onClick={() => setEditing(f)}>{t('common.edit')}</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                  {t('ui.regulatoryFilingList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.regulatoryFilingList.page')}{page} {t('ui.regulatoryFilingList.of')}{totalPages}</span>
                <button
                  style={styles.pageBtn}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  {t('ui.regulatoryFilingList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showCreate && <FilingFormModal onClose={() => setShowCreate(false)} onSaved={refresh} />}
      {editing && <FilingFormModal initial={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </div>
  );
}
