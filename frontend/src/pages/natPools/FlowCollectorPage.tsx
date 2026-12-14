// =============================================================================
// VigaBSS 5.0 — the record collector (VigaFLOW)
// =============================================================================
// A separate server that receives the NAT records routers send and stores
// them. This page keeps the connection to it, shows whether it is receiving,
// and sets which routers it accepts. For each router it gives the MikroTik
// (RouterOS 7) commands that make the tunnel and start the export.
// Install operator only: the API answers 403 to anyone else.
//
// The key is write-only: a blank field keeps the one that is set.
// =============================================================================
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch, ApiRequestError } from '@/api/apiFetch';
import { authedFetch } from '@/api/client';
import { styles, modalStyles } from '../crudStyles';

interface Settings { url: string; has_api_key: boolean; router_endpoint: string; tunnel_address: string; ipfix_port: number; configured: boolean; linked?: boolean }
interface Source { name: string; address: string; public_key?: string | null; records?: number; lastSeen?: number | null }
interface Status {
  ok: boolean; error?: string; version?: string;
  storage?: { source: string; lostRecords?: number }[];
  sources?: Source[];
  unknown?: { address: string; packets: number }[];
  wireguard?: { enabled: boolean };
}
interface Overview { settings: Settings; status: Status | null }
interface ManagedRouter { id: number; name: string; ip_address: string | null }

