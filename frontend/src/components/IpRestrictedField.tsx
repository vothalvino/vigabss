// A provider that only accepts calls from registered IP addresses: the tick
// box, and once ticked, the addresses to register with that provider. A
// standby server is listed too, because it calls the provider after a
// switch-over.

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

export function IpRestrictedField({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }) {
  const { t } = useTranslation();
  const q = useQuery({
    queryKey: ['server-addresses'],
    enabled: checked,
    queryFn: async () => {
      const res = await api.GET('/settings/server-addresses', {});
      if (res.error || !res.data) throw new Error('load failed');
      return res.data.data.servers;
    },
  });
  const servers = q.data ?? [];
  const hasStandby = servers.some(s => s.role === 'standby');
  const small = { fontSize: '0.8rem', margin: '4px 0 0' } as const;

  return (
    <div style={{ margin: '0.75rem 0' }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: '0.875rem', cursor: 'pointer' }}>
        <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
        {t('ipRestricted.label')}
      </label>
      <p style={{ ...small, color: 'var(--text-muted)' }}>{t('ipRestricted.hint')}</p>
      {checked && (
        <div role="note" style={{ marginTop: 8, padding: '0.6rem 0.75rem', borderRadius: 6, border: '1px solid #f59e0b', background: 'var(--warning-soft)' }}>
          <p style={{ ...small, margin: 0, fontWeight: 600 }}>{t('ipRestricted.register')}</p>
          {q.isLoading && <p style={small}>{t('ipRestricted.loading')}</p>}
          {q.isError && <p style={small}>{t('ipRestricted.loadFailed')}</p>}
          {servers.length > 0 && (
            <ul style={{ margin: '6px 0 0', paddingLeft: '1.1rem', fontSize: '0.8rem' }}>
              {servers.map(s => (
                <li key={`${s.role}-${s.name}`}>
                  {t(s.role === 'main' ? 'ipRestricted.thisServer' : 'ipRestricted.standby', { name: s.name })}{' '}
                  {s.addresses.length > 0
                    ? <code>{s.addresses.join(', ')}</code>
                    : <em>{t(s.role === 'main' ? 'ipRestricted.unknown' : 'ipRestricted.notConnected')}</em>}
                </li>
              ))}
            </ul>
          )}
          {q.isSuccess && !hasStandby && <p style={small}>{t('ipRestricted.noStandby')}</p>}
        </div>
      )}
    </div>
  );
}
