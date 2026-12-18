// =============================================================================
// Field mode — the steps of a new installation
// =============================================================================
// A new installation is not finished by "Complete job" alone. Before the
// service can be turned on for good, the client signs the documents, the line
// is tested and its speed recorded, the visit is completed with a reading, and
// then the service is activated. This card shows those steps in order with
// what is done and what is left, and holds the forms for the ones field mode
// did not have: signing, the test line and the speed test, and activation.
//
// It decides nothing itself: GET /work-orders/:id/installation reports the
// state and every step is enforced by the server where it is saved.
// =============================================================================

import { useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SignDocumentModal } from '@/components/SignDocumentModal';
import { ManualSpeedNote, ManualSpeedTest } from '@/components/ManualSpeedTest';
import { Chip, errorText, mutedText, sectionTitle } from '../punto/puntoUi';
import {
  activateService, campoKeys, installKeys, isConnectionError, saveSpeedTest, switchTestLine,
  type InstallStatus,
} from './campoApi';

type StepState = 'done' | 'todo' | 'waiting';

/** Signed on arrival, before the job starts. Every other document is signed once it has. */
const ARRIVAL_DOCUMENT = 'installation_authorization';

function Step({ number, title, state, children }: { number: number; title: string; state: StepState; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <li style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 0', borderTop: '1px solid var(--border-color)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <strong style={{ overflowWrap: 'anywhere' }}>{number}. {title}</strong>
        <Chip tone={state === 'done' ? 'success' : state === 'todo' ? 'warning' : 'neutral'}>{t(`campo.steps.state.${state}`)}</Chip>
      </div>
      {children}
    </li>
  );
}

const positive = (value: string): number | null => {
  const n = Number(value);
  return value.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

function SpeedForm({ busy, withTestLine, onSave }: {
  busy: boolean; withTestLine: boolean; onSave: (m: { download_mbps: number; upload_mbps: number; latency_ms?: number }) => void;
}) {
  const { t } = useTranslation();
  const [down, setDown] = useState('');
  const [up, setUp] = useState('');
  const [latency, setLatency] = useState('');
  const [error, setError] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    const download = positive(down);
    const upload = positive(up);
    if (download === null || upload === null) { setError(t('campo.steps.test.needBoth')); return; }
    const ms = positive(latency);
    setError('');
    onSave({ download_mbps: download, upload_mbps: upload, ...(ms !== null ? { latency_ms: ms } : {}) });
  }

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <label className="punto-field">
        <span>{t('campo.steps.test.download')}</span>
        <input type="number" inputMode="decimal" step="any" min="0" value={down} onChange={e => setDown(e.target.value)} />
      </label>
      <label className="punto-field">
        <span>{t('campo.steps.test.upload')}</span>
        <input type="number" inputMode="decimal" step="any" min="0" value={up} onChange={e => setUp(e.target.value)} />
      </label>
      <label className="punto-field">
        <span>{t('campo.steps.test.latency')}</span>
        <input type="number" inputMode="decimal" step="any" min="0" value={latency} onChange={e => setLatency(e.target.value)} />
      </label>
      {error && <p role="alert" style={errorText}>{error}</p>}
      <button type="submit" className="punto-btn-primary" disabled={busy}>
        {t(withTestLine ? 'campo.steps.test.saveAndOff' : 'campo.steps.test.save')}
      </button>
    </form>
  );
}

/**
 * The charge the office agreed on the order is invoiced as it is by whoever
 * activates. Only someone who may create invoices can change or skip it.
 */
