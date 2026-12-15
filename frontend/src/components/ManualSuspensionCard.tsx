// =============================================================================
// Suspend or reconnect one client's service by hand
// =============================================================================
// The suspension console could only run the rules. This card finds a client,
// lists their contracts, and cuts or restores one of them through the same
// endpoints the contract page uses, so the action is logged the same way.
// =============================================================================

import { useState } from 'react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { invalidateContractViews } from '@/api/queryKeys';
import { ClientPicker } from '@/components/ClientPicker';
import { extractApiError } from '@/components/ClientFormModal';

interface ContractRow { id: number; status: string; ip_address?: string | null; start_date?: string | null }
type Action = 'suspend' | 'unsuspend';

async function fetchContracts(clientId: number): Promise<ContractRow[]> {
  const res = await api.GET('/contracts', { params: { query: { client_id: clientId, limit: 100 } } });
  if (res.error) throw new Error('Failed to load contracts');
  return (res.data as { data?: ContractRow[] }).data ?? [];
}

async function act(id: number, action: Action): Promise<void> {
  const res = action === 'suspend'
    ? await api.POST('/contracts/{id}/suspend', { params: { path: { id } }, body: {} })
    : await api.POST('/contracts/{id}/unsuspend', { params: { path: { id } }, body: {} });
  if (res.error) throw res.error;
}

export function ManualSuspensionCard({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [clientId, setClientId] = useState<number | ''>('');
  const [asking, setAsking] = useState<{ id: number; action: Action } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const contractsQ = useQuery({
    queryKey: ['manual-suspension', 'contracts', clientId],
    queryFn: () => fetchContracts(Number(clientId)),
    enabled: clientId !== '',
  });
  // Only a contract in service or already cut can be acted on here.
  const rows = (contractsQ.data ?? []).filter(c => c.status === 'active' || c.status === 'suspended');

  const mutation = useMutation({
    mutationFn: (v: { id: number; action: Action }) => act(v.id, v.action),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: t(v.action === 'suspend' ? 'suspensionConsole.manual.suspended' : 'suspensionConsole.manual.reconnected', { id: v.id }) });
      setAsking(null);
      void qc.invalidateQueries({ queryKey: ['manual-suspension', 'contracts'] });
      void invalidateContractViews(qc, String(v.id));
      onDone();
    },
    onError: (err: unknown) => { setMsg({ ok: false, text: extractApiError(err, t('suspensionConsole.manual.failed')) }); setAsking(null); },
  });

  return (
    <section style={box}>
      <h2 style={h2}>{t('suspensionConsole.manual.title')}</h2>
      <p style={hint}>{t('suspensionConsole.manual.hint')}</p>
      <div style={{ maxWidth: 420 }}>
        <ClientPicker value={clientId} required={false} label={t('suspensionConsole.manual.client')}
          onChange={(id) => { setClientId(id || ''); setAsking(null); setMsg(null); }} />
      </div>

      {msg && <p role="status" style={{ color: msg.ok ? 'var(--success)' : 'var(--danger)', fontSize: 13, margin: '10px 0 0' }}>{msg.text}</p>}

      {clientId !== '' && (
        contractsQ.isLoading ? <p style={hint}>{t('common.loading')}</p>
          : contractsQ.error ? <p style={{ ...hint, color: 'var(--danger)' }}>{t('suspensionConsole.manual.loadError')}</p>
            : rows.length === 0 ? <p style={hint}>{t('suspensionConsole.manual.none')}</p>
              : (
                <ul style={{ listStyle: 'none', margin: '12px 0 0', padding: 0 }}>
                  {rows.map(c => {
                    const action: Action = c.status === 'active' ? 'suspend' : 'unsuspend';
                    const confirming = asking?.id === c.id;
                    return (
                      <li key={c.id} style={line}>
                        <span>
                          <Link to={`/contracts/${c.id}`} style={{ color: 'var(--link)' }}>{t('suspensionConsole.manual.contract', { id: c.id })}</Link>
                          {' · '}{t(c.status === 'active' ? 'suspensionConsole.manual.inService' : 'suspensionConsole.manual.cut')}
                          {c.ip_address ? ` · ${c.ip_address}` : ''}
                        </span>
                        {confirming ? (
                          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: 13 }}>{t(action === 'suspend' ? 'suspensionConsole.manual.confirmSuspend' : 'suspensionConsole.manual.confirmReconnect')}</span>
                            <button type="button" style={action === 'suspend' ? dangerBtn : primaryBtn} disabled={mutation.isPending}
                              onClick={() => mutation.mutate({ id: c.id, action })}>
                              {mutation.isPending ? t('suspensionConsole.manual.working') : t(action === 'suspend' ? 'suspensionConsole.manual.yesSuspend' : 'suspensionConsole.manual.yesReconnect')}
                            </button>
                            <button type="button" style={plainBtn} disabled={mutation.isPending} onClick={() => setAsking(null)}>{t('common.cancel')}</button>
                          </span>
                        ) : (
                          <button type="button" style={plainBtn} onClick={() => { setMsg(null); setAsking({ id: c.id, action }); }}>
                            {t(action === 'suspend' ? 'suspensionConsole.manual.suspend' : 'suspensionConsole.manual.reconnect')}
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )
      )}
    </section>
  );
}

const box: CSSProperties = { border: '1px solid var(--border, #e5e7eb)', borderRadius: 8, padding: 16, marginBottom: 18 };
const h2: CSSProperties = { fontSize: 16, fontWeight: 600, marginBottom: 6 };
const hint: CSSProperties = { fontSize: 13, color: 'var(--text-muted)', margin: '0 0 10px' };
const line: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '8px 0', borderTop: '1px solid var(--border, #f3f4f6)', fontSize: 14 };
const plainBtn: CSSProperties = { padding: '5px 12px', borderRadius: 6, border: '1px solid var(--border, #d1d5db)', background: 'var(--bg, #fff)', color: 'var(--text)', cursor: 'pointer', fontSize: 13 };
const primaryBtn: CSSProperties = { ...plainBtn, background: 'var(--primary)', borderColor: 'var(--primary)', color: '#fff' };
const dangerBtn: CSSProperties = { ...plainBtn, background: 'var(--danger)', borderColor: 'var(--danger)', color: '#fff' };
