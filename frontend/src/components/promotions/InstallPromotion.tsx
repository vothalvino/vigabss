// The install promotion of a contract: the picker shown on a new contract, and
// the card on a contract that was given one.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { describePromotion, type Promotion } from '@/pages/PromotionList';

type Option = Pick<Promotion, 'id' | 'name' | 'install_discount_type' | 'install_discount_value' | 'monthly_discount_type' | 'monthly_discount_value' | 'monthly_discount_months'>;

/** A select of the install promotions in force. Renders nothing when there are none. */
export function InstallPromotionSelect({ value, onChange, labelStyle, inputStyle }: {
  value: string; onChange: (value: string) => void; labelStyle?: React.CSSProperties; inputStyle?: React.CSSProperties;
}) {
  const { t } = useTranslation();
  const { data = [] } = useQuery({
    queryKey: ['promotions', 'install-options'],
    queryFn: () => apiFetch<{ data: Option[] }>('/promotions/install-options').then(r => (Array.isArray(r?.data) ? r.data : [])).catch(() => []),
  });
  if (data.length === 0) return null;
  return (
    <label style={labelStyle}>
      {t('promotions.onContract.label')}
      <select style={inputStyle} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{t('promotions.onContract.none')}</option>
        {data.map(p => <option key={p.id} value={p.id}>{p.name} — {describePromotion({ ...p, kind: 'install', discount_type: null, discount_value: null }, t)}</option>)}
      </select>
    </label>
  );
}

interface Terms {
  name: string;
  install_discount_type: Promotion['install_discount_type'];
  install_discount_value: number | string | null;
  install_discount_amount: number | string | null;
  monthly_discount_type: Promotion['monthly_discount_type'];
  monthly_discount_value: number | string | null;
  monthly_discount_months: number;
  months_applied: number;
}

/** What a contract was given and how much of it is used. Renders nothing without a promotion. */
export function ContractPromotionCard({ contractId }: { contractId: string | number }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: ['contract-promotion', String(contractId)],
    queryFn: () => apiFetch<{ data: Terms | null }>(`/contracts/${contractId}/promotion`).then(r => r.data).catch(() => null),
  });
  if (!data) return null;
  const used: string[] = [];
  if (data.install_discount_type) {
    used.push(data.install_discount_amount === null
      ? t('promotions.onContract.installPending')
      : t('promotions.onContract.installUsed', { amount: Number(data.install_discount_amount).toFixed(2) }));
  }
  if (data.monthly_discount_type) used.push(t('promotions.onContract.monthsUsed', { used: data.months_applied, total: data.monthly_discount_months }));
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '0.6rem 0.9rem', margin: '0.75rem 0', background: 'var(--bg-secondary, transparent)' }}>
      <strong>{t('promotions.onContract.title')}: {data.name}</strong>
      <div style={{ fontSize: '0.85rem' }}>{describePromotion({ ...data, kind: 'install', discount_type: null, discount_value: null }, t)}</div>
      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{used.join(' · ')}</div>
    </div>
  );
}