function ActivateForm({ busy, canInvoice, agreedFee, onActivate }: {
  busy: boolean; canInvoice: boolean; agreedFee: number | null; onActivate: (fee: number | null) => void;
}) {
  const { t } = useTranslation();
  const [charge, setCharge] = useState(agreedFee !== null);
  const [fee, setFee] = useState(agreedFee !== null ? String(agreedFee) : '');
  const [error, setError] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!canInvoice) { setError(''); onActivate(agreedFee); return; }
    if (!charge) { setError(''); onActivate(null); return; }
    const amount = positive(fee);
    if (amount === null) { setError(t('campo.steps.activate.needFee')); return; }
    setError('');
    onActivate(amount);
  }

  return (
    <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {canInvoice && (
        <>
          <label className="punto-check">
            <input type="checkbox" checked={charge} onChange={e => setCharge(e.target.checked)} />
            <span>{t('campo.steps.activate.charge')}</span>
          </label>
          {charge && (
            <label className="punto-field">
              <span>{t('campo.steps.activate.fee')}</span>
              <input type="number" inputMode="decimal" step="0.01" min="0" value={fee} onChange={e => setFee(e.target.value)} />
            </label>
          )}
        </>
      )}
      {!canInvoice && agreedFee === null && <p style={mutedText}>{t('campo.steps.activate.noInvoice')}</p>}
      {!canInvoice && agreedFee !== null && <p style={{ margin: 0 }}>{t('campo.steps.activate.agreed', { amount: agreedFee.toFixed(2) })}</p>}
      {error && <p role="alert" style={errorText}>{error}</p>}
      <button type="submit" className="punto-btn-primary" disabled={busy}>{t('campo.steps.activate.confirm')}</button>
    </form>
  );
}

