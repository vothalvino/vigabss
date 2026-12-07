// The website feed: an address the company's own website loads its plans,
// contact details and legal links from, so they are not typed twice. VigaBSS
// publishes no website of its own.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { useMutation } from '@/api/useMutation';

interface FeedState { enabled: boolean; path: string | null }

export function WebsiteFeedCard({ orgId }: { orgId: number }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const key = ['organization-website-feed', orgId];
  // Replacing the address breaks the website until it is given the new one,
  // so it is asked for twice.
  const [confirming, setConfirming] = useState<'replace' | 'off' | null>(null);
  const [failed, setFailed] = useState(false);

  const feed = useQuery({
    queryKey: key,
    queryFn: () => apiFetch<{ data: FeedState }>(`/api/v1/organizations/${orgId}/website-feed`).then(r => r.data),
    retry: false,
  });

  const change = useMutation({
    mutationFn: (method: 'POST' | 'DELETE') =>
      apiFetch<{ data: FeedState }>(`/api/v1/organizations/${orgId}/website-feed`, { method }).then(r => r.data),
    onSuccess: (data) => { setFailed(false); setConfirming(null); qc.setQueryData(key, data); },
    onError: () => setFailed(true),
  });

  const state = feed.data;
  const address = state?.path ? `${window.location.origin}${state.path}` : '';

  return (
    <section style={box} aria-labelledby="website-feed-title">
      <h3 id="website-feed-title" style={{ margin: '0 0 4px', fontSize: '1rem' }}>{t('websiteFeed.title')}</h3>
      <p style={hint}>{t('websiteFeed.hint')}</p>
      {feed.isError && <p role="alert" style={{ ...hint, color: 'var(--danger)' }}>{t('websiteFeed.loadError')}</p>}
      {state && !state.enabled && (
        <button type="button" className="btn btn-primary" disabled={change.isPending} onClick={() => change.mutate('POST')}>
          {t('websiteFeed.turnOn')}
        </button>
      )}
      {state?.enabled && (
        <>
          <label style={{ display: 'block', fontSize: '0.85rem', marginBottom: 10 }}>
            {t('websiteFeed.address')}
            <input readOnly value={address} onFocus={e => e.target.select()}
              style={{ display: 'block', width: '100%', marginTop: 4, padding: '6px 8px', fontFamily: 'monospace', fontSize: '0.8rem' }} />
          </label>
          <p style={hint}>{t('websiteFeed.plansHint')}</p>
          {confirming ? (
            <div role="group" aria-label={t(`websiteFeed.${confirming}Confirm`)}>
              <p style={{ ...hint, color: 'var(--text-primary)' }}>{t(`websiteFeed.${confirming}Warning`)}</p>
              <div style={row}>
                <button type="button" className="btn btn-primary" disabled={change.isPending}
                  onClick={() => change.mutate(confirming === 'replace' ? 'POST' : 'DELETE')}>
                  {t(`websiteFeed.${confirming}Confirm`)}
                </button>
                <button type="button" className="btn" disabled={change.isPending} onClick={() => setConfirming(null)}>{t('websiteFeed.cancel')}</button>
              </div>
            </div>
          ) : (
            <div style={row}>
              <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(address); }}>{t('websiteFeed.copy')}</button>
              <button type="button" className="btn" onClick={() => setConfirming('replace')}>{t('websiteFeed.replace')}</button>
              <button type="button" className="btn" onClick={() => setConfirming('off')}>{t('websiteFeed.turnOff')}</button>
            </div>
          )}
        </>
      )}
      {failed && <p role="alert" style={{ ...hint, color: 'var(--danger)', marginTop: 10 }}>{t('websiteFeed.changeError')}</p>}
    </section>
  );
}

const box: React.CSSProperties = {
  border: '1px solid var(--border)', borderRadius: 8, padding: 16, margin: '20px 0', background: 'var(--bg-card)',
};
const hint: React.CSSProperties = { margin: '0 0 12px', color: 'var(--text-secondary)', fontSize: '0.85rem' };
const row: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap' };
