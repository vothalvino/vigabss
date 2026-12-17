// Warnings about the cashier, listed under the top bar's warning icon:
//  - to the person with an open cashier: that it is open, since when and how
//    much cash it expects; more firmly once it is past the allowed hours
//  - to supervisors: cashiers left open too long, and counts waiting for a
//    review
//  - to a receiver: cash handed to them that waits for them to confirm
// People these do not concern get none.
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCashierAttention, useMyCashier, useReceivedCash, type CashierAttentionRow } from './cashierReminderData';
import type { Warning } from './warningTypes';

const CASHIER_PATH = '/cash-reconciliation';

function time(value: string, locale: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
}

function money(value: number, locale: string): string {
  return value.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function useCashierWarnings(): Warning[] {
  const { t, i18n } = useTranslation();
  const { pathname } = useLocation();
  const mine = useMyCashier().data;
  const attention = useCashierAttention().data;
  const received = useReceivedCash().data;
  const action = (label: string) => (pathname === CASHIER_PATH ? undefined : { to: CASHIER_PATH, label });
  const warnings: Warning[] = [];

  if (mine) {
    const pendingPickups = mine.pending_pickups ?? 0;
    warnings.push({
      id: 'my-cashier',
      level: mine.overdue ? 'urgent' : mine.over_threshold || pendingPickups > 0 ? 'warning' : 'info',
      text: [
        mine.overdue
          ? t('cashierReminder.mineOverdue', { hours: mine.max_open_hours })
          : t('cashierReminder.mineOpen', { since: time(mine.opened_at, i18n.language) }),
        t('cashierReminder.expected', { amount: money(mine.expected_total, i18n.language) }),
        mine.over_threshold && t(mine.pickup_strict ? 'cashierReminder.overLimitStrict' : 'cashierReminder.overLimit', { limit: money(mine.pickup_threshold ?? 0, i18n.language) }),
        pendingPickups > 0 && t('cashierReminder.pendingPickup', { count: pendingPickups, amount: money(mine.pending_pickups_total ?? 0, i18n.language) }),
      ].filter(Boolean).join(' '),
      action: action(t(pendingPickups > 0 ? 'cashierReminder.confirmIt' : 'cashierReminder.closeIt')),
    });
  }

  const waitingForMe = received?.pending.length ?? 0;
  if (waitingForMe > 0) {
    warnings.push({
      id: 'cashier-received',
      level: 'warning',
      text: t('cashierReminder.handOverWaiting', { count: waitingForMe, amount: money(received?.waiting_total ?? 0, i18n.language) }),
      action: action(t('cashierReminder.confirmIt')),
    });
  }

  // The supervisor's warnings leave out their own cashier: the first one covers it.
  const others = (rows: CashierAttentionRow[] | undefined) => (rows ?? []).filter((s) => s.id !== mine?.id);
  const who = (rows: CashierAttentionRow[]) =>
    rows.slice(0, 3).map((s) => s.agent_name || `#${s.agent_user_id}`).join(', ');
  const review = (id: string, level: Warning['level'], count: number, text: string) => {
    if (count > 0) warnings.push({ id, level, text, action: action(t('cashierReminder.review')) });
  };
  const overdue = others(attention?.overdue_open);
  const overLimit = others(attention?.over_threshold);
  const openedDifferent = attention?.opening_differences ?? [];
  const awaiting = attention?.awaiting_review ?? 0;
  review('cashiers-overdue', 'urgent', overdue.length, t('cashierReminder.othersOverdue', { count: overdue.length, hours: attention?.max_open_hours, names: who(overdue) }));
  review('cashiers-over-limit', 'warning', overLimit.length, t('cashierReminder.othersOverLimit', { count: overLimit.length, names: who(overLimit) }));
  review('cashiers-opened-different', 'warning', openedDifferent.length, t('cashierReminder.openedDifferent', { count: openedDifferent.length, names: who(openedDifferent) }));
  review('cashier-counts', 'warning', awaiting, t('cashierReminder.awaitingReview', { count: awaiting }));

  return warnings;
}
