// The simple view of a user group's permissions: one row per area with
// No access / See / Manage, and a few switches for the sensitive actions.
// The server turns the choice into the exact permission list
// (src/services/permissionAreas.js) and reads a list back into a choice; a
// row whose permissions match no level shows as "Custom" and is left exactly
// as it is unless a level is picked for it.
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import { api } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { styles, modalStyles } from '../crudStyles';
import { groupName } from '../users/ExtraGroups';

export type AreaLevel = 'none' | 'see' | 'manage' | 'custom';
export interface SimpleChoice {
  available: boolean;
  area_order: string[];
  switch_order: string[];
  areas: Record<string, AreaLevel> | null;
  switches: Record<string, boolean | null> | null;
}
interface GroupRef { id: number; name: string; kind?: string | null; is_system?: number | boolean }

function messageOf(res: { error?: unknown }, fallback: string): string {
  const err = res.error as { error?: { message?: string } } | undefined;
  return err?.error?.message ?? fallback;
}

async function fetchSimple(id: number, fallback: string): Promise<SimpleChoice> {
  const res = await api.GET('/roles/{id}/simple', { params: { path: { id } } });
  if (res.error) throw new Error(messageOf(res, fallback));
  const body: unknown = res.data;
  return (body as { data: SimpleChoice }).data;
}

async function saveSimple(id: number, body: { areas: Record<string, AreaLevel>; switches: Record<string, boolean | null> }, fallback: string): Promise<void> {
  const res = await api.PUT('/roles/{id}/simple', { params: { path: { id } }, body });
  if ((res as { error?: unknown }).error) throw new Error(messageOf(res as { error?: unknown }, fallback));
}

export async function copyGroup(id: number, name: string, fallback: string): Promise<void> {
  const res = await api.POST('/roles/{id}/copy', { params: { path: { id } }, body: { name } });
  if ((res as { error?: unknown }).error) throw new Error(messageOf(res as { error?: unknown }, fallback));
}

const LEVELS: Exclude<AreaLevel, 'custom'>[] = ['none', 'see', 'manage'];

interface Props {
  role: GroupRef;
  onClose: () => void;
  /** Open the detailed, permission-by-permission editor instead. */
  onAdvanced: () => void;
}

