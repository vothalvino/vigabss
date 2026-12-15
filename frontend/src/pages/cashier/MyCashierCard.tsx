// "My cashier", at the top of the Cashier page: whether the signed-in
// person's cashier is open, what the drawer holds, and one large button to
// open it or close it. With it open, the card also shows the cash that left
// it and, for a person with receivers, "Hand over cash".
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { authedFetch } from '@/api/client';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/dates';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useMyCashier } from '@/components/cashierReminderData';
import { CashierOpenDialog } from './CashierOpenDialog';
import { CashierCloseDialog } from './CashierCloseDialog';
import { CashierPickupsRow } from './CashierPickups';

const DATE_TIME: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' };

async function lastClose(): Promise<number | null> {
  const res = await authedFetch('/api/v1/cash-reconciliation/opening');
  if (!res.ok) return null;
  return ((await res.json()) as { data: { expected: number | null } }).data.expected;
}

export function MyCashierCard({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const mine = useMyCashier();
  const [dialog, setDialog] = useState<'open' | 'close' | null>(null);
  // The cashier being closed, kept apart from the live query: once it is
  // closed the query answers "none open", and the result still has to show.
  const [closing, setClosing] = useState<{ id: number; expected: number } | null>(null);
  const isOpen = Boolean(mine.data);
  const left = useQuery({ queryKey: ['cashier-opening', 'card'], queryFn: lastClose, enabled: !mine.isLoading && !isOpen && !dialog, retry: false }).data;

  if (!can(user, 'cash_reconciliation.create') || mine.isLoading) return null;
  const now = mine.data;
  const waiting = (now?.pending_pickups ?? 0) + (now?.pending_handovers ?? 0);

  return (
    <section aria-label={t('myCashier.title')} style={card}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 260px' }}>
          <h2 style={{ fontSize: '1rem', margin: '0 0 4px' }}>{t('myCashier.title')}</h2>
          {now ? (
            <>
              <p style={state} data-testid="my-cashier-state">{t('myCashier.open', { since: formatDate(now.opened_at, DATE_TIME) })}</p>
              <div style={figure} data-testid="my-cashier-cash">{formatMoney(now.expected_total)}</div>
              <p style={muted}>{t('myCashier.inDrawer')}</p>
            </>
          ) : (
            <>
              <p style={state} data-testid="my-cashier-state">{t('myCashier.closed')}</p>
              <p style={muted}>
                {left !== null && left !== undefined ? t('myCashier.leftInDrawer', { amount: formatMoney(left) }) : t('myCashier.neverClosed')}
              </p>
            </>
          )}
        </div>
        {now && can(user, 'cash_reconciliation.update') && (
          <button type="button" style={{ ...big, background: 'var(--warning)' }} onClick={() => { setClosing({ id: now.id, expected: now.expected_total }); setDialog('close'); }}>{t('myCashier.closeButton')}</button>
        )}
        {!now && (
          <button type="button" style={{ ...big, background: 'var(--primary, #2563eb)' }} onClick={() => setDialog('open')}>{t('myCashier.openButton')}</button>
        )}
      </div>

      {now && (
        <>
          {now.over_threshold && (
            <p role="status" style={{ ...note, color: 'var(--warning)' }}>
              {t(now.pickup_strict ? 'myCashier.overLimitStrict' : 'myCashier.overLimit', { limit: formatMoney(now.pickup_threshold ?? 0) })}
            </p>
          )}
          {waiting > 0 && <p role="status" style={{ ...note, color: 'var(--warning)' }}>{t('myCashier.waitingBeforeClose')}</p>}
          <p style={{ ...muted, marginTop: 10 }}>
            {(now.receivers?.length ?? 0) > 0
              ? t('myCashier.receivers', { names: now.receivers?.map((r) => r.name || `#${r.user_id}`).join(', ') })
              : t('myCashier.noReceivers')}
          </p>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <tbody>
              <CashierPickupsRow
                session={{ id: now.id, agent_user_id: Number(user?.id), status: 'open', opening_total: String(now.opening_total ?? ''), opening_expected: now.opening_expected === null || now.opening_expected === undefined ? null : String(now.opening_expected) }}
                colSpan={1}
                userId={user?.id ?? null}
                canTake={user?.role === 'admin'}
                receivers={now.receivers ?? []}
              />
            </tbody>
          </table>
        </>
      )}

      {dialog === 'open' && <CashierOpenDialog onClose={() => setDialog(null)} onOpened={onChanged} />}
      {dialog === 'close' && closing && (
        <CashierCloseDialog sessionId={closing.id} expected={closing.expected} onClose={() => { setDialog(null); setClosing(null); }} onClosed={onChanged} />
      )}
    </section>
  );
}

const card: React.CSSProperties = { background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: '16px 20px', marginBottom: 16 };
const state: React.CSSProperties = { margin: 0, fontWeight: 600 };
const figure: React.CSSProperties = { fontSize: '1.8rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', marginTop: 4 };
const muted: React.CSSProperties = { margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' };
const note: React.CSSProperties = { margin: '10px 0 0', fontSize: '0.875rem', fontWeight: 600 };
const big: React.CSSProperties = { padding: '14px 28px', fontSize: '1.05rem', fontWeight: 700, color: '#fff', border: 'none', borderRadius: 8, cursor: 'pointer' };