const mono: React.CSSProperties = { fontFamily: 'monospace' };
const hint: React.CSSProperties = { fontSize: '0.78rem', color: 'var(--text-secondary)' };
const row: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' };
const EMPTY_ROUTER = { name: '', address: '', public_key: '' };
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function FlowCollectorPage() {
  const { t } = useTranslation();
  const [data, setData] = useState<Overview | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ url: '', api_key: '', router_endpoint: '', tunnel_address: '', ipfix_port: '' });
  const [router, setRouter] = useState(EMPTY_ROUTER);
  const [managed, setManaged] = useState<ManagedRouter[]>([]);
  const [managedId, setManagedId] = useState('');
  const [connected, setConnected] = useState<{ name: string; address: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  // The setup code is shown once, here, and kept nowhere else.
  const [setupCode, setSetupCode] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);

  const show = useCallback((overview: Overview) => {
    setData(overview);
    const s = overview.settings;
    setForm({ url: s.url, api_key: '', router_endpoint: s.router_endpoint, tunnel_address: s.tunnel_address, ipfix_port: String(s.ipfix_port) });
  }, []);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ data: Overview }>('/flow-collector')
      .then((res) => { if (!cancelled) show(res.data); })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiRequestError && err.status === 403) setForbidden(true);
        else setError(messageOf(err));
      });
    // Routers this system can set up itself. Without them the page still works by hand.
    apiFetch<{ data: ManagedRouter[] }>('/flow-collector/routers')
      .then((res) => { if (!cancelled) setManaged(res.data); })
      .catch(() => { /* the manual way stays */ });
    return () => { cancelled = true; };
  }, [show]);

  async function send(request: () => Promise<{ data: Overview }>) {
    setBusy(true); setError(''); setSaved(false);
    try {
      const res = await request();
      show(res.data);
      setSaved(true);
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    const s = data.settings;
    // Only what changed: a blank key means "keep the one that is set".
    const body: Record<string, string> = {};
    if (form.url.trim() !== s.url) body.url = form.url.trim();
    if (form.router_endpoint.trim() !== s.router_endpoint) body.router_endpoint = form.router_endpoint.trim();
    if (form.tunnel_address.trim() !== s.tunnel_address) body.tunnel_address = form.tunnel_address.trim();
    if (form.ipfix_port.trim() !== String(s.ipfix_port)) body.ipfix_port = form.ipfix_port.trim();
    if (form.api_key.trim()) body.api_key = form.api_key.trim();
    void send(() => apiFetch<{ data: Overview }>('/flow-collector', { method: 'PUT', body: JSON.stringify(body) }));
  }

  async function createSetupCode() {
    // A collector that is already connected is cut off by a new code: ask first.
    if (data?.settings.configured && !confirmReplace) { setConfirmReplace(true); return; }
    setBusy(true); setError(''); setSaved(false);
    try {
      const res = await apiFetch<{ data: Overview & { code: string } }>('/flow-collector/setup-code', { method: 'POST' });
      show(res.data);
      setSetupCode(res.data.code);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false); setConfirmReplace(false);
    }
  }

  const sources = data?.status?.sources ?? [];
  const sendSources = (list: Source[]) => send(() => apiFetch<{ data: Overview }>('/flow-collector/sources', { method: 'PUT', body: JSON.stringify({ sources: list }) }));
  const toList = (list: Source[]) => list.map(s => ({ name: s.name, address: s.address, ...(s.public_key ? { public_key: s.public_key } : {}) }));

  async function addRouter(e: React.FormEvent) {
    e.preventDefault();
    const entry = { name: router.name.trim(), address: router.address.trim(), ...(router.public_key.trim() ? { public_key: router.public_key.trim() } : {}) };
    if (await sendSources([...toList(sources.filter(s => s.name !== entry.name)), entry])) setRouter(EMPTY_ROUTER);
  }

  async function connectManaged(e: React.FormEvent) {
    e.preventDefault();
    if (!managedId) return;
    setBusy(true); setError(''); setSaved(false); setConnected(null);
    try {
      const res = await apiFetch<{ data: Overview & { added: { name: string; address: string } } }>(
        '/flow-collector/routers/connect', { method: 'POST', body: JSON.stringify({ nas_id: Number(managedId) }) });
      show(res.data);
      setConnected(res.data.added);
      setManagedId('');
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  function removeRouter(name: string) {
    void sendSources(toList(sources.filter(s => s.name !== name)));
  }

  async function download() {
    setError('');
    const response = await authedFetch(`/api/v1/flow-collector/routeros?address=${encodeURIComponent(router.address.trim())}`);
    if (!response.ok) {
      const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? t('flowCollector.error'));
      return;
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vigaflow-router.rsc';
    link.click();
    URL.revokeObjectURL(url);
  }

  const status = data?.status;
  const lostOf = (name: string) => status?.storage?.find(s => s.source === name)?.lostRecords ?? 0;
  const field = (name: keyof typeof form, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label style={{ ...modalStyles.label, flex: '1 1 200px' }}>
      {label}
      <input style={{ ...modalStyles.input, ...mono }} value={form[name]} onChange={e => setForm(f => ({ ...f, [name]: e.target.value }))} {...extra} />
    </label>
  );

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('flowCollector.title')}</h1>
      </div>
      <div style={{ ...styles.tableCard, padding: '1rem 1.25rem', maxWidth: 820 }}>
        <div style={modalStyles.form}>
          <p style={{ ...hint, margin: 0, fontSize: '0.85rem' }}>{t('flowCollector.intro')}</p>
          {forbidden && <p style={styles.msg}>{t('flowCollector.operatorOnly')}</p>}
          {!data && !forbidden && !error && <p style={styles.msg}>{t('flowCollector.loading')}</p>}
          {error && <p style={modalStyles.error} role="alert">{error}</p>}
          {saved && !error && <p style={{ margin: 0, color: 'var(--success)' }} role="status">{t('flowCollector.saved')}</p>}

          {data && (
            <>
              <div style={{ display: 'grid', gap: 8 }}>
                <strong>{t('flowCollector.setupTitle')}</strong>
                <span style={hint}>{t('flowCollector.setupHint')}</span>
                {confirmReplace && <p style={{ ...modalStyles.error, margin: 0 }} role="alert">{t('flowCollector.setupReplaceWarning')}</p>}
                <div style={row}>
                  <button type="button" style={confirmReplace ? styles.btnPrimary : styles.btnSecondary} disabled={busy} onClick={createSetupCode}>
                    {confirmReplace ? t('flowCollector.setupReplaceConfirm') : t('flowCollector.setupCreate')}
                  </button>
                  {confirmReplace && <button type="button" style={styles.btnSecondary} onClick={() => setConfirmReplace(false)}>{t('flowCollector.setupCancel')}</button>}
                </div>
                {setupCode && (
                  <>
                    <label style={modalStyles.label}>
                      {t('flowCollector.setupCode')}
                      <textarea readOnly rows={4} style={{ ...modalStyles.input, ...mono, fontSize: '0.75rem', wordBreak: 'break-all' }} value={setupCode} onFocus={e => e.target.select()} />
                    </label>
                    <div style={row}>
                      <button type="button" style={styles.btnSecondary} onClick={() => { void navigator.clipboard?.writeText(setupCode); }}>{t('flowCollector.setupCopy')}</button>
                    </div>
                    <span style={hint}>{t('flowCollector.setupSteps')}</span>
                  </>
                )}
              </div>

              <form onSubmit={saveSettings} style={{ display: 'grid', gap: 8 }}>
                <strong>{t('flowCollector.connection')}</strong>
                {data.settings.linked && <span style={hint}>{t('flowCollector.linked')}</span>}
                <div style={row}>
                  {field('url', t('flowCollector.url'))}
                  {field('api_key', t('flowCollector.apiKey'), { type: 'password', autoComplete: 'off', placeholder: data.settings.has_api_key ? t('flowCollector.keySet') : undefined })}
                </div>
                <div style={row}>
                  {field('router_endpoint', t('flowCollector.routerEndpoint'))}
                  {field('tunnel_address', t('flowCollector.tunnelAddress'))}
                  {field('ipfix_port', t('flowCollector.ipfixPort'), { inputMode: 'numeric' })}
                </div>
                <span style={hint}>{t('flowCollector.connectionHint')}</span>
                <div><button type="submit" style={styles.btnPrimary} disabled={busy}>{t('flowCollector.save')}</button></div>
              </form>

              {status && !status.ok && <p style={modalStyles.error} role="alert">{t('flowCollector.down', { reason: status.error })}</p>}
              {status?.ok && (
                <>
                  <p style={{ margin: 0 }}>
                    {t('flowCollector.up', { version: status.version })}{' '}
                    {status.wireguard?.enabled ? t('flowCollector.tunnelOn') : t('flowCollector.tunnelOff')}
                  </p>

                  <strong>{t('flowCollector.routers')}</strong>
                  {sources.length === 0 ? <p style={styles.msg}>{t('flowCollector.noRouters')}</p> : (
                    <table style={styles.table}>
                      <thead>
                        <tr>
                          <th style={styles.th}>{t('flowCollector.name')}</th>
                          <th style={styles.th}>{t('flowCollector.address')}</th>
                          <th style={styles.th}>{t('flowCollector.lastSeen')}</th>
                          <th style={styles.th}>{t('flowCollector.records')}</th>
                          <th style={styles.th}>{t('flowCollector.lost')}</th>
                          <th style={styles.th} />
                        </tr>
                      </thead>
                      <tbody>
                        {sources.map(s => (
                          <tr key={s.name}>
                            <td style={styles.td}>{s.name}</td>
                            <td style={{ ...styles.td, ...mono }}>{s.address}</td>
                            <td style={styles.td}>{s.lastSeen ? new Date(s.lastSeen).toLocaleString() : t('flowCollector.never')}</td>
                            <td style={styles.td}>{s.records ?? 0}</td>
                            <td style={{ ...styles.td, color: lostOf(s.name) ? 'var(--danger)' : undefined }}>{lostOf(s.name)}</td>
                            <td style={styles.td}><button type="button" style={styles.btnSecondary} disabled={busy} onClick={() => removeRouter(s.name)}>{t('flowCollector.remove')}</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                  {(status.unknown?.length ?? 0) > 0 && (
                    <p style={{ ...hint, margin: 0 }}>{t('flowCollector.unknown', { addresses: status.unknown!.map(u => u.address).join(', ') })}</p>
                  )}

                  {managed.length > 0 && (
                    <form onSubmit={connectManaged} style={{ display: 'grid', gap: 8 }}>
                      <strong>{t('flowCollector.connectTitle')}</strong>
                      <span style={hint}>{t('flowCollector.connectHint')}</span>
                      <div style={row}>
                        <label style={{ ...modalStyles.label, flex: '1 1 220px' }}>
                          {t('flowCollector.connectRouter')}
                          <select style={modalStyles.input} value={managedId} onChange={e => setManagedId(e.target.value)}>
                            <option value="">{t('flowCollector.connectChoose')}</option>
                            {managed.map(m => <option key={m.id} value={m.id}>{m.ip_address ? `${m.name} (${m.ip_address})` : m.name}</option>)}
                          </select>
                        </label>
                        <button type="submit" style={styles.btnPrimary} disabled={busy || !managedId}>{t('flowCollector.connect')}</button>
                      </div>
                      {connected && <span role="status" style={hint}>{t('flowCollector.connectDone', connected)}</span>}
                    </form>
                  )}

                  <form onSubmit={addRouter} style={{ display: 'grid', gap: 8 }}>
                    <strong>{t(managed.length > 0 ? 'flowCollector.addTitleManual' : 'flowCollector.addTitle')}</strong>
                    <span style={hint}>{t('flowCollector.addHint')}</span>
                    <div style={row}>
                      <label style={{ ...modalStyles.label, flex: '1 1 140px' }}>
                        {t('flowCollector.name')}
                        <input style={modalStyles.input} value={router.name} onChange={e => setRouter(r => ({ ...r, name: e.target.value }))} required />
                      </label>
                      <label style={{ ...modalStyles.label, flex: '1 1 140px' }}>
                        {t('flowCollector.address')}
                        <input style={{ ...modalStyles.input, ...mono }} value={router.address} onChange={e => setRouter(r => ({ ...r, address: e.target.value }))} required />
                      </label>
                      <button type="button" style={styles.btnSecondary} onClick={download} disabled={!router.address.trim()}>{t('flowCollector.download')}</button>
                    </div>
                    <label style={modalStyles.label}>
                      {t('flowCollector.publicKey')}
                      <input style={{ ...modalStyles.input, ...mono }} value={router.public_key} onChange={e => setRouter(r => ({ ...r, public_key: e.target.value }))} />
                    </label>
                    <div><button type="submit" style={styles.btnPrimary} disabled={busy}>{t('flowCollector.add')}</button></div>
                  </form>
                </>
              )}
            </>
          )}

        </div>
      </div>
    </div>
  );
}
