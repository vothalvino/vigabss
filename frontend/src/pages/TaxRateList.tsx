// =============================================================================
// VigaBSS 5.0 — Tax Rate Management
// =============================================================================
// Standalone page at /tax-rates. Lists tax rates with a status filter, paginated
// table, and "New Tax Rate" create modal plus per-row Edit and Delete
// (soft-delete). All mutations go through the typed `api` client + React Query,
// invalidating the ['tax-rates'] query so the list refreshes.
// =============================================================================

import { fractionToPercent, percentToFraction } from '@/lib/percent';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { api } from '@/api/client';
import { styles, modalStyles, RequiredMark, capitalize } from './crudStyles';
import { StatusBadge, type StatusColors } from '@/components/ui/StatusBadge';
import { useTranslation } from 'react-i18next';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface TaxRate {
  id: number;
  name: string;
  rate: number | string;
  description: string | null;
  is_default: number | boolean;
  status: string;
  // 1 when this is an install-wide shared rate (organization_id NULL) viewed
  // from an org context. Shared rates are read-only: the backend 403s writes.
  is_shared?: number | boolean;
}

interface TaxRateResponse {
  data: TaxRate[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface TaxRateBody {
  name: string;
  rate: number;
  description?: string;
  is_default?: boolean;
  status?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 25;
const STATUSES = ['active', 'inactive'];
const STATUS_FILTER_OPTIONS = ['', ...STATUSES];

// ---------------------------------------------------------------------------
// Fetch / mutate helpers
// ---------------------------------------------------------------------------

async function fetchTaxRates(page: number, statusFilter: string): Promise<TaxRateResponse> {
  const query: Record<string, string | number> = { page, limit: DEFAULT_PAGE_SIZE };
  if (statusFilter) query.status = statusFilter;
  const res = await api.GET('/tax-rates', { params: { query: query } });
  if (res.error) throw new Error('Failed to load tax rates');
  return res.data as unknown as TaxRateResponse;
}

async function createTaxRate(body: TaxRateBody): Promise<void> {
  const res = await api.POST('/tax-rates', { body: body as never });
  if (res.error) throw new Error('Failed to create tax rate');
}

async function updateTaxRate(id: number, body: Partial<TaxRateBody>): Promise<void> {
  const res = await api.PUT('/tax-rates/{id}', { params: { path: { id } }, body: body });
  if (res.error) throw new Error('Failed to update tax rate');
}

async function deleteTaxRate(id: number): Promise<void> {
  const res = await api.DELETE('/tax-rates/{id}', { params: { path: { id } } });
  if (res.error) throw new Error('Failed to delete tax rate');
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

const STATUS_COLORS: StatusColors = {
  active: { bg: 'var(--success-soft)', color: 'var(--success)' },
  inactive: { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
};

function formatRate(rate: number | string): string {
  return `${(Number(rate) * 100).toFixed(2)}%`;
}

// ---------------------------------------------------------------------------
// Tax rate form modal (create + edit)
// ---------------------------------------------------------------------------

interface TaxRateModalProps {
  taxRate: TaxRate | null;
  onClose: () => void;
  onSaved: () => void;
}

function TaxRateModal({ taxRate, onClose, onSaved }: TaxRateModalProps) {
  const { t } = useTranslation();
  const isEdit = taxRate !== null;
  const [form, setForm] = useState({
    name: taxRate?.name ?? '',
    // Typed and shown as a percentage; stored as a fraction.
    rate: fractionToPercent(taxRate?.rate),
    description: taxRate?.description ?? '',
    is_default: taxRate ? Boolean(taxRate.is_default) : false,
    status: taxRate?.status ?? 'active',
  });
  const [error, setError] = useState('');

  function setField(name: string, value: unknown) {
    setForm(prev => ({ ...prev, [name]: value }));
  }

  const mutation = useMutation({
    mutationFn: () => {
      const body: TaxRateBody = {
        name: form.name.trim(),
        rate: percentToFraction(form.rate),
        is_default: form.is_default,
        status: form.status,
      };
      if (form.description.trim()) body.description = form.description.trim();
      return isEdit ? updateTaxRate(taxRate.id, body) : createTaxRate(body);
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: () => setError('Failed to save tax rate. Check all fields and try again.'),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Name is required.');
      return;
    }
    const rate = Number(form.rate);
    if (form.rate === '' || Number.isNaN(rate) || rate < 0 || rate > 100) {
      setError(t('ui.taxRateList.ratePercentError'));
      return;
    }
    setError('');
    mutation.mutate();
  }

  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div
        style={modalStyles.panel}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={isEdit ? `Edit tax rate ${taxRate.name}` : 'New tax rate'}
      >
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{isEdit ? `📝 Edit Tax Rate #${taxRate.id}` : '🧮 New Tax Rate'}</h2>
          <button style={modalStyles.closeBtn} onClick={onClose} aria-label={t('ui.taxRateList.close')}>✕</button>
        </div>

        <form onSubmit={handleSubmit} style={modalStyles.form}>
          <label style={modalStyles.label}>
            {t('ui.taxRateList.name')}<RequiredMark />
            <input
              style={modalStyles.input}
              type="text"
              maxLength={100}
              value={form.name}
              onChange={e => setField('name', e.target.value)}
              placeholder={t('ui.taxRateList.eGVat20Iva')}
              required
            />
          </label>

          <label style={modalStyles.label}>
            {t('ui.taxRateList.ratePercent')}<RequiredMark />
            <input
              style={modalStyles.input}
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={form.rate}
              onChange={e => setField('rate', e.target.value)}
              required
            />
          </label>

          <label style={modalStyles.label}>
            {t('ui.taxRateList.description')}
            <input
              style={modalStyles.input}
              type="text"
              maxLength={5000}
              value={form.description}
              onChange={e => setField('description', e.target.value)}
              placeholder={t('ui.taxRateList.optionalExplanationOrLegalReference')}
            />
          </label>

          <label style={modalStyles.label}>
            {t('ui.taxRateList.status')}
            <select
              style={modalStyles.select}
              value={form.status}
              onChange={e => setField('status', e.target.value)}
            >
              {STATUSES.map(s => <option key={s} value={s}>{capitalize(s)}</option>)}
            </select>
          </label>

          <label style={{ ...modalStyles.label, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={form.is_default}
              onChange={e => setField('is_default', e.target.checked)}
            />
            {t('ui.taxRateList.defaultRateAppliedToNew')}
          </label>

          {error && <p style={modalStyles.error}>{error}</p>}

          <div style={modalStyles.actions}>
            <button type="button" onClick={onClose} style={styles.btnSecondary} disabled={mutation.isPending}>
              {t('ui.taxRateList.cancel')}
            </button>
            <button type="submit" style={styles.btnPrimary} disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Tax Rate'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm dialog
// ---------------------------------------------------------------------------

interface ConfirmDialogProps {
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
}

function ConfirmDialog({ message, onConfirm, onCancel }: ConfirmDialogProps) {
  const { t } = useTranslation();
  return (
    <div style={modalStyles.backdrop} onClick={onCancel}>
      <div
        style={{ ...modalStyles.panel, maxWidth: 380 }}
        onClick={e => e.stopPropagation()}
        role="alertdialog"
        aria-label={t('ui.taxRateList.confirmAction')}
      >
        <p style={{ margin: '0 0 1.25rem', fontSize: '0.95rem', color: 'var(--text-primary)' }}>{message}</p>
        <div style={modalStyles.actions}>
          <button onClick={onCancel} style={styles.btnSecondary}>{t('ui.taxRateList.noGoBack')}</button>
          <button onClick={onConfirm} style={styles.btnDanger}>{t('ui.taxRateList.yesConfirm')}</button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TaxRateList component
// ---------------------------------------------------------------------------

export function TaxRateList() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [editTaxRate, setEditTaxRate] = useState<TaxRate | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const taxRatesQ = useQuery({
    queryKey: ['tax-rates', page, statusFilter],
    queryFn: () => fetchTaxRates(page, statusFilter),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => deleteTaxRate(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tax-rates'] }),
  });

  function invalidate() {
    queryClient.invalidateQueries({ queryKey: ['tax-rates'] });
  }

  function handleFilterChange(value: string) {
    setStatusFilter(value);
    setPage(1);
  }

  const taxRates = taxRatesQ.data?.data ?? [];
  const meta = taxRatesQ.data?.meta;

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.taxRateList.taxRates')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total} {t('ui.taxRateList.total')}</span>}
        <button style={{ ...styles.btnPrimary, marginLeft: 'auto' }} onClick={() => setShowNew(true)}>
          {t('ui.taxRateList.newTaxRate')}
        </button>
      </div>

      <div style={styles.filterRow}>
        <label style={styles.filterLabel}>{t('ui.taxRateList.status2')}</label>
        <select
          style={styles.filterSelect}
          value={statusFilter}
          onChange={e => handleFilterChange(e.target.value)}
        >
          {STATUS_FILTER_OPTIONS.map(s => (
            <option key={s} value={s}>{s ? capitalize(s) : 'All'}</option>
          ))}
        </select>
        {statusFilter && (
          <button type="button" style={styles.btnSecondary} onClick={() => handleFilterChange('')}>
            {t('ui.taxRateList.clearFilter')}
          </button>
        )}
      </div>

      {deleteMutation.isError && (
        <p style={{ color: 'var(--danger)', marginBottom: '0.75rem', fontSize: '0.85rem' }}>
          {t('ui.taxRateList.actionFailedPleaseTryAgain')}
        </p>
      )}

      <div style={styles.tableCard}>
        {taxRatesQ.isLoading ? (
          <p style={styles.msg}>{t('ui.taxRateList.loading')}</p>
        ) : taxRatesQ.error ? (
          <p style={styles.msgError}>{t('ui.taxRateList.failedToLoadTaxRates')}</p>
        ) : taxRates.length === 0 ? (
          <p style={styles.msg}>{t('ui.taxRateList.noTaxRatesFound')}{statusFilter ? ` with status "${statusFilter}"` : ''}.</p>
        ) : (
          <>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    {['ID', 'Name', 'Rate', 'Description', 'Default', 'Status', 'Actions'].map(
                      h => <th key={h} style={styles.th}>{h}</th>,
                    )}
                  </tr>
                </thead>
                <tbody>
                  {taxRates.map(rate => (
                    <tr key={rate.id} style={styles.tr}>
                      <td style={styles.td}>#{rate.id}</td>
                      <td style={{ ...styles.td, fontWeight: 500 }}>
                        {rate.name}
                        {Boolean(rate.is_shared) && (
                          <span
                            style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 8, fontSize: '0.7rem', background: 'var(--bg-subtle)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
                            title={t('ui.taxRateList.sharedAcrossEveryOrganizationOn')}
                          >
                            {t('ui.taxRateList.shared')}
                          </span>
                        )}
                      </td>
                      <td style={styles.td}>{formatRate(rate.rate)}</td>
                      <td style={{ ...styles.td, maxWidth: 320, overflowWrap: 'anywhere' }}>{rate.description ?? '—'}</td>
                      <td style={styles.td}>{rate.is_default ? '⭐' : '—'}</td>
                      <td style={styles.td}><StatusBadge status={rate.status} colors={STATUS_COLORS} /></td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                        {Boolean(rate.is_shared) ? (
                          <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }} title={t('ui.taxRateList.sharedRatesCannotBeEdited')}>
                            {t('ui.taxRateList.readOnly')}
                          </span>
                        ) : (
                          <>
                            <button style={styles.actionBtn} onClick={() => setEditTaxRate(rate)} title={t('ui.taxRateList.editThisTaxRate')}>
                              {t('ui.taxRateList.edit')}
                            </button>
                            <button
                              style={{ ...styles.actionBtn, color: 'var(--danger)' }}
                              onClick={() => setDeleteId(rate.id)}
                              title={t('ui.taxRateList.deleteThisTaxRate')}
                            >
                              {t('ui.taxRateList.delete')}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {meta && meta.totalPages > 1 && (
              <div style={styles.pagination}>
                <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
                  {t('ui.taxRateList.prev')}
                </button>
                <span style={styles.pageInfo}>{t('ui.taxRateList.page')}{page} {t('ui.taxRateList.of')}{meta.totalPages}</span>
                <button
                  style={styles.pageBtn}
                  onClick={() => setPage(p => Math.min(meta.totalPages, p + 1))}
                  disabled={page === meta.totalPages}
                >
                  {t('ui.taxRateList.next')}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {showNew && (
        <TaxRateModal taxRate={null} onClose={() => setShowNew(false)} onSaved={invalidate} />
      )}
      {editTaxRate && (
        <TaxRateModal taxRate={editTaxRate} onClose={() => setEditTaxRate(null)} onSaved={invalidate} />
      )}

      {deleteId !== null && (
        <ConfirmDialog
          message="Delete this tax rate? It will be soft-deleted and removed from the list."
          onConfirm={() => {
            deleteMutation.mutate(deleteId);
            setDeleteId(null);
          }}
          onCancel={() => setDeleteId(null)}
        />
      )}
    </div>
  );
}
