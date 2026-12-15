// What ties the billing-case pages together: Billing Disputes, Refund
// Requests, Chargebacks and Billing Adjustments stay four pages, and these
// helpers carry a person from one to the next without choosing the client
// again.

import { useLocation, useNavigate, useSearchParams, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';

/** What a "Create …" button on another page hands to this page's form. */
export interface CasePrefill {
  clientId: number;
  clientName?: string;
  invoiceId?: number | null;
  paymentId?: number | null;
}

/**
 * The prefill another page sent, once: it travels in the navigation state, so
 * it is not in the address and is gone after a reload.
 */
export function useCasePrefill(): CasePrefill | null {
  const state = useLocation().state as { prefill?: CasePrefill } | null;
  const prefill = state?.prefill;
  return prefill && Number.isInteger(prefill.clientId) && prefill.clientId > 0 ? prefill : null;
}

/** Open another page's form with the client, invoice and payment filled in. */
export function useOpenWithPrefill(): (path: string, prefill: CasePrefill) => void {
  const navigate = useNavigate();
  return (path, prefill) => navigate(path, { state: { prefill } });
}

/** ?show=<id>: the one record a link from another page asked for. */
export function useShownId(): [number | null, () => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('show') ?? '';
  return [/^[1-9]\d*$/.test(raw) ? Number(raw) : null, () => setParams({}, { replace: true })];
}

/** "Showing one …" with a button back to the whole list. */
export function ShownNotice({ onClear }: { onClear: () => void }) {
  const { t } = useTranslation();
  return (
    <p style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 0.75rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
      {t('billingCase.showingOne')}
      <button type="button" onClick={onClear} style={{ padding: '3px 10px', border: '1px solid var(--border)', borderRadius: 5, background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.8rem' }}>
        {t('billingCase.showAll')}
      </button>
    </p>
  );
}

const PAGES = {
  dispute: { path: '/billing-disputes', permission: 'billing_disputes.view' },
  refund: { path: '/refund-requests', permission: 'refund_requests.view' },
  chargeback: { path: '/chargebacks', permission: 'chargebacks.view' },
} as const;

/** "Dispute #12": a link for someone who may open that page, else plain text. */
export function CaseLink({ kind, id }: { kind: keyof typeof PAGES; id: number | null | undefined }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  if (!id) return null;
  const text = t(`billingCase.${kind}`, { id });
  return (
    <div style={{ fontSize: '0.78rem' }}>
      {can(user, PAGES[kind].permission)
        ? <Link to={`${PAGES[kind].path}?show=${id}`} style={{ color: 'var(--accent)', textDecoration: 'none' }}>{text}</Link>
        : <span style={{ color: 'var(--text-muted)' }}>{text}</span>}
    </div>
  );
}
