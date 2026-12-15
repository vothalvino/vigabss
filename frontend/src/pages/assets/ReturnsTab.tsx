// =============================================================================
// Returns tab: follow a return to the vendor through shipped, received, closed
// =============================================================================
// A return is opened from an asset (Assets tab → Details). Shipping it marks
// the asset as away for return; closing it puts the asset back in stock.
// =============================================================================
import { formatDateTime } from '@/lib/dates';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { styles } from '../crudStyles';
import { sty, Modal } from '../settings/shared';
import { PAGE_SIZE, Confirm, statusStyle, type Asset, type ListResponse, type RmaRequest } from './shared';

type Step = { kind: 'ship' | 'receive' | 'close'; rma: RmaRequest };

export function ReturnsTab() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const tk = (key: string, opts?: Record<string, unknown>) => t(`inventoryManagement.${key}`, opts);
  const canUpdate = can(user, 'rma.update');
  const canClose = can(user, 'rma.close');

  const [page, setPage] = useState(1);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const [outcome, setOutcome] = useState('closed');
  const [notes, setNotes] = useState('');

  const listQ = useQuery({
    queryKey: ['inventory', 'rma', page],
    queryFn: () => apiFetch<ListResponse<RmaRequest>>(`/rma-requests?page=${page}&limit=${PAGE_SIZE}`),
  });
  const totalPages = listQ.data?.meta.totalPages ?? (Math.ceil((listQ.data?.meta.total ?? 0) / PAGE_SIZE) || 1);

  // The list carries only the asset's id; its name is what a person reads.
  const assetIds = [...new Set((listQ.data?.data ?? []).map(r => r.asset_id).filter((id): id is number => id != null))];
  const assetQs = useQueries({
    queries: assetIds.map(id => ({
      queryKey: ['inventory', 'asset', id],
      queryFn: () => apiFetch<{ data: Asset }>(`/assets/${id}`),
      staleTime: 60_000,
    })),
  });
  const assetName = (id: number | null) => {
    if (id == null) return '—';
    return assetQs[assetIds.indexOf(id)]?.data?.data.name ?? `#${id}`;
  };

  function open(next: Step) { setError(''); setOutcome('closed'); setNotes(''); setStep(next); }
  function close() { setStep(null); setError(''); }

  const run = useMutation({
    mutationFn: ({ rma, kind, body }: { rma: RmaRequest; kind: Step['kind']; body: unknown }) =>
      apiFetch(`/rma-requests/${rma.id}/${kind}`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inventory'] }); close(); },
    onError: (err: Error) => setError(err.message),
  });

  return (
    <div role="tabpanel" id="tabpanel-rma" aria-labelledby="tab-rma">
      <div style={sty.tabBar}><span style={sty.hint}>{tk('rma.intro')}</span></div>

      {listQ.isLoading && <p style={styles.msg}>{tk('loading')}</p>}
      {listQ.isError && <p style={styles.msgError}>{tk('loadError')}</p>}
      {listQ.data && (
        <>
          <div style={styles.tableCard}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>{tk('rma.rmaNumber')}</th>
                  <th style={styles.th}>{tk('rma.asset')}</th>
                  <th style={styles.th}>{tk('rma.reason')}</th>
                  <th style={styles.th}>{tk('rma.status')}</th>
                  <th style={styles.th}>{tk('createdAt')}</th>
                  <th style={styles.th}>{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {listQ.data.data.length === 0 && (
                  <tr><td colSpan={6} style={styles.msg}>{tk('rma.none')}</td></tr>
                )}
                {listQ.data.data.map(item => {
                  const done = item.status === 'closed' || item.status === 'denied';
                  return (
                    <tr key={item.id} style={styles.tr}>
                      <td style={styles.td}><strong>{item.rma_number}</strong></td>
                      <td style={styles.td}>{assetName(item.asset_id)}</td>
                      <td style={styles.td}>{item.reason ? tk(`rmaReasons.${item.reason}`, { defaultValue: item.reason }) : '—'}</td>
                      <td style={styles.td}>
                        <span style={statusStyle(item.status)}>{tk(`rmaStatus.${item.status}`, { defaultValue: item.status })}</span>
                      </td>
                      <td style={styles.td}>{formatDateTime(item.created_at)}</td>
                      <td style={styles.td}>
                        <div style={sty.rowActions}>
                          {canUpdate && item.status === 'open' && (
                            <button style={styles.actionBtn} onClick={() => open({ kind: 'ship', rma: item })}>{tk('rma.ship')}</button>
                          )}
                          {canUpdate && item.status === 'shipped' && (
                            <button style={styles.actionBtn} onClick={() => open({ kind: 'receive', rma: item })}>{tk('rma.receive')}</button>
                          )}
                          {canClose && !done && (
                            <button style={styles.actionBtn} onClick={() => open({ kind: 'close', rma: item })}>{tk('rma.close')}</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={styles.pagination}>
            <button style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}>
              {t('ui.inventoryManagement.laquo')}{tk('prev')}
            </button>
            <span style={styles.pageInfo}>{page} / {totalPages}</span>
            <button style={styles.pageBtn} onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}>
              {tk('next')} {t('ui.inventoryManagement.raquo')}
            </button>
          </div>
        </>
      )}

      {step && step.kind !== 'close' && (
        <Confirm
          message={tk(step.kind === 'ship' ? 'rma.shipConfirm' : 'rma.receiveConfirm', { number: step.rma.rma_number })}
          action={tk(step.kind === 'ship' ? 'rma.ship' : 'rma.receive')} error={error} busy={run.isPending} onCancel={close}
          onConfirm={() => run.mutate({ rma: step.rma, kind: step.kind, body: {} })}
        />
      )}

      {step?.kind === 'close' && (
        <Modal title={tk('rma.closeTitle', { number: step.rma.rma_number })} onClose={close}>
          <form style={sty.form} onSubmit={(e: FormEvent) => {
            e.preventDefault();
            run.mutate({ rma: step.rma, kind: 'close', body: { status: outcome, notes: notes.trim() || undefined } });
          }}>
            <label style={sty.label}>{tk('rma.outcome')}
              <select style={sty.select} value={outcome} onChange={e => setOutcome(e.target.value)}>
                <option value="closed">{tk('rma.outcomeClosed')}</option>
                <option value="denied">{tk('rma.outcomeDenied')}</option>
              </select>
            </label>
            <p style={{ ...sty.hint, margin: 0 }}>{tk(outcome === 'closed' ? 'rma.closedHint' : 'rma.deniedHint')}</p>
            <label style={sty.label}>{tk('assets.fields.notes')}
              <textarea style={{ ...sty.input, minHeight: 60 }} value={notes} onChange={e => setNotes(e.target.value)} />
            </label>
            {error && <p role="alert" style={sty.errorText}>{error}</p>}
            <div style={sty.modalFooter}>
              <button type="button" style={styles.btnSecondary} onClick={close}>{t('common.cancel')}</button>
              <button type="submit" style={styles.btnPrimary} disabled={run.isPending}>{run.isPending ? t('common.saving') : tk('rma.close')}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
