// =============================================================================
// Router panel — a customer's router: is it online, its Wi-Fi, reboot, firmware
// =============================================================================
// Changes are queued and the router applies them when it checks in (at once
// when it can be reached, within five minutes otherwise), so each one is
// followed in "Recent changes" instead of being reported as done here.
// =============================================================================

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import {
  changeRouterWifi, getRouterStatus, rebootRouter, updateRouterFirmware, type RouterTask,
} from '@/api/routerControls';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { Badge, Button, Field, Modal, type BadgeTone } from '@/components/ui';

const OPEN = ['queued', 'in_progress', 'awaiting_transfer'];
const TONES: Record<string, BadgeTone> = { done: 'success', failed: 'danger' };
const muted = { color: 'var(--text-muted)', fontSize: '0.85rem' } as const;
const row = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } as const;
const when = (value: string | null) => (value ? new Date(value).toLocaleString() : '—');

type Dialog = 'wifi' | 'reboot' | 'firmware' | null;

export function RouterPanel({ cpeId }: { cpeId: number }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canChange = can(user, 'cpe_tasks.create');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [firmwareId, setFirmwareId] = useState('');

  const { data: router, isLoading, error } = useQuery({
    queryKey: ['router-status', cpeId],
    queryFn: () => getRouterStatus(cpeId),
    // Follow a change while one is under way.
    refetchInterval: query => (query.state.data?.tasks.some(task => OPEN.includes(task.status)) ? 4000 : 60000),
  });

  const change = useMutation({
    mutationFn: async () => {
      if (dialog === 'wifi') {
        await changeRouterWifi(cpeId, { keys: chosen, ...(name ? { name } : {}), ...(password ? { password } : {}) });
      } else if (dialog === 'reboot') {
        await rebootRouter(cpeId);
      } else if (dialog === 'firmware') {
        await updateRouterFirmware(cpeId, Number(firmwareId));
      }
    },
    onSuccess: () => {
      close();
      qc.invalidateQueries({ queryKey: ['router-status', cpeId] });
    },
  });

  function open(which: Dialog) {
    change.reset();
    setName('');
    setPassword('');
    setFirmwareId('');
    setChosen((router?.wifi ?? []).filter(w => w.enabled && (w.can_rename || w.can_set_password)).map(w => w.key));
    setDialog(which);
  }
  function close() {
    setDialog(null);
    setPassword('');
  }

  if (isLoading) return <p>{t('common.loading')}</p>;
  if (error || !router) return <p role="alert" style={{ color: 'var(--danger)' }}>{(error as Error)?.message}</p>;
  if (!router.managed) return <p style={muted}>{t('routerPanel.notManaged')}</p>;

  const networkName = (w: { name: string | null; band: string | null }) => [w.name || t('routerPanel.unnamed'), w.band].filter(Boolean).join(' · ');
  const changeable = router.wifi.filter(w => w.can_rename || w.can_set_password);
  const ready = dialog === 'wifi' ? chosen.length > 0 && Boolean(name || password)
    : dialog === 'firmware' ? Boolean(firmwareId) : true;
  const taskName = (task: RouterTask) => t(`routerPanel.task.${task.task_type}`);

  return (
    <section aria-label={t('routerPanel.title')} style={{ display: 'grid', gap: 12 }}>
      <div style={row}>
        <Badge tone={router.online ? 'success' : 'danger'}>{t(router.online ? 'routerPanel.online' : 'routerPanel.offline')}</Badge>
        <span style={muted}>{t('routerPanel.lastSeen', { when: when(router.last_inform_at) })}</span>
      </div>
      {!router.service_running && <p role="alert" style={{ color: 'var(--warning)', margin: 0 }}>{t('routerPanel.serviceDown')}</p>}
      <div>
        {[router.manufacturer, router.model].filter(Boolean).join(' ') || '—'}
        <span style={muted}>
          {' · '}{t('routerPanel.version', { version: router.software_version ?? '—' })}{' · '}{router.serial_number}
        </span>
      </div>
      <div>
        <strong>{t('routerPanel.wifi')}</strong>
        {router.wifi.length === 0 && <p style={muted}>{t('routerPanel.noWifi')}</p>}
        <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
          {router.wifi.map(w => (
            <li key={w.key}>{networkName(w)}{!w.enabled && <span style={muted}> ({t('routerPanel.off')})</span>}</li>
          ))}
        </ul>
      </div>

      {canChange && (
        <div style={row}>
          <Button size="sm" disabled={changeable.length === 0} onClick={() => open('wifi')}>{t('routerPanel.changeWifi')}</Button>
          <Button size="sm" variant="secondary" onClick={() => open('reboot')}>{t('routerPanel.reboot')}</Button>
          {router.firmware.length > 0 && (
            <Button size="sm" variant="secondary" onClick={() => open('firmware')}>{t('routerPanel.updateFirmware')}</Button>
          )}
        </div>
      )}

      {router.tasks.length > 0 && (
        <div>
          <strong>{t('routerPanel.recent')}</strong>
          <ul style={{ margin: '4px 0 0', paddingLeft: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
            {router.tasks.map(task => (
              <li key={task.id}>
                <span style={row}>
                  <Badge tone={TONES[task.status] ?? 'accent'}>{t(`routerPanel.status.${task.status}`)}</Badge>
                  {taskName(task)}
                  <span style={muted}>{when(task.completed_at ?? task.queued_at)}</span>
                </span>
                {task.error_message && <div style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>{task.error_message}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <Modal
        open={dialog !== null}
        onClose={close}
        title={t(dialog === 'wifi' ? 'routerPanel.changeWifi' : dialog === 'firmware' ? 'routerPanel.updateFirmware' : 'routerPanel.reboot')}
        footer={(
          <>
            <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
            <Button disabled={!ready || change.isPending} onClick={() => change.mutate()}>
              {t(dialog === 'reboot' ? 'routerPanel.reboot' : dialog === 'firmware' ? 'routerPanel.install' : 'common.save')}
            </Button>
          </>
        )}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          {dialog === 'wifi' && (
            <>
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend style={muted}>{t('routerPanel.networks')}</legend>
                {changeable.map(w => (
                  <label key={w.key} style={{ display: 'block' }}>
                    <input
                      type="checkbox"
                      checked={chosen.includes(w.key)}
                      onChange={e => setChosen(keys => (e.target.checked ? [...keys, w.key] : keys.filter(k => k !== w.key)))}
                    />{' '}{networkName(w)}
                  </label>
                ))}
              </fieldset>
              <Field label={t('routerPanel.newName')} hint={t('routerPanel.leaveEmpty')} maxLength={32} value={name} onChange={e => setName(e.target.value)} />
              <Field label={t('routerPanel.newPassword')} hint={t('routerPanel.passwordHint')} maxLength={63} value={password} onChange={e => setPassword(e.target.value)} />
              <p style={{ ...muted, margin: 0 }}>{t('routerPanel.wifiWarning')}</p>
            </>
          )}
          {dialog === 'reboot' && <p style={{ margin: 0 }}>{t('routerPanel.rebootWarning')}</p>}
          {dialog === 'firmware' && (
            <>
              <label style={{ display: 'grid', gap: 4 }}>
                {t('routerPanel.firmwareVersion')}
                <select value={firmwareId} onChange={e => setFirmwareId(e.target.value)} style={{ padding: 8 }}>
                  <option value="">—</option>
                  {router.firmware.map(f => <option key={f.id} value={f.id}>{f.version}</option>)}
                </select>
              </label>
              <p style={{ margin: 0 }}>{t('routerPanel.firmwareWarning')}</p>
            </>
          )}
          {change.error && <p role="alert" style={{ color: 'var(--danger)', margin: 0 }}>{(change.error as Error).message}</p>}
        </div>
      </Modal>
    </section>
  );
}