export function InstallSteps({ jobId, install }: { jobId: number; install: InstallStatus }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signing, setSigning] = useState<number | null>(null);

  const order = install.service_order;
  const contract = install.contract;
  const visit = install.work_order;
  const can = install.can;
  if (!install.applies || !order || !contract || !visit || !can) return null;

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: installKeys.status(jobId) });
    void qc.invalidateQueries({ queryKey: campoKeys.job(jobId) });
    void qc.invalidateQueries({ queryKey: campoKeys.jobs });
  };

  async function run(action: () => Promise<void>) {
    setBusy(true); setError('');
    try {
      await action();
    } catch (err) {
      setError(isConnectionError(err) ? t('campo.notSaved') : (err as Error).message);
    } finally {
      setBusy(false);
      refresh();
    }
  }

  const documents = install.documents ?? [];
  const pending = documents.filter(d => d.status === 'pending');
  const documentsDone = pending.length === 0 && !install.blocked?.complete;
  const started = visit.status === 'in_progress' || visit.status === 'completed';
  const completed = visit.status === 'completed';
  const activated = order.status === 'done';
  const tested = Boolean(install.speed_test) && contract.test_window === 'closed';
  const systemLine = contract.line === 'system';
  const until = contract.test_window_expires_at
    ? new Date(contract.test_window_expires_at).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
    : '';

  return (
    <section className="punto-card" aria-labelledby="campo-install-title">
      <h2 id="campo-install-title" style={sectionTitle}>{t('campo.steps.title')}</h2>
      <p style={mutedText}>{t('campo.steps.hint')}</p>
      {error && <p role="alert" style={{ ...errorText, marginTop: 8 }}>{error}</p>}
      <ol style={{ listStyle: 'none', margin: '10px 0 0', padding: 0 }}>
        <Step number={1} title={t('campo.steps.start.title')} state={started ? 'done' : 'todo'}>
          {!started && install.blocked?.start && <p style={mutedText}>{t('campo.steps.start.blocked')}</p>}
        </Step>

        <Step number={2} title={t('campo.steps.documents.title')} state={documentsDone ? 'done' : 'todo'}>
          {install.documents === null && <p style={mutedText}>{t('campo.steps.documents.hidden')}</p>}
          {documents.length > 0 && (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {documents.map(doc => (
                <li key={doc.id} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ overflowWrap: 'anywhere' }}>{doc.title}</span>
                  {doc.status === 'signed' && <span style={mutedText}>{t('campo.steps.documents.signedBy', { name: doc.signer_name ?? '' })}</span>}
                  {doc.status === 'pending' && can.sign && !started && doc.template_type !== ARRIVAL_DOCUMENT && (
                    <span style={mutedText}>{t('campo.steps.documents.afterStart')}</span>
                  )}
                  {doc.status === 'pending' && can.sign && (started || doc.template_type === ARRIVAL_DOCUMENT) && (
                    <button type="button" className="punto-btn-secondary" onClick={() => setSigning(doc.id)}>{t('campo.steps.documents.sign')}</button>
                  )}
                  {doc.status === 'pending' && !can.sign && <span style={mutedText}>{t('campo.steps.documents.cannotSign')}</span>}
                  {doc.status !== 'signed' && doc.status !== 'pending' && <span style={mutedText}>{doc.status}</span>}
                </li>
              ))}
            </ul>
          )}
          {pending.length === 0 && install.blocked?.complete && <p role="alert" style={errorText}>{install.blocked.complete}</p>}
        </Step>

        <Step number={3} title={t('campo.steps.test.title')} state={tested ? 'done' : 'todo'}>
          {install.speed_test && (
            <p style={{ margin: 0 }}>
              {t('campo.steps.test.result', { down: Number(install.speed_test.download_mbps), up: Number(install.speed_test.upload_mbps) })}
            </p>
          )}
          <ManualSpeedNote entryMethod={install.speed_test?.entry_method} reviewStatus={install.speed_test?.review_status} />
          {!completed && !can.test && !tested && <p style={mutedText}>{t('campo.steps.test.notYours')}</p>}
          {!completed && can.test && systemLine && contract.test_window === 'closed' && !install.speed_test && (
            <>
              <p style={mutedText}>{t('campo.steps.test.lineOff')}</p>
              <button type="button" className="punto-btn-secondary" disabled={busy} onClick={() => { void run(() => switchTestLine(jobId, 'start')); }}>
                {t('campo.steps.test.turnOn')}
              </button>
              <ManualSpeedTest field workOrderId={jobId} onSaved={refresh} />
            </>
          )}
          {!completed && can.test && systemLine && contract.test_window === 'open' && (
            <>
              <p style={{ margin: 0, color: 'var(--success)' }}>{t('campo.steps.test.lineOn', { time: until })}</p>
              <SpeedForm busy={busy} withTestLine onSave={m => { void run(() => saveSpeedTest(jobId, true, m)); }} />
              <button type="button" className="punto-btn-secondary" disabled={busy} onClick={() => { void run(() => switchTestLine(jobId, 'end')); }}>
                {t('campo.steps.test.turnOff')}
              </button>
            </>
          )}
          {!completed && systemLine && contract.test_window === 'closing' && (
            <>
              <p style={mutedText}>{t('campo.steps.test.closing')}</p>
              <button type="button" className="punto-btn-secondary" disabled={busy} onClick={() => { void run(() => switchTestLine(jobId, 'end')); }}>
                {t('campo.steps.test.retryOff')}
              </button>
            </>
          )}
          {!completed && can.test && !systemLine && !install.speed_test && (
            <>
              <p style={mutedText}>{t('campo.steps.test.manualLine')}</p>
              <SpeedForm busy={busy} withTestLine={false} onSave={m => { void run(() => saveSpeedTest(jobId, false, m)); }} />
            </>
          )}
        </Step>

        <Step number={4} title={t('campo.steps.complete.title')} state={completed ? 'done' : 'todo'}>
          {!completed && <p style={mutedText}>{t('campo.steps.complete.hint')}</p>}
        </Step>

        <Step number={5} title={t('campo.steps.activate.title')} state={activated ? 'done' : completed && can.activate ? 'todo' : 'waiting'}>
          {activated && <p style={{ margin: 0, color: 'var(--success)' }}>{t('campo.steps.activate.done')}</p>}
          {!activated && !can.activate && <p style={mutedText}>{t('campo.steps.activate.office')}</p>}
          {!activated && can.activate && !completed && <p style={mutedText}>{t('campo.steps.activate.afterComplete')}</p>}
          {!activated && can.activate && completed && (
            <ActivateForm busy={busy} canInvoice={can.invoice} agreedFee={order.installation_fee ?? null} onActivate={fee => { void run(() => activateService(order.id, fee)); }} />
          )}
        </Step>
      </ol>
      {signing !== null && <SignDocumentModal docId={signing} onClose={() => setSigning(null)} onSigned={refresh} />}
    </section>
  );
}
