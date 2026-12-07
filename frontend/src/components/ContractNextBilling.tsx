// What a contract will be billed next: the day, the period it covers, and the
// amount, line by line. Read from GET /contracts/{id}/next-billing, which
// writes nothing. Shown on the contract page.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { formatMoney } from '@/lib/money';
import { formatDate } from '@/lib/dates';

interface Line { description: string; amount: number; trial?: boolean; promotion?: { name: string; discount: number; month: number; months: number } }
interface NextBilling {
  billed: boolean; reason?: string;
  period_start: string; period_end: string; bill_on: string; invoiced_through: string | null;
  lines: Line[]; subtotal: number; tax_amount: number; total: number; currency: string | null; includes_overage: boolean;
}

const small: React.CSSProperties = { fontSize: '0.8rem', color: 'var(--text-secondary)' };

export function ContractNextBilling({ contractId }: { contractId: string | number }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['contract-next-billing', String(contractId)],
    queryFn: () => apiFetch<{ data: NextBilling }>(`/contracts/${contractId}/next-billing`).then(r => r.data).catch(() => null),
  });
  if (!data) return null;
  const box: React.CSSProperties = { border: '1px solid var(--border)', borderRadius: 8, padding: '0.6rem 0.9rem', margin: '0.75rem 0' };
  if (!data.billed) {
    return <div style={box}><strong>{t('nextBilling.title')}</strong><div style={small}>{t('nextBilling.notBilled')}</div></div>;
  }
  const money = (n: number) => formatMoney(n, data.currency ?? undefined);
  return (
    <div style={box}>
      <strong>{t('nextBilling.title')}</strong>
      <div style={{ display: 'flex', gap: '0.25rem 1.5rem', flexWrap: 'wrap', margin: '0.25rem 0' }}>
        <span>{t('nextBilling.billOn')}: <strong>{formatDate(data.bill_on)}</strong></span>
        <span>{t('nextBilling.period')}: <strong>{formatDate(data.period_start)} – {formatDate(data.period_end)}</strong></span>
        <span>{t('nextBilling.total')}: <strong>{money(data.total)}</strong></span>
      </div>
      <ul style={{ margin: '0.25rem 0', paddingLeft: '1.1rem', fontSize: '0.85rem' }}>
        {data.lines.map((line, i) => (
          <li key={i}>
            {line.description}: {money(line.amount)}
            {line.trial && <span style={small}> · {t('nextBilling.trial')}</span>}
            {line.promotion && <span style={small}> · {t('nextBilling.promotion', { name: line.promotion.name, month: line.promotion.month, months: line.promotion.months, discount: money(line.promotion.discount) })}</span>}
          </li>
        ))}
      </ul>
      <div style={small}>
        {t('nextBilling.sum', { subtotal: money(data.subtotal), tax: money(data.tax_amount) })}
        {data.invoiced_through && <> · {t('nextBilling.invoicedThrough', { date: formatDate(data.invoiced_through) })}</>}
        {!data.includes_overage && <> · {t('nextBilling.overage')}</>}
      </div>
    </div>
  );
}
