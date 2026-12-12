// =============================================================================
// VigaBSS 5.0 — Churn Analytics & Predictive At-Risk Alerts — §1.2
// =============================================================================
// Read-only analytics dashboard backed by:
//   • GET /lifecycle/churn    — monthly churn rate from contract status changes
//   • GET /analytics/churn-scores — the stored churn score per client
// =============================================================================

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { ChurnScores } from './churn/ChurnScores';
import { api } from '@/api/client';
import { styles } from './crudStyles';
import { useTranslation } from 'react-i18next';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ChurnMonth {
  month: string;
  new_contracts: number;
  churned: number;
  churn_rate_pct: number;
}

interface ChurnReport {
  generated_at: string;
  organization_id: number | null;
  months: ChurnMonth[];
}

// ---------------------------------------------------------------------------
// Fetch helpers
// ---------------------------------------------------------------------------

async function fetchChurn(): Promise<ChurnReport> {
  const res = await api.GET('/lifecycle/churn', { params: { query: { months: 12 } } });
  if (res.error) throw new Error('Failed to load churn report');
  return (res.data as unknown as { data: ChurnReport }).data;
}

// ---------------------------------------------------------------------------
// ChurnAnalytics component
// ---------------------------------------------------------------------------

export function ChurnAnalytics() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const churnQ = useQuery({ queryKey: ['lifecycle-churn'], queryFn: fetchChurn });

  const months = churnQ.data?.months ?? [];
  const maxRate = months.reduce((m, r) => Math.max(m, r.churn_rate_pct), 0) || 1;

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.churnAnalytics.churnAnalytics')}</h1>
      </div>

      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0 0 1.5rem' }}>
        {t('ui.churnAnalytics.monthlyChurnTrendFromContract')}
      </p>

      {/* ---- Monthly churn trend ---- */}
      <h2 style={{ fontSize: '1.05rem', margin: '0 0 0.75rem' }}>{t('ui.churnAnalytics.monthlyChurnRateLast12')}</h2>
      <div style={styles.tableCard}>
        {churnQ.isLoading ? (
          <p style={styles.msg}>{t('ui.churnAnalytics.loading')}</p>
        ) : churnQ.error ? (
          <p style={styles.msgError}>{t('ui.churnAnalytics.failedToLoadChurnReport')}</p>
        ) : months.length === 0 ? (
          <p style={styles.msg}>{t('ui.churnAnalytics.noChurnDataAvailableYet')}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>{t('ui.churnAnalytics.month')}</th>
                  <th style={styles.thNum}>{t('ui.churnAnalytics.newContracts')}</th>
                  <th style={styles.thNum}>{t('ui.churnAnalytics.churned')}</th>
                  <th style={styles.thNum}>{t('ui.churnAnalytics.churnRate')}</th>
                  <th style={styles.th}>{t('ui.churnAnalytics.trend')}</th>
                </tr>
              </thead>
              <tbody>
                {months.map(m => (
                  <tr key={m.month} style={styles.tr}>
                    <td style={{ ...styles.td, fontWeight: 500 }}>{m.month}</td>
                    <td style={styles.tdNum}>{m.new_contracts}</td>
                    <td style={styles.tdNum}>{m.churned}</td>
                    <td style={{ ...styles.tdNum, fontWeight: 600 }}>{m.churn_rate_pct}%</td>
                    <td style={styles.td}>
                      <div style={{ background: 'var(--border-subtle)', borderRadius: 4, height: 8, width: 160, overflow: 'hidden' }}>
                        <div style={{
                          width: `${Math.round((m.churn_rate_pct / maxRate) * 100)}%`,
                          height: '100%',
                          background: m.churn_rate_pct >= 10 ? 'var(--danger)' : 'var(--accent)',
                        }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ---- Churn risk by client: shown to whoever may read the scores ---- */}
      {can(user, 'churn_scores.view') && <ChurnScores />}
    </div>
  );
}
