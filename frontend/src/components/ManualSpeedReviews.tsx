// =============================================================================
// VigaBSS 5.0 — review of installation speed tests typed in by hand
// =============================================================================
// Shown on the Speed Tests page to people who may review. One approval settles
// a result for everyone. Rejecting opens a work order for a measured test; the
// result stays listed until that work order is completed, or until someone
// approves it after all. Nothing renders when there is nothing to review.
// =============================================================================

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch, apiUrl } from '@/api/apiFetch';
import { RecordLink } from '@/components/RecordLink';
import { formatDateTime } from '@/lib/dates';
import { MANUAL_SPEED_REVIEWS_KEY, useManualSpeedReviews, type ManualSpeedReview } from './manualSpeedTestWarnings';
import './ManualSpeedTest.css';

export function ManualSpeedReviews() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const rows = useManualSpeedReviews().data ?? [];
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');

  if (rows.length === 0) return null;

  async function decide(row: ManualSpeedReview, decision: 'approve' | 'reject') {
    setBusy(row.id); setError('');
    try {
      await apiFetch(`/speed-tests/${row.id}/manual-review/${decision}`, { method: 'POST' });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
      void qc.invalidateQueries({ queryKey: MANUAL_SPEED_REVIEWS_KEY });
      void qc.invalidateQueries({ queryKey: ['speed-tests'] });
    }
  }

  return (
    <section className="manual-reviews" aria-labelledby="manual-reviews-title" data-testid="manual-speed-reviews">
      <h2 id="manual-reviews-title" className="manual-reviews__title">{t('manualSpeedTest.review.title')}</h2>
      <p className="manual-speed__hint">{t('manualSpeedTest.review.hint')}</p>
      {error && <p role="alert" className="manual-speed__error">{error}</p>}
      <ul className="manual-reviews__list">
        {rows.map(row => (
          <li key={row.id} className="manual-reviews__item" data-testid={`manual-speed-review-${row.id}`}>
            <div className="manual-reviews__head">
              <strong><RecordLink kind="client" id={row.client_id} name={row.client_name} /></strong>
              <span><RecordLink kind="contract" id={row.contract_id} /></span>
              <span className="manual-speed__hint">{formatDateTime(row.tested_at)}</span>
            </div>
            <div>{t('manualSpeedTest.review.result', { down: Number(row.download_mbps), up: Number(row.upload_mbps) })}</div>
            <div>{t('manualSpeedTest.review.reason', { reason: row.manual_reason ?? '' })}</div>
            {row.entered_by_name && <div className="manual-speed__hint">{t('manualSpeedTest.review.by', { name: row.entered_by_name })}</div>}
            {row.manual_attachment_id !== null && row.work_order_id !== null && (
              <a href={apiUrl(`/work-orders/${row.work_order_id}/attachments/${row.manual_attachment_id}/download`)} target="_blank" rel="noreferrer">
                {t('manualSpeedTest.review.screenshot')}
              </a>
            )}
            {row.review_status === 'rejected' && (
              <p className="manual-speed__note manual-speed__note--rejected">
                {t('manualSpeedTest.review.rejected', { id: row.review_work_order_id ?? '' })}
              </p>
            )}
            {Boolean(row.entered_by_me) && <p className="manual-speed__hint">{t('manualSpeedTest.review.own')}</p>}
            <div className="manual-speed__actions">
              {!row.entered_by_me && (
                <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => { void decide(row, 'approve'); }}>
                  {t('manualSpeedTest.review.approve')}
                </button>
              )}
              {row.review_status === 'pending' && (
                <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => { void decide(row, 'reject'); }}>
                  {t('manualSpeedTest.review.reject')}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
