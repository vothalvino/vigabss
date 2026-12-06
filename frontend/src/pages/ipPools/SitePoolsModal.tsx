// =============================================================================
// VigaBSS 5.0 — create the three IPv6 pools of a site from its /44
// =============================================================================
// docs/ipv6-addressing-plan.md gives every site one /44, cut the same way:
// businesses, homes on wireless, homes on fibre. The server works the three
// blocks out and creates the pools; this form only asks for the site and its
// block, then shows what was made.
// =============================================================================
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { useMutation } from '@/api/useMutation';
import { styles, modalStyles, RequiredMark } from '../crudStyles';

// The documentation prefix, as an example of a site block.
const EXAMPLE_BLOCK = '2001:db8:1000::/44';

interface SiteOption { id: number; name: string }
interface CreatedPool { id?: number; name?: string; network?: string }

interface Props {
  sites: SiteOption[];
  onClose: () => void;
  onCreated: () => void;
}

export function SitePoolsModal({ sites, onClose, onCreated }: Props) {
  const { t } = useTranslation();
  const [siteId, setSiteId] = useState('');
  const [network, setNetwork] = useState('');
  const [created, setCreated] = useState<CreatedPool[] | null>(null);
  const [error, setError] = useState('');

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await api.POST('/ip-pools/site-plan', { body: { site_id: Number(siteId), network: network.trim() } });
      if (res.error) {
        const message = (res.error as { error?: unknown }).error;
        throw new Error(typeof message === 'string' ? message : t('sitePools.failed'));
      }
      return res.data?.data ?? [];
    },
    onSuccess: (pools) => { setCreated(pools); onCreated(); },
    onError: (err: Error) => setError(err.message),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!siteId || !network.trim()) { setError(t('sitePools.required')); return; }
    mutation.mutate();
  }

  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div style={modalStyles.panel} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('sitePools.title')}>
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{t('sitePools.title')}</h2>
          <button style={modalStyles.closeBtn} onClick={onClose} aria-label={t('sitePools.close')}>✕</button>
        </div>

        {created ? (
          <div style={modalStyles.form}>
            <p style={{ margin: 0 }}>{t('sitePools.done')}</p>
            <ul style={{ margin: 0, paddingLeft: '1.2rem' }}>
              {created.map(pool => (
                <li key={pool.id ?? pool.network}>
                  {pool.name} — <span style={{ fontFamily: 'monospace' }}>{pool.network}</span>
                </li>
              ))}
            </ul>
            <div style={modalStyles.actions}>
              <button type="button" style={styles.btnPrimary} onClick={onClose}>{t('sitePools.close')}</button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={modalStyles.form}>
            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('sitePools.intro')}</p>

            <label style={modalStyles.label}>
              {t('sitePools.site')}<RequiredMark />
              <select style={modalStyles.select} value={siteId} onChange={e => setSiteId(e.target.value)} required>
                <option value="">{t('sitePools.chooseSite')}</option>
                {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
              </select>
            </label>

            <label style={modalStyles.label}>
              {t('sitePools.block')}<RequiredMark />
              <input
                style={{ ...modalStyles.input, fontFamily: 'monospace' }}
                type="text"
                maxLength={49}
                value={network}
                onChange={e => setNetwork(e.target.value)}
                placeholder={EXAMPLE_BLOCK}
                required
              />
            </label>

            <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.85rem' }}>
              <li>{t('sitePools.business')}</li>
              <li>{t('sitePools.homeWisp')}</li>
              <li>{t('sitePools.homeFtth')}</li>
            </ul>

            {error && <p style={modalStyles.error} role="alert">{error}</p>}

            <div style={modalStyles.actions}>
              <button type="button" onClick={onClose} style={styles.btnSecondary} disabled={mutation.isPending}>
                {t('sitePools.cancel')}
              </button>
              <button type="submit" style={styles.btnPrimary} disabled={mutation.isPending}>
                {mutation.isPending ? t('sitePools.creating') : t('sitePools.create')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
