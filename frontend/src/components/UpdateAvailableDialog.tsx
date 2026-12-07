// =============================================================================
// VigaBSS — "a newer release is available" dialog
// =============================================================================
// Asks the INSTALL OPERATOR, once per page load (so at sign-in and whenever the
// app is opened fresh), whether to update now. It names releases, never
// commits: "0.1.0-alpha.63 is available, this server runs 0.1.0-alpha.62".
//
// Only the install operator is asked. A tenant admin cannot update the server,
// and the backend answers 404 for them anyway, so no request is made.
//
// "Later" lasts until the next page load: the answer is held in memory, not in
// storage. Nothing is shown when update checks are switched off.
// =============================================================================

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { apiFetch } from '@/api/apiFetch';
import { useMutation } from '@/api/useMutation';

interface SystemVersion {
  channel?: 'stable' | 'beta' | 'alpha' | 'main';
  release_version: string | null;
  latest_release?: string | null;
  update_available: boolean;
  check_enabled: boolean;
}

interface DeployState {
  request: { status: 'pending' | 'running' | 'succeeded' | 'failed' } | null;
  agent_alive: boolean;
}

const API_BASE = '/api/v1';

const inFlight = (status: string | undefined) => status === 'pending' || status === 'running';

export function UpdateAvailableDialog() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [closed, setClosed] = useState(false);
  // True from the moment this dialog asked for the update, so an older
  // finished or failed update is not mistaken for this one.
  const [started, setStarted] = useState(false);
  // True once the server reported an update queued or running.
  const [seenRunning, setSeenRunning] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);

  const isInstallOperator = user?.is_install_operator === true;

  const { data } = useQuery<SystemVersion>({
    // Settings' Version tab shares this queryKey AND this unwrapped shape.
    queryKey: ['system-version'],
    queryFn: () => apiFetch<{ data: SystemVersion }>(`${API_BASE}/system/version`).then((r) => r.data),
    enabled: isInstallOperator && !closed,
    staleTime: 60 * 60 * 1000,
    retry: false,
  });

  const open = isInstallOperator && !closed && data?.update_available === true;

  const { data: deployData } = useQuery({
    queryKey: ['system-deploy'],
    queryFn: () => apiFetch<{ data: DeployState }>(`${API_BASE}/system/deploy`),
    enabled: open,
    retry: false,
    // The server restarts during the update, so requests fail for a while.
    // Keep asking until it answers again. An update that is already under way
    // (this page was reloaded, or someone else started it) is followed too.
    refetchInterval: (q) => (started || inFlight(q.state.data?.data?.request?.status) ? 5000 : false),
  });

  const deployMutation = useMutation({
    mutationFn: () => apiFetch(`${API_BASE}/system/deploy`, { method: 'POST' }),
    onSuccess: () => { setStartError(null); setSeenRunning(false); setStarted(true); qc.invalidateQueries({ queryKey: ['system-deploy'] }); },
    onError: (e: Error) => setStartError(e.message),
  });

  const dep = deployData?.data;
  const status = dep?.request?.status;
  const running = inFlight(status);
  useEffect(() => { if (running) setSeenRunning(true); }, [running]);

  // "Succeeded" and "failed" count only after this update was seen under way.
  // The answer held when Update now is clicked is the PREVIOUS update's, and
  // acting on it reloaded the page at once and offered the update again.
  const done = seenRunning && status === 'succeeded';
  const failed = seenRunning && status === 'failed';
  const updating = deployMutation.isPending || running || done || (started && !seenRunning);

  // The new version is in place: load it.
  useEffect(() => {
    if (done) window.location.reload();
  }, [done]);

  useEffect(() => { if (open) primary.current?.focus(); }, [open, dep?.agent_alive]);
  useEffect(() => {
    if (!open || updating) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setClosed(true); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, updating]);

  if (!open || !data) return null;

  const clean = (v: string | null | undefined) => (v ? v.replace(/^v/, '') : null);
  const latest = clean(data.latest_release);
  const runningVersion = clean(data.release_version);

  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-labelledby="update-available-title">
      <div style={box}>
        <h3 id="update-available-title" style={{ margin: '0 0 8px' }}>
          {latest ? t('updateDialog.title', { latest }) : t('updateDialog.titleUnreleased')}
        </h3>
        {runningVersion && (
          <p style={para}>{t('updateDialog.running', { running: runningVersion })}</p>
        )}
        {updating ? (
          <p style={para} role="status">{t('updateDialog.updating')}</p>
        ) : (
          <p style={para}>{t('updateDialog.body')}</p>
        )}
        {dep && !dep.agent_alive && !started && (
          <p style={para}>{t('updateDialog.agentMissing')}</p>
        )}
        {failed && <p style={{ ...para, color: 'var(--danger)' }} role="alert">{t('updateDialog.failed')}</p>}
        {startError && <p style={{ ...para, color: 'var(--danger)' }} role="alert">{startError}</p>}
        {!updating && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setClosed(true)}>{t('updateDialog.later')}</button>
            {(failed || (dep && !dep.agent_alive)) && (
              <Link className="btn" to="/settings?tab=version" onClick={() => setClosed(true)}>{t('updateDialog.details')}</Link>
            )}
            {dep?.agent_alive && (
              <button type="button" className="btn btn-primary" ref={primary} onClick={() => deployMutation.mutate()}>
                {failed ? t('updateDialog.retry') : t('updateDialog.updateNow')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const overlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16,
};
const box: React.CSSProperties = {
  background: 'var(--bg-card, #fff)', color: 'var(--text-primary, #111827)', borderRadius: 10, padding: 20, maxWidth: 460, width: '100%',
  boxShadow: '0 10px 30px rgba(0,0,0,0.25)',
};
const para: React.CSSProperties = { margin: '0 0 12px', color: 'var(--text-secondary)' };
