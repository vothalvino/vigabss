// =============================================================================
// Router connection — the address and login to type into a customer's router
// =============================================================================

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import { getRouterConnection, newRouterPassword, showRouterPassword } from '@/api/routerControls';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { Badge, Button, Card, Modal } from '@/components/ui';

export function RouterConnectionPanel() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const canManage = can(user, 'settings.update');
  const [password, setPassword] = useState('');
  const [confirming, setConfirming] = useState(false);
  const { data, isLoading, error } = useQuery({ queryKey: ['router-connection'], queryFn: getRouterConnection });
  const reveal = useMutation({ mutationFn: showRouterPassword, onSuccess: setPassword });
  const replace = useMutation({
    mutationFn: newRouterPassword,
    onSuccess: (value: string) => { setPassword(value); setConfirming(false); },
  });

  if (isLoading) return <p>{t('common.loading')}</p>;
  if (error || !data) return <p role="alert" style={{ color: 'var(--danger)' }}>{(error as Error)?.message}</p>;
  const failed = (reveal.error ?? replace.error) as Error | null;

  return (
    <Card title={t('routerConnection.title')}>
      <div style={{ display: 'grid', gap: 12, maxWidth: 640 }}>
        <div>
          <Badge tone={data.running ? 'success' : 'danger'}>
            {t(data.running ? 'routerConnection.running' : 'routerConnection.stopped')}
          </Badge>
        </div>
        {!data.running && <p role="alert" style={{ margin: 0 }}>{t('routerConnection.stoppedHelp')}</p>}
        <p style={{ margin: 0, color: 'var(--text-muted)' }}>{t('routerConnection.help')}</p>
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '8px 16px', margin: 0, overflowWrap: 'anywhere' }}>
          <dt>{t('routerConnection.url')}</dt><dd style={{ margin: 0 }}><code>{data.url}</code></dd>
          <dt>{t('routerConnection.username')}</dt><dd style={{ margin: 0 }}><code>{data.username}</code></dd>
          <dt>{t('routerConnection.password')}</dt>
          <dd style={{ margin: 0 }}>
            <code>{password || '••••••••'}</code>{' '}
            {canManage && !password && (
              <Button size="sm" variant="secondary" disabled={reveal.isPending} onClick={() => reveal.mutate()}>{t('routerConnection.show')}</Button>
            )}
          </dd>
        </dl>
        {failed && <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{failed.message}</p>}
        {canManage && (
          <div><Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>{t('routerConnection.replace')}</Button></div>
        )}
      </div>
      <Modal
        open={confirming}
        title={t('routerConnection.replace')}
        onClose={() => setConfirming(false)}
        footer={(
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>{t('common.cancel')}</Button>
            <Button variant="danger" disabled={replace.isPending} onClick={() => replace.mutate()}>{t('routerConnection.replace')}</Button>
          </>
        )}
      >
        <p style={{ margin: 0 }}>{t('routerConnection.replaceWarning')}</p>
      </Modal>
    </Card>
  );
}