export function SimpleGroupModal({ role, onClose, onAdvanced }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  // Groups apply in every organization; only an installation-wide
  // administrator may change them (the server enforces it).
  const readOnly = user?.has_global_organization_access !== true;
  const loadError = t('userGroups.simple.loadError');
  const saveError = t('userGroups.simple.saveError');
  const title = groupName(role, t);

  const q = useQuery({ queryKey: ['roles', role.id, 'simple'], queryFn: () => fetchSimple(role.id, loadError) });
  const [areas, setAreas] = useState<Record<string, AreaLevel> | null>(null);
  const [switches, setSwitches] = useState<Record<string, boolean | null> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (q.data?.available && areas === null) {
      setAreas({ ...(q.data.areas ?? {}) });
      setSwitches({ ...(q.data.switches ?? {}) });
    }
  }, [q.data, areas]);

  const save = useMutation({
    mutationFn: () => saveSimple(role.id, { areas: areas ?? {}, switches: switches ?? {} }, saveError),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['roles', role.id] });
      onClose();
    },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : saveError),
  });

  const busy = save.isPending;
  const data = q.data;
  const ready = Boolean(data?.available && areas && switches);

  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div
        style={{ ...modalStyles.panel, maxWidth: 720 }}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('userGroups.simple.ariaLabel', { name: title })}
      >
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{t('userGroups.simple.title', { name: title })}</h2>
          <button type="button" style={modalStyles.closeBtn} onClick={onClose} aria-label={t('userGroups.modal.close')}>×</button>
        </div>

        <div style={{ maxHeight: '65vh', overflowY: 'auto' }}>
          {q.isLoading && <p style={styles.msg}>{t('common.loading')}</p>}
          {q.isError && <p style={styles.msgError}>{loadError}</p>}
          {data && !data.available && <p role="note" style={styles.msg}>{t('userGroups.simple.notAvailable')}</p>}
          {error && <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>{error}</p>}
          {ready && data && areas && switches && (
            <>
              {readOnly && <p role="note" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>{t('userGroups.simple.readOnly')}</p>}
              <div style={{ overflowX: 'auto' }}>
                <table style={styles.table} className="group-areas">
                  <thead>
                    <tr>
                      <th style={styles.th}>{t('userGroups.simple.area')}</th>
                      {LEVELS.map(l => <th key={l} style={{ ...styles.th, textAlign: 'center' }}>{t(`userGroups.simple.level.${l}`)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {data.area_order.map(area => {
                      const level = areas[area] ?? 'none';
                      const areaLabel = t(`userGroups.simple.areas.${area}.name`, { defaultValue: area });
                      return (
                        <tr key={area} style={styles.tr}>
                          <td style={styles.td}>
                            <div style={{ fontWeight: 500 }}>{areaLabel}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                              {t(`userGroups.simple.areas.${area}.hint`, { defaultValue: '' })}
                            </div>
                            {level === 'custom' && (
                              <div style={{ fontSize: '0.75rem', color: 'var(--warning, #b45309)' }}>{t('userGroups.simple.customRow')}</div>
                            )}
                          </td>
                          {LEVELS.map(l => (
                            <td key={l} style={{ ...styles.td, textAlign: 'center' }}>
                              <input
                                type="radio"
                                name={`area-${role.id}-${area}`}
                                aria-label={`${areaLabel} — ${t(`userGroups.simple.level.${l}`)}`}
                                checked={level === l}
                                disabled={readOnly || busy}
                                onChange={() => setAreas(prev => ({ ...(prev ?? {}), [area]: l }))}
                              />
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <h3 style={{ margin: '1rem 0 0.25rem', fontSize: '0.95rem', color: 'var(--text-primary)' }}>
                {t('userGroups.simple.switchesHeading')}
              </h3>
              <p style={{ margin: '0 0 0.5rem', fontSize: '0.78rem', color: 'var(--text-muted)' }}>{t('userGroups.simple.switchesHint')}</p>
              {data.switch_order.map(key => {
                const value = switches[key];
                return (
                  <label key={key} style={{ ...modalStyles.checkboxLabel, alignItems: 'flex-start' }}>
                    <input
                      type="checkbox"
                      checked={value === true}
                      ref={el => { if (el) el.indeterminate = value === null; }}
                      disabled={readOnly || busy}
                      onChange={e => setSwitches(prev => ({ ...(prev ?? {}), [key]: e.target.checked }))}
                    />
                    <span>
                      {t(`userGroups.simple.switches.${key}.name`, { defaultValue: key })}
                      <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                        {t(`userGroups.simple.switches.${key}.hint`, { defaultValue: '' })}
                        {value === null ? ` ${t('userGroups.simple.switchPartly')}` : ''}
                      </span>
                    </span>
                  </label>
                );
              })}
            </>
          )}
        </div>

        <div style={modalStyles.actions}>
          <button type="button" style={{ ...styles.btnSecondary, marginRight: 'auto' }} onClick={onAdvanced}>
            {t('userGroups.simple.advanced')}
          </button>
          <button type="button" style={styles.btnSecondary} onClick={onClose}>
            {readOnly || !ready ? t('userGroups.modal.close') : t('common.cancel')}
          </button>
          {ready && !readOnly && (
            <button type="button" style={styles.btnPrimary} disabled={busy} onClick={() => save.mutate()}>
              {busy ? t('common.saving') : t('userGroups.simple.save')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface CopyProps { role: GroupRef; onClose: () => void; onCopied: () => void }

export function CopyGroupModal({ role, onClose, onCopied }: CopyProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const failed = t('userGroups.copy.failed');
  const copy = useMutation({
    mutationFn: () => copyGroup(role.id, name.trim(), failed),
    onSuccess: () => { onCopied(); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : failed),
  });
  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <form
        style={{ ...modalStyles.panel, maxWidth: 420 }}
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); if (name.trim()) copy.mutate(); }}
        role="dialog"
        aria-modal="true"
        aria-label={t('userGroups.copy.title', { name: groupName(role, t) })}
      >
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{t('userGroups.copy.title', { name: groupName(role, t) })}</h2>
          <button type="button" style={modalStyles.closeBtn} onClick={onClose} aria-label={t('userGroups.modal.close')}>×</button>
        </div>
        <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 0 }}>{t('userGroups.copy.hint')}</p>
        {error && <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>{error}</p>}
        <label style={modalStyles.label} htmlFor="copy-group-name">{t('userGroups.copy.nameLabel')}</label>
        <input
          id="copy-group-name"
          style={modalStyles.input}
          value={name}
          maxLength={50}
          autoFocus
          onChange={e => setName(e.target.value)}
        />
        <div style={modalStyles.actions}>
          <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" style={styles.btnPrimary} disabled={copy.isPending || !name.trim()}>
            {copy.isPending ? t('common.saving') : t('userGroups.copy.submit')}
          </button>
        </div>
      </form>
    </div>
  );
}
