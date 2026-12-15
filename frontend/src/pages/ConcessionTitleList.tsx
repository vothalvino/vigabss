// =============================================================================
// VigaBSS 5.0 — Concession Titles
// =============================================================================
// Page at /concession-titles. Lists the IFT/CRT concession titles (official
// authorizations to provide telecom services) with their type, regulatory
// body, validity window and lifecycle status, and lets staff with the right
// record a title and correct it.
// =============================================================================

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { api } from '@/api/client';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { extractApiError, overlay, modalBox, errorBox, labelStyle, inputStyle, submitBtn, cancelBtn } from '@/components/ClientFormModal';
import { styles } from './crudStyles';
import { useTranslation } from 'react-i18next';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ConcessionTitle {
  id: number;
  title_number: string;
  concession_type: string | null;
  regulatory_body: string | null;
  services_authorized?: string[] | string | null;
  geographic_scope?: string | null;
  spectrum_bands?: string[] | string | null;
  granted_date: string | null;
  expiration_date: string | null;
  renewal_filed_at?: string | null;
  notes?: string | null;
  status: string;
}

interface ConcessionTitleResponse {
  data: ConcessionTitle[];
  meta: { total: number; page: number; limit: number; totalPages?: number };
}

const DEFAULT_PAGE_SIZE = 50;
const TYPES = ['commercial', 'public', 'social', 'community', 'indigenous', 'private'] as const;
const BODIES = ['CRT', 'IFT'] as const;
const STATUSES = ['active', 'pending_renewal', 'expired', 'revoked'] as const;

// ---------------------------------------------------------------------------
// Fetch helper
// ---------------------------------------------------------------------------

async function fetchConcessionTitles(page: number): Promise<ConcessionTitleResponse> {
  const query = { page, limit: DEFAULT_PAGE_SIZE };
  const res = await api.GET('/concession-titles', { params: { query: query } });
  if (res.error) throw new Error('Failed to load concession titles');
  return res.data as unknown as ConcessionTitleResponse;
}

/** A stored list (JSON array, or its text) as the comma-separated line staff type. */
function listText(value: string[] | string | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(', ');
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.join(', ') : value;
  } catch {
    return value;
  }
}

const dateOnly = (value: string | null | undefined) => (value ? value.slice(0, 10) : '');

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  const map: Record<string, { bg: string; color: string }> = {
    active: { bg: 'var(--success-soft)', color: 'var(--success)' },
    expired: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    revoked: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    pending_renewal: { bg: 'var(--warning-soft)', color: 'var(--warning)' },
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
      }}
    >
      {t(`concessionTitles.status.${status}`, { defaultValue: status.replace(/_/g, ' ') })}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

