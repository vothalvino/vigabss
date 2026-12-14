// =============================================================================
// The equipment a client holds: the assets assigned to them now, with a way to
// take each one back. Shown on the client page (Devices tab), where staff look
// when a customer cancels.
// =============================================================================
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMutation } from '@/api/useMutation';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { styles } from '../crudStyles';
import { Confirm, formatDate, type Asset, type ListResponse } from './shared';

export function ClientEquipment({ clientId }: { clientId: number }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);
  const canView = can(user, 'assets.view');
  const canAssign = can(user, 'assets.assign');
  const [taking, setTaking] = useState<Asset | null>(null);
  const [error, setError] = useState('');

  const listQ = useQuery({
    queryKey: ['inventory', 'client-equipment', clientId],
    queryFn: () => apiFetch<ListResponse<Asset>>(`/assets?held_by_client_id=${clientId}&limit=100`),
    enabled: canView,
  });
  const unassign = useMutation({
    mutationFn: (asset: Asset) => apiFetch(`/assets/${asset.id}/unassign`, { method: 'POST' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inventory'] }); setTaking(null); },
    onError: (err: Error) => setError(err.message),
  });

  if (!canView) return null;
  const rows = listQ.data?.data ?? [];
  return (
    <section aria-labelledby="client-equipment-title" style={{ marginTop: '1.5rem' }}>
      <h3 id="client-equipment-title" style={{ margin: '0 0 0.25rem', fontSize: '1rem' }}>{tk('equipment.title')}</h3>
      <p style={{ margin: '0 0 0.75rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
        {tk('equipment.intro')} <Link to="/inventory-management">{tk('title')}</Link>
      </p>
      {listQ.isLoading && <p style={styles.msg}>{tk('loading')}</p>}
      {listQ.isError && <p style={styles.msgError}>{tk('loadError')}</p>}
      {listQ.data && rows.length === 0 && <p style={styles.msg}>{tk('equipment.none')}</p>}
      {rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>{tk('name')}</th>
                <th style={styles.th}>{tk('assets.fields.asset_tag')}</th>
                <th style={styles.th}>{tk('assets.fields.serial_number')}</th>
                <th style={styles.th}>{tk('assets.category')}</th>
                <th style={styles.th}>{tk('equipment.since')}</th>
                {canAssign && <th style={styles.th}>{t('common.actions')}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map(asset => (
                <tr key={asset.id} style={styles.tr}>
                  <td style={styles.td}><strong>{asset.name}</strong></td>
                  <td style={styles.tdMono}>{asset.asset_tag ?? '—'}</td>
                  <td style={styles.tdMono}>{asset.serial_number ?? '—'}</td>
                  <td style={styles.td}>{asset.category ? tk(`categories.${asset.category}`) : '—'}</td>
                  <td style={styles.td}>{formatDate(asset.held_since)}</td>
                  {canAssign && (
                    <td style={styles.td}>
                      <button style={styles.actionBtn} aria-label={`${tk('assets.unassign')}: ${asset.name}`} onClick={() => { setError(''); setTaking(asset); }}>
                        {tk('assets.unassign')}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {taking && (
        <Confirm message={tk('assets.unassignConfirm', { name: taking.name })} action={tk('assets.unassign')} error={error} busy={unassign.isPending}
          onCancel={() => setTaking(null)} onConfirm={() => unassign.mutate(taking)} />
      )}
    </section>
  );
}
