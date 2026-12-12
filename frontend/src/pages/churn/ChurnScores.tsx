// =============================================================================
// Churn risk by client: the stored churn score
// =============================================================================
// One score per active client, from overdue invoices, recent suspensions, open
// tickets, short tenure and late payments. It is computed on a schedule and
// saved with a risk band. This is the one ranking of clients by churn risk;
// it was a table on the Analytics tab of Automation & Scripting.
// =============================================================================
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { styles } from '../crudStyles';

interface ChurnScore {
  id: number;
  client_id: number;
  client_name: string | null;
  score: number | string;
  risk_band: 'low' | 'medium' | 'high' | 'critical';
  tenure_months: number;
  overdue_invoices: number;
  open_tickets: number;
  suspensions_30d: number;
  payments_late_90d: number;
  scored_at: string;
}
interface ScoreList { data: ChurnScore[]; meta: { total: number; page: number; limit: number } }

const BANDS = ['critical', 'high', 'medium', 'low'] as const;
const PAGE_SIZE = 50;
const BAND_COLOR: Record<string, { bg: string; color: string }> = {
  critical: { bg: '#fee2e2', color: '#991b1b' },
  high: { bg: '#ffedd5', color: '#9a3412' },
  medium: { bg: '#fef3c7', color: '#92400e' },
  low: { bg: '#dbeafe', color: '#1e40af' },
};

function listScores(page: number, band: string): Promise<ScoreList> {
  const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
  if (band) query.set('risk_band', band);
  return apiFetch<ScoreList>(`/analytics/churn-scores?${query.toString()}`);
}

export function ChurnScores() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [band, setBand] = useState('');
  const scoresQ = useQuery({ queryKey: ['churn-scores', page, band], queryFn: () => listScores(page, band) });
  const compute = useMutation({
    mutationFn: () => apiFetch<{ data: { clients_scored: number } }>('/analytics/churn-scores/compute', { method: 'POST' }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['churn-scores'] }); },
  });

  const rows = scoresQ.data?.data ?? [];
  const total = scoresQ.data?.meta?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <section aria-label={t('churnScores.title')}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', margin: '1.75rem 0 0.5rem' }}>
        <h2 style={{ fontSize: '1.05rem', margin: 0 }}>{t('churnScores.title')} ({total})</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <label style={{ fontSize: '0.85rem' }}>
            {t('churnScores.band')}{' '}
            <select value={band} onChange={e => { setBand(e.target.value); setPage(1); }} style={styles.input}>
              <option value="">{t('churnScores.allBands')}</option>
              {BANDS.map(b => <option key={b} value={b}>{t(`churnScores.bands.${b}`)}</option>)}
            </select>
          </label>
          {can(user, 'churn_scores.compute') && (
            <button type="button" style={styles.btnPrimary} onClick={() => compute.mutate()} disabled={compute.isPending}>
              {compute.isPending ? t('churnScores.computing') : t('churnScores.compute')}
            </button>
          )}
        </div>
      </div>
      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0 0 0.75rem' }}>{t('churnScores.intro')}</p>
      {compute.isSuccess && <p role="status" style={styles.msg}>{t('churnScores.computed', { count: compute.data?.data.clients_scored ?? 0 })}</p>}
      {compute.isError && <p role="alert" style={styles.msgError}>{(compute.error as Error).message}</p>}

      <div style={styles.tableCard}>
        {scoresQ.isLoading ? (
          <p style={styles.msg}>{t('churnScores.loading')}</p>
        ) : scoresQ.isError ? (
          <p role="alert" style={styles.msgError}>{t('churnScores.loadFailed')}</p>
        ) : rows.length === 0 ? (
          <p style={styles.msg}>{band ? t('churnScores.noneInBand') : t('churnScores.none')}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>{t('churnScores.client')}</th>
                  <th style={styles.th}>{t('churnScores.risk')}</th>
                  <th style={styles.thNum}>{t('churnScores.overdueInvoices')}</th>
                  <th style={styles.thNum}>{t('churnScores.suspensions')}</th>
                  <th style={styles.thNum}>{t('churnScores.openTickets')}</th>
                  <th style={styles.thNum}>{t('churnScores.latePayments')}</th>
                  <th style={styles.thNum}>{t('churnScores.tenure')}</th>
                  <th style={styles.th}>{t('churnScores.scoredAt')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => {
                  const tone = BAND_COLOR[row.risk_band] ?? BAND_COLOR.low;
                  return (
                    <tr key={row.id} style={styles.tr}>
                      <td style={styles.td}>
                        <Link to={`/clients/${row.client_id}`} style={{ color: 'var(--accent)', fontWeight: 500 }}>{row.client_name ?? `#${row.client_id}`}</Link>
                      </td>
                      <td style={styles.td}>
                        <span style={{ background: tone.bg, color: tone.color, padding: '2px 8px', borderRadius: 12, fontSize: '0.72rem', fontWeight: 600 }}>
                          {Math.round(Number(row.score))} · {t(`churnScores.bands.${row.risk_band}`)}
                        </span>
                      </td>
                      <td style={styles.tdNum}>{row.overdue_invoices}</td>
                      <td style={styles.tdNum}>{row.suspensions_30d}</td>
                      <td style={styles.tdNum}>{row.open_tickets}</td>
                      <td style={styles.tdNum}>{row.payments_late_90d}</td>
                      <td style={styles.tdNum}>{row.tenure_months}</td>
                      <td style={styles.td}>{new Date(row.scored_at).toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {pages > 1 && (
        <div style={styles.pagination}>
          <button type="button" style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}>{t('churnScores.prev')}</button>
          <span style={styles.pageInfo}>{page} / {pages}</span>
          <button type="button" style={styles.pageBtn} onClick={() => setPage(p => p + 1)} disabled={page >= pages}>{t('churnScores.next')}</button>
        </div>
      )}
    </section>
  );
}
