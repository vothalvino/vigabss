// Warnings about installation speed tests typed in by hand, listed under the
// top bar's warning icon for the people who may review them:
//  - red: results waiting for a decision (one approval settles each)
//  - amber: rejected results whose measured test is not done yet
import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import type { Warning } from './warningTypes';

export interface ManualSpeedReview {
  id: number;
  client_id: number | null;
  contract_id: number | null;
  work_order_id: number | null;
  download_mbps: number | string;
  upload_mbps: number | string;
  latency_ms: number | string | null;
  tested_at: string;
  manual_reason: string | null;
  manual_attachment_id: number | null;
  review_status: 'pending' | 'rejected';
  review_work_order_id: number | null;
  client_name: string | null;
  entered_by_name: string | null;
  /** 1 when the reader typed the result in, and so may not approve it. */
  entered_by_me?: number;
}

export const MANUAL_SPEED_REVIEWS_KEY = ['manual-speed-reviews'] as const;
const REVIEW_PATH = '/speed-tests';
const FIVE_MINUTES = 5 * 60 * 1000;

/** The manual results that still need attention; not asked for people who cannot review. */
export function useManualSpeedReviews() {
  const { user } = useAuth();
  return useQuery({
    queryKey: MANUAL_SPEED_REVIEWS_KEY,
    queryFn: async () => {
      const res = await apiFetch<{ data?: ManualSpeedReview[] } | null>('/speed-tests/manual-reviews');
      return Array.isArray(res?.data) ? res.data : [];
    },
    enabled: Boolean(user) && can(user, 'speed_tests.approve'),
    refetchInterval: FIVE_MINUTES,
    staleTime: 60 * 1000,
    retry: false,
  });
}

export function useManualSpeedTestWarnings(): Warning[] {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const rows = useManualSpeedReviews().data ?? [];
  const action = pathname === REVIEW_PATH ? undefined : { to: REVIEW_PATH, label: t('manualSpeedTest.warning.review') };
  const waiting = rows.filter(r => r.review_status === 'pending').length;
  const retest = rows.length - waiting;
  const warnings: Warning[] = [];
  if (waiting > 0) warnings.push({ id: 'manual-speed-tests', level: 'urgent', text: t('manualSpeedTest.warning.waiting', { count: waiting }), action });
  if (retest > 0) warnings.push({ id: 'manual-speed-retests', level: 'warning', text: t('manualSpeedTest.warning.retest', { count: retest }), action });
  return warnings;
}
