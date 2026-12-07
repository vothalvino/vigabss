// The client's personal referral link. Rendered only when the organization
// has referrals turned on (GET /portal/referral answers { enabled: false }
// otherwise, and this shows nothing).
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { portalAuthedFetch } from '@/auth/PortalAuthContext';
import { formatMoney } from '@/lib/money';

interface ReferralInfo { enabled: boolean; code?: string; reward_amount?: number; referred?: number; rewarded?: number; earned?: number }

export function PortalReferralCard({ cardStyle, titleStyle }: { cardStyle: React.CSSProperties; titleStyle: React.CSSProperties }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const { data } = useQuery({
    queryKey: ['portal-referral'],
    queryFn: async (): Promise<ReferralInfo> => {
      const res = await portalAuthedFetch('/api/v1/portal/referral');
      if (!res.ok) return { enabled: false };
      return ((await res.json()) as { data: ReferralInfo }).data;
    },
  });
  if (!data?.enabled || !data.code) return null;
  const link = `${window.location.origin}/referido/${data.code}`;
  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); }
  }
  return (
    <section style={cardStyle}>
      <h2 style={titleStyle}>{t('portalReferral.title')}</h2>
      <p style={{ margin: '0 0 0.5rem', fontSize: '0.9rem' }}>
        {(data.reward_amount ?? 0) > 0
          ? t('portalReferral.pitchReward', { amount: formatMoney(data.reward_amount ?? 0) })
          : t('portalReferral.pitch')}
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input readOnly value={link} aria-label={t('portalReferral.link')} onFocus={e => e.currentTarget.select()}
          style={{ flex: 1, minWidth: 180, padding: '0.45rem 0.6rem', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg-elevated)', color: 'var(--text)', fontSize: '0.85rem' }} />
        <button type="button" onClick={copy}
          style={{ padding: '0.45rem 0.9rem', borderRadius: 6, border: 'none', background: 'var(--accent)', color: 'var(--accent-fg)', fontWeight: 600, cursor: 'pointer' }}>
          {copied ? t('portalReferral.copied') : t('portalReferral.copy')}
        </button>
      </div>
      <p style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
        {t('portalReferral.tally', { referred: data.referred ?? 0, rewarded: data.rewarded ?? 0, earned: formatMoney(data.earned ?? 0) })}
      </p>
    </section>
  );
}
