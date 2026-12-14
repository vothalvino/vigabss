// =============================================================================
// Field mode (/campo/trabajo/:id) — one visit
// =============================================================================
// What a technician needs at the door: who and where, a button to call and
// one to open the map, the description, and the two steps of the visit.
// Start marks it in progress; Complete closes it with the notes, and for an
// installation tied to a contract it asks for an acceptance reading (or an
// explicit waive with the reason), as the server requires. A new installation
// also shows its steps (documents, test and speed, activation); Complete stays
// off until the ones the server asks for are done.
// =============================================================================

import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { ErrorState, LoadingState } from '@/components/FetchStates';
import { telHref } from '../ruta/rutaApi';
import { Chip, errorText, mutedText, pageTitle, sectionTitle } from '../punto/puntoUi';
import {
  campoKeys, fetchInstall, fetchJob, installKeys, installReadyToComplete, isConnectionError, jobMapHref, jobPlace, patchJob,
  type FieldJob, type JobPatch,
} from './campoApi';
import { InstallSteps } from './CampoInstall';
import { MaterialsCard, PickupCard, ServiceEquipmentCard } from './CampoJobStock';
import { JobStatusChip, formatVisitTime } from './campoUi';
import { ClientEquipmentCard, JobPhotos } from './CampoJobExtras';

const numberOrNull = (value: string): number | null => {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

function CompleteForm({ job, busy, onSubmit, onCancel }: {
  job: FieldJob; busy: boolean; onSubmit: (body: JobPatch) => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const needsAcceptance = job.work_type === 'installation' && Boolean(job.contract_id);
  const [notes, setNotes] = useState(job.notes ?? '');
  const [signal, setSignal] = useState('');
  const [link, setLink] = useState('');
  const [rx, setRx] = useState('');
  const [waived, setWaived] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    const body: JobPatch = { status: 'completed' };
    if (notes.trim() !== (job.notes ?? '').trim()) body.notes = notes.trim();
    if (needsAcceptance) {
      const readings = { acceptance_signal_dbm: numberOrNull(signal), acceptance_link_mbps: numberOrNull(link), acceptance_rx_dbm: numberOrNull(rx) };
      const given = Object.entries(readings).filter(([, v]) => v !== null) as [keyof typeof readings, number][];
      if (given.length === 0 && !waived) { setError(t('campo.job.acceptance.needOne')); return; }
      if (waived && given.length === 0 && reason.trim() === '') { setError(t('campo.job.acceptance.needReason')); return; }
      for (const [key, value] of given) body[key] = value;
      if (waived && given.length === 0) body.acceptance_waived = true;
      if (reason.trim() !== '') body.acceptance_notes = reason.trim();
    }
    setError('');
    onSubmit(body);
  }

  return (
    <form className="punto-card" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }} aria-labelledby="campo-complete-title">
      <h2 id="campo-complete-title" style={{ ...sectionTitle, margin: 0 }}>{t('campo.job.completeTitle')}</h2>
      <label className="punto-field">
        <span>{t('campo.job.notes')}</span>
        <textarea rows={4} maxLength={5000} value={notes} onChange={e => setNotes(e.target.value)} />
      </label>
      {needsAcceptance && (
        <fieldset style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <legend style={{ ...sectionTitle, padding: 0 }}>{t('campo.job.acceptance.title')}</legend>
          <p style={mutedText}>{t('campo.job.acceptance.hint')}</p>
          <label className="punto-field">
            <span>{t('campo.job.acceptance.signal')}</span>
            <input type="number" inputMode="decimal" step="any" value={signal} onChange={e => setSignal(e.target.value)} />
          </label>
          <label className="punto-field">
            <span>{t('campo.job.acceptance.link')}</span>
            <input type="number" inputMode="decimal" step="any" min="0" value={link} onChange={e => setLink(e.target.value)} />
          </label>
          <label className="punto-field">
            <span>{t('campo.job.acceptance.rx')}</span>
            <input type="number" inputMode="decimal" step="any" value={rx} onChange={e => setRx(e.target.value)} />
          </label>
          <label className="punto-check">
            <input type="checkbox" checked={waived} onChange={e => setWaived(e.target.checked)} />
            <span>{t('campo.job.acceptance.waive')}</span>
          </label>
          <label className="punto-field">
            <span>{t('campo.job.acceptance.reason')}</span>
            <input value={reason} maxLength={500} onChange={e => setReason(e.target.value)} />
          </label>
        </fieldset>
      )}
      {error && <p role="alert" style={errorText}>{error}</p>}
      <button type="submit" className="punto-btn-primary" disabled={busy}>{t('campo.job.confirmComplete')}</button>
      <button type="button" className="punto-btn-secondary" onClick={onCancel}>{t('common.cancel')}</button>
    </form>
  );
}

