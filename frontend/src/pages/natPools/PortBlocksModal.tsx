// =============================================================================
// VigaBSS 5.0 — fixed port blocks of a NAT pool
// =============================================================================
// Each private address of the pool has one public address and one fixed port
// range, worked out from the pool's settings. This window shows the sizes,
// finds a block either way round, and downloads the MikroTik (RouterOS 7)
// commands that put the plan on the router. It shows addresses only; who held
// a private address at a given time is the IP attribution lookup's question.
// =============================================================================
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, authedFetch } from '@/api/client';
import { styles, modalStyles } from '../crudStyles';

interface Props { poolId: number; poolName: string; onClose: () => void }
interface Block { private_ip?: string; public_ip?: string; port_start?: number; port_end?: number }

const WAN_DEFAULT = 'WAN';
const mono: React.CSSProperties = { fontFamily: 'monospace' };
const messageOf = (error: unknown, fallback: string) => {
  const text = (error as { error?: unknown } | undefined)?.error;
  return typeof text === 'string' ? text : fallback;
};

export function PortBlocksModal({ poolId, poolName, onClose }: Props) {
  const { t } = useTranslation();
  const [address, setAddress] = useState('');
  const [port, setPort] = useState('');
  const [found, setFound] = useState<Block | null | undefined>(undefined);
  const [lookupError, setLookupError] = useState('');
  const [wan, setWan] = useState(WAN_DEFAULT);
  const [downloadError, setDownloadError] = useState('');

  const planQ = useQuery({
    queryKey: ['nat-pool-port-blocks', poolId],
    queryFn: async () => {
      const res = await api.GET('/nat-pools/{id}/port-blocks', { params: { path: { id: poolId } } });
      if (res.error) throw new Error(messageOf(res.error, t('portBlocks.error')));
      return res.data?.data;
    },
    retry: false,
  });
  const plan = planQ.data;

  async function lookup(e: React.FormEvent) {
    e.preventDefault();
    setLookupError('');
    setFound(undefined);
    const query = port.trim()
      ? { public_ip: address.trim(), port: Number(port) }
      : { private_ip: address.trim() };
    const res = await api.GET('/nat-pools/{id}/port-blocks/lookup', { params: { path: { id: poolId }, query } });
    if (res.error) { setLookupError(messageOf(res.error, t('portBlocks.error'))); return; }
    setFound(res.data?.data ?? null);
  }

  async function download() {
    setDownloadError('');
    const response = await authedFetch(`/api/v1/nat-pools/${poolId}/port-blocks/routeros?wan=${encodeURIComponent(wan.trim() || WAN_DEFAULT)}`);
    if (!response.ok) {
      setDownloadError(messageOf(await response.json().catch(() => undefined), t('portBlocks.error')));
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = `cgnat-pool-${poolId}.rsc`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div style={modalStyles.panel} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('portBlocks.title', { name: poolName })}>
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{t('portBlocks.title', { name: poolName })}</h2>
          <button style={modalStyles.closeBtn} onClick={onClose} aria-label={t('portBlocks.close')}>✕</button>
        </div>

        <div style={modalStyles.form}>
          <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{t('portBlocks.intro')}</p>

          {planQ.isLoading && <p style={styles.msg}>{t('portBlocks.loading')}</p>}
          {planQ.isError && <p style={modalStyles.error} role="alert">{(planQ.error as Error).message}</p>}

          {plan && (
            <>
              <ul style={{ margin: 0, paddingLeft: '1.2rem', fontSize: '0.9rem' }}>
                <li>{t('portBlocks.private', { subnet: plan.internal_subnet, count: plan.private_addresses })}</li>
                <li>{t('portBlocks.each', { ports: plan.ports_per_subscriber, perPublic: plan.subscribers_per_public_address })}</li>
                <li>{t('portBlocks.capacity', { capacity: plan.capacity, publics: plan.public_addresses })}</li>
              </ul>
              {!plan.fits && (
                <p style={modalStyles.error} role="alert">
                  {t('portBlocks.tooSmall', { needed: plan.public_addresses_needed, have: plan.public_addresses })}
                </p>
              )}

              <form onSubmit={lookup} style={{ display: 'grid', gap: 8 }}>
                <strong>{t('portBlocks.findTitle')}</strong>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label style={{ ...modalStyles.label, flex: '2 1 180px' }}>
                    {t('portBlocks.address')}
                    <input style={{ ...modalStyles.input, ...mono }} value={address} onChange={e => setAddress(e.target.value)} required />
                  </label>
                  <label style={{ ...modalStyles.label, flex: '1 1 100px' }}>
                    {t('portBlocks.port')}
                    <input style={{ ...modalStyles.input, ...mono }} type="number" min={1} max={65535} value={port} onChange={e => setPort(e.target.value)} />
                  </label>
                  <button type="submit" style={styles.btnSecondary}>{t('portBlocks.find')}</button>
                </div>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('portBlocks.findHint')}</span>
                {lookupError && <p style={modalStyles.error} role="alert">{lookupError}</p>}
                {found === null && <p style={styles.msg}>{t('portBlocks.nobody')}</p>}
                {found && (
                  <p style={{ margin: 0 }} role="status">
                    <span style={mono}>{found.private_ip}</span> ↔ <span style={mono}>{found.public_ip}:{found.port_start}-{found.port_end}</span>
                  </p>
                )}
              </form>

              <div style={{ display: 'grid', gap: 8 }}>
                <strong>{t('portBlocks.routerTitle')}</strong>
                <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('portBlocks.routerHint')}</span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label style={{ ...modalStyles.label, flex: '1 1 160px' }}>
                    {t('portBlocks.wan')}
                    <input style={{ ...modalStyles.input, ...mono }} value={wan} onChange={e => setWan(e.target.value)} maxLength={40} />
                  </label>
                  <button type="button" style={styles.btnPrimary} onClick={download} disabled={!plan.fits}>{t('portBlocks.download')}</button>
                </div>
                {downloadError && <p style={modalStyles.error} role="alert">{downloadError}</p>}
              </div>
            </>
          )}

          <div style={modalStyles.actions}>
            <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('portBlocks.close')}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