function TitleFormModal({ initial, onClose, onSaved }: { initial?: ConcessionTitle; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    title_number: initial?.title_number ?? '',
    concession_type: initial?.concession_type ?? 'commercial',
    regulatory_body: initial?.regulatory_body ?? 'CRT',
    services_authorized: listText(initial?.services_authorized),
    geographic_scope: initial?.geographic_scope ?? '',
    spectrum_bands: listText(initial?.spectrum_bands),
    granted_date: dateOnly(initial?.granted_date),
    expiration_date: dateOnly(initial?.expiration_date),
    renewal_filed_at: dateOnly(initial?.renewal_filed_at),
    status: initial?.status ?? 'active',
    notes: initial?.notes ?? '',
  });
  const [error, setError] = useState('');
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(p => ({ ...p, [key]: e.target.value }));

  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) => (initial
      ? apiFetch(`/concession-titles/${initial.id}`, { method: 'PUT', body: JSON.stringify(body) })
      : apiFetch('/concession-titles', { method: 'POST', body: JSON.stringify(body) })),
    onSuccess: () => { onSaved(); onClose(); },
    onError: (err: unknown) => setError(extractApiError(err, t('concessionTitles.saveFailed'))),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.title_number.trim() || !form.services_authorized.trim() || !form.granted_date) {
      setError(t('concessionTitles.required'));
      return;
    }
    const body: Record<string, unknown> = {
      title_number: form.title_number.trim(),
      concession_type: form.concession_type,
      regulatory_body: form.regulatory_body,
      services_authorized: form.services_authorized.trim(),
      granted_date: form.granted_date,
      status: form.status,
    };
    // An emptied optional field is only sent when it replaces a stored value.
    const optional = { geographic_scope: form.geographic_scope.trim(), spectrum_bands: form.spectrum_bands.trim(), expiration_date: form.expiration_date, renewal_filed_at: form.renewal_filed_at, notes: form.notes.trim() };
    for (const [key, value] of Object.entries(optional)) {
      if (value) body[key] = value;
    }
    setError('');
    mutation.mutate(body);
  }

  const heading = initial ? t('concessionTitles.editTitle', { number: initial.title_number }) : t('concessionTitles.newTitle');
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={heading}>
      <div style={{ ...modalBox, width: 520, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 1rem' }}>{heading}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <label style={labelStyle} htmlFor="ct-number">{t('concessionTitles.fields.titleNumber')}</label>
          <input id="ct-number" style={inputStyle} type="text" maxLength={100} value={form.title_number} onChange={set('title_number')} required />

          <label style={labelStyle} htmlFor="ct-type">{t('concessionTitles.fields.type')}</label>
          <select id="ct-type" style={inputStyle} value={form.concession_type} onChange={set('concession_type')}>
            {TYPES.map(v => <option key={v} value={v}>{t(`concessionTitles.type.${v}`)}</option>)}
          </select>

          <label style={labelStyle} htmlFor="ct-body">{t('concessionTitles.fields.regulator')}</label>
          <select id="ct-body" style={inputStyle} value={form.regulatory_body} onChange={set('regulatory_body')}>
            {BODIES.map(v => <option key={v} value={v}>{t(`concessionTitles.regulator.${v}`)}</option>)}
          </select>

          <label style={labelStyle} htmlFor="ct-services">{t('concessionTitles.fields.services')}</label>
          <input id="ct-services" style={inputStyle} type="text" value={form.services_authorized} onChange={set('services_authorized')}
            placeholder={t('concessionTitles.fields.servicesHint')} required />

          <label style={labelStyle} htmlFor="ct-scope">{t('concessionTitles.fields.scope')}</label>
          <textarea id="ct-scope" style={{ ...inputStyle, minHeight: 56 }} value={form.geographic_scope} onChange={set('geographic_scope')} />

          <label style={labelStyle} htmlFor="ct-bands">{t('concessionTitles.fields.bands')}</label>
          <input id="ct-bands" style={inputStyle} type="text" value={form.spectrum_bands} onChange={set('spectrum_bands')}
            placeholder={t('concessionTitles.fields.bandsHint')} />

          <label style={labelStyle} htmlFor="ct-granted">{t('concessionTitles.fields.granted')}</label>
          <input id="ct-granted" style={inputStyle} type="date" value={form.granted_date} onChange={set('granted_date')} required />

          <label style={labelStyle} htmlFor="ct-expires">{t('concessionTitles.fields.expires')}</label>
          <input id="ct-expires" style={inputStyle} type="date" value={form.expiration_date} onChange={set('expiration_date')} />

          <label style={labelStyle} htmlFor="ct-renewal">{t('concessionTitles.fields.renewalFiled')}</label>
          <input id="ct-renewal" style={inputStyle} type="date" value={form.renewal_filed_at} onChange={set('renewal_filed_at')} />

          <label style={labelStyle} htmlFor="ct-status">{t('concessionTitles.fields.status')}</label>
          <select id="ct-status" style={inputStyle} value={form.status} onChange={set('status')}>
            {STATUSES.map(v => <option key={v} value={v}>{t(`concessionTitles.status.${v}`)}</option>)}
          </select>

          <label style={labelStyle} htmlFor="ct-notes">{t('concessionTitles.fields.notes')}</label>
          <textarea id="ct-notes" style={{ ...inputStyle, minHeight: 56 }} value={form.notes} onChange={set('notes')} />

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
// ConcessionTitleList component
// ---------------------------------------------------------------------------

export function ConcessionTitleList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<ConcessionTitle | null>(null);
  const canCreate = can(user, 'concession_titles.create');
  const canUpdate = can(user, 'concession_titles.update');

  const titlesQ = useQuery({
    queryKey: ['concession-titles', page],
    queryFn: () => fetchConcessionTitles(page),
  });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['concession-titles'] }); };

  const titles = titlesQ.data?.data ?? [];
  const meta = titlesQ.data?.meta;
  const totalPages = meta?.totalPages ?? (meta ? Math.max(1, Math.ceil(meta.total / meta.limit)) : 1);

  const fmtDate = (d: string | null) => (d ? d.slice(0, 10) : '—');
  const columns = ['id', 'titleNumber', 'type', 'regulator', 'granted', 'expires', 'status'] as const;

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.concessionTitleList.concessionTitles')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.concessionTitleList.total')}</span>}
        {canCreate && (
          <button type="button" style={{ ...submitBtn, marginLeft: 'auto' }} onClick={() => setShowCreate(true)}>{t('concessionTitles.add')}</button>
        )}
      </div>

      <div style={styles.tableCard}>
        {titlesQ.isLoading ? (
          <p style={styles.msg}>{t('ui.concessionTitleList.loading')}</p>
        ) : titlesQ.error ? (
          <p style={styles.msgError}>{t('ui.concessionTitleList.failedToLoadConcessionTitles')}</p>
        ) : titles.length === 0 ? (
          <p style={styles.msg}>{t('ui.concessionTitleList.noConcessionTitlesRegistered')}{canCreate ? ` ${t('concessionTitles.emptyHint')}` : ''}</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {columns.map(c => <th key={c} style={styles.th}>{t(`concessionTitles.columns.${c}`)}</th>)}
                    {canUpdate && <th style={styles.th} aria-label={t('concessionTitles.columns.actions')} />}
                  </tr>
                </thead>
                <tbody>
                  {titles.map(row => (
                    <tr key={row.id} style={styles.tr}>
                      <td style={styles.td}>#{row.id}</td>
                      <td style={{ ...styles.td, fontWeight: 500 }}>{row.title_number}</td>
                      <td style={styles.td}>
                        {row.concession_type ? t(`concessionTitles.type.${row.concession_type}`, { defaultValue: row.concession_type.replace(/_/g, ' ') }) : '—'}
                      </td>
                      <td style={styles.td}>{row.regulatory_body ?? '—'}</td>
                      <td style={styles.td}>{fmtDate(row.granted_date)}</td>
                      <td style={styles.td}>{fmtDate(row.expiration_date)}</td>
                      <td style={styles.td}><StatusBadge status={row.status} /></td>
                      {canUpdate && (
                        <td style={styles.td}>
                          <button type="button" style={{ ...cancelBtn, padding: '4px 10px' }} onClick={() => setEditing(row)}>{t('common.edit')}</button>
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
                  {t('ui.concessionTitleList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.concessionTitleList.page')}{page} {t('ui.concessionTitleList.of')}{totalPages}</span>
                <button
                  style={styles.pageBtn}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                >
                  {t('ui.concessionTitleList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showCreate && <TitleFormModal onClose={() => setShowCreate(false)} onSaved={refresh} />}
      {editing && <TitleFormModal initial={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </div>
  );
}