export function CampoJob() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const id = Number(useParams().id);
  const job = useQuery({ queryKey: campoKeys.job(id), queryFn: () => fetchJob(id), enabled: Number.isInteger(id) && id > 0 });
  const install = useQuery({
    queryKey: installKeys.status(id),
    queryFn: () => fetchInstall(id),
    enabled: job.data?.work_type === 'installation',
    // While the test line is on or going off, its state changes by itself.
    refetchInterval: q => (q.state.data?.contract && q.state.data.contract.test_window !== 'closed' ? 30_000 : false),
  });
  const [completing, setCompleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const canUpdate = can(user, 'work_orders.update');

  async function save(body: JobPatch, done: string) {
    setBusy(true); setError(''); setSaved('');
    try {
      const updated = await patchJob(id, body);
      qc.setQueryData(campoKeys.job(id), (old: FieldJob | undefined) => ({ ...old, ...updated }));
      void qc.invalidateQueries({ queryKey: campoKeys.jobs });
      void qc.invalidateQueries({ queryKey: installKeys.status(id) });
      setCompleting(false);
      setSaved(done);
    } catch (err) {
      setError(isConnectionError(err) ? t('campo.notSaved') : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (job.isLoading) return <LoadingState />;
  if (job.isError || !job.data) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <ErrorState message={t('campo.job.loadError')} onRetry={() => { void job.refetch(); }} />
        <Link to="/campo" className="punto-btn-secondary">{t('campo.job.back')}</Link>
      </div>
    );
  }

  const data = job.data;
  const place = jobPlace(data);
  const map = jobMapHref(data);
  const who = data.client_name || data.site_name || data.device_name;
  const when = formatVisitTime(data.scheduled_at, i18n.language);
  const open = data.status === 'pending' || data.status === 'assigned';
  const steps = install.data?.applies ? install.data : null;
  const readyToComplete = !steps || installReadyToComplete(steps);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Link to="/campo" className="punto-header-link" style={{ alignSelf: 'flex-start' }}>‹ {t('campo.job.back')}</Link>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <h1 style={{ ...pageTitle, margin: 0, overflowWrap: 'anywhere' }}>{data.title}</h1>
        <JobStatusChip status={data.status} />
      </div>

      <section className="punto-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-label={t('campo.job.where')}>
        {who && (
          <p style={{ margin: 0, fontWeight: 700, overflowWrap: 'anywhere' }}>
            {data.client_id && data.client_name && can(user, 'clients.view')
              ? <Link to={`/campo/clientes/${data.client_id}`}>{who}</Link>
              : who}
          </p>
        )}
        {place.address && <p style={{ margin: 0, overflowWrap: 'anywhere' }}>{place.address}</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Chip>{t(`campo.workType.${data.work_type}`, { defaultValue: data.work_type })}</Chip>
          {(data.priority === 'high' || data.priority === 'critical') && <Chip tone="danger">{t(`campo.priority.${data.priority}`)}</Chip>}
          {when && <span style={mutedText}>{when}</span>}
        </div>
        {(data.client_phone || map) && (
          <div className="campo-links">
            {data.client_phone && <a className="punto-btn-secondary" href={telHref(data.client_phone)}>{t('campo.job.call', { phone: data.client_phone })}</a>}
            {map && <a className="punto-btn-secondary" href={map} target="_blank" rel="noopener noreferrer">{t('campo.job.map')}</a>}
          </div>
        )}
      </section>

      {data.description && (
        <section className="punto-card" aria-labelledby="campo-job-description">
          <h2 id="campo-job-description" style={sectionTitle}>{t('campo.job.description')}</h2>
          <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{data.description}</p>
        </section>
      )}
      {data.notes && !completing && (
        <section className="punto-card" aria-labelledby="campo-job-notes">
          <h2 id="campo-job-notes" style={sectionTitle}>{t('campo.job.notes')}</h2>
          <p style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{data.notes}</p>
        </section>
      )}

      {data.client_id && can(user, 'assets.view') && <ClientEquipmentCard clientId={data.client_id} jobId={data.id} />}
      {data.contract_id && data.work_type !== 'pickup' && can(user, 'cpe_devices.view') && <ServiceEquipmentCard job={data} />}
      {data.work_type === 'pickup' && <PickupCard job={data} />}
      {can(user, 'work_order_materials.view') && <MaterialsCard job={data} />}
      {can(user, 'work_order_attachments.view') && <JobPhotos job={data} />}

      {steps && <InstallSteps jobId={data.id} install={steps} />}

      {saved && <p role="status" className="punto-card" style={{ margin: 0, color: 'var(--success)' }}>{saved}</p>}
      {error && <p role="alert" style={{ ...errorText, margin: 0 }}>{error}</p>}

      {canUpdate && open && (
        <button type="button" className="punto-btn-primary" disabled={busy} onClick={() => { void save({ status: 'in_progress' }, t('campo.job.started')); }}>
          {t('campo.job.start')}
        </button>
      )}
      {canUpdate && data.status === 'in_progress' && !completing && (
        <>
          {!readyToComplete && <p style={mutedText}>{t('campo.steps.complete.notYet')}</p>}
          <button type="button" className="punto-btn-primary" disabled={!readyToComplete} onClick={() => { setSaved(''); setError(''); setCompleting(true); }}>
            {t('campo.job.complete')}
          </button>
        </>
      )}
      {canUpdate && data.status === 'in_progress' && completing && (
        <CompleteForm job={data} busy={busy} onCancel={() => setCompleting(false)} onSubmit={body => { void save(body, t('campo.job.completed')); }} />
      )}
    </div>
  );
}
