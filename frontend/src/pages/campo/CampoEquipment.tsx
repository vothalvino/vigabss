// =============================================================================
// Field mode (/campo/equipo) — scan a piece of equipment
// =============================================================================
// Read the label on a router, antenna or ONU with the phone camera (or type
// the code), see what it is and who holds it, and hand it to a client or take
// it back into stock. Reached from a visit (?trabajo=<id>) it offers that
// visit's client in one tap.
// =============================================================================

import { useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { ClientPicker } from '@/components/ClientPicker';
import { useCameraCode } from '@/components/useCameraCode';
import { Chip, errorText, mutedText, pageTitle, sectionTitle } from '../punto/puntoUi';
import {
  campoKeys, canHandOut, equipmentKeys, fetchJob, findAssetByCode, giveAsset, isConnectionError, isOut, takeBackAsset,
  type FieldAsset,
} from './campoApi';

export function assetHolder(asset: FieldAsset): string {
  return [asset.held_by_client_name, asset.held_by_device_name].filter(Boolean).join(' · ');
}

export function CampoEquipment() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const jobId = Number(params.get('trabajo'));
  const fromJob = Number.isInteger(jobId) && jobId > 0;
  const job = useQuery({ queryKey: campoKeys.job(jobId), queryFn: () => fetchJob(jobId), enabled: fromJob });
  const jobClient = job.data?.client_id ? { id: job.data.client_id, name: job.data.client_name ?? '' } : null;

  const [code, setCode] = useState('');
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [asset, setAsset] = useState<FieldAsset | null>(null);
  const [picked, setPicked] = useState<{ id: number; name: string } | null>(null);
  const [confirmBack, setConfirmBack] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canAssign = can(user, 'assets.assign');
  const target = jobClient ?? picked;

  function fail(err: unknown) {
    setError(isConnectionError(err) ? t('campo.notSaved') : (err as Error).message);
  }

  async function look(raw: string) {
    const value = raw.trim();
    if (!value) { setError(t('campo.equipment.codeRequired')); return; }
    setBusy(true); setError(''); setDone(''); setAsset(null); setConfirmBack(false);
    try {
      const found = await findAssetByCode(value);
      if (found) setAsset(found);
      else setError(t('campo.equipment.notFound', { code: value }));
    } catch (err) {
      setError(isConnectionError(err) ? t('campo.equipment.noConnection') : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const { supported } = useCameraCode({
    videoRef,
    active: camera,
    onCode: (raw) => { setCamera(false); setCode(raw); void look(raw); },
    onError: () => { setError(t('serialScan.cameraError')); setCamera(false); },
  });

  function refreshLists(clientIds: (number | null | undefined)[]) {
    for (const id of clientIds) if (id) void qc.invalidateQueries({ queryKey: equipmentKeys.client(id) });
  }

  async function give() {
    if (!asset || !target) return;
    setBusy(true); setError('');
    try {
      await giveAsset(asset, target.id, fromJob ? t('campo.equipment.jobNote', { id: jobId }) : '');
      refreshLists([target.id, asset.held_by_client_id]);
      setDone(t('campo.equipment.given', { asset: asset.name, client: target.name }));
      setAsset(null); setCode(''); setPicked(null);
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function takeBack() {
    if (!asset) return;
    setBusy(true); setError('');
    try {
      await takeBackAsset(asset.id);
      refreshLists([asset.held_by_client_id]);
      setDone(t('campo.equipment.takenBack', { asset: asset.name }));
      setAsset(null); setCode(''); setConfirmBack(false);
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  const holder = asset ? assetHolder(asset) : '';
  const alreadyThere = Boolean(asset && target && asset.held_by_client_id === target.id);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {fromJob && (
        <Link to={`/campo/trabajo/${jobId}`} className="punto-header-link" style={{ alignSelf: 'flex-start' }}>‹ {t('campo.equipment.backToJob')}</Link>
      )}
      <h1 style={{ ...pageTitle, margin: 0 }}>{t('campo.equipment.title')}</h1>
      {jobClient && <p style={mutedText}>{t('campo.equipment.forClient', { client: jobClient.name })}</p>}

      <form className="punto-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }} onSubmit={(e: FormEvent) => { e.preventDefault(); void look(code); }}>
        <label className="punto-field" style={{ margin: 0 }}>
          <span>{t('campo.equipment.code')}</span>
          <input value={code} maxLength={200} autoComplete="off" autoCapitalize="characters" spellCheck={false} onChange={e => setCode(e.target.value)} />
        </label>
        {camera && <video ref={videoRef} muted playsInline aria-label={t('serialScan.cameraLabel')} style={{ width: '100%', borderRadius: 8, background: '#000' }} />}
        {supported && (
          <button type="button" className="punto-btn-primary" onClick={() => { setError(''); setCamera(on => !on); }}>
            {camera ? t('serialScan.stop') : t('campo.equipment.scan')}
          </button>
        )}
        <button type="submit" className={supported ? 'punto-btn-secondary' : 'punto-btn-primary'} disabled={busy}>{t('campo.equipment.find')}</button>
        {!supported && <p style={mutedText}>{t('campo.equipment.noCamera')}</p>}
      </form>

      {done && <p role="status" className="punto-card" style={{ margin: 0, color: 'var(--success)' }}>{done}</p>}
      {error && <p role="alert" style={{ ...errorText, margin: 0 }}>{error}</p>}

      {asset && (
        <section className="punto-card" aria-labelledby="campo-asset-name" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
            <h2 id="campo-asset-name" style={{ ...sectionTitle, margin: 0, overflowWrap: 'anywhere' }}>{asset.name}</h2>
            <Chip tone={asset.lifecycle_status === 'in_stock' ? 'success' : isOut(asset) ? 'info' : 'warning'}>
              {t(`inventoryManagement.assetStatus.${asset.lifecycle_status}`, { defaultValue: asset.lifecycle_status })}
            </Chip>
          </div>
          <dl className="campo-facts">
            {asset.asset_tag && <><dt>{t('inventoryManagement.assets.fields.asset_tag')}</dt><dd>{asset.asset_tag}</dd></>}
            {asset.serial_number && <><dt>{t('inventoryManagement.assets.fields.serial_number')}</dt><dd>{asset.serial_number}</dd></>}
            {asset.category && <><dt>{t('inventoryManagement.assets.category')}</dt><dd>{t(`inventoryManagement.categories.${asset.category}`, { defaultValue: asset.category })}</dd></>}
            <dt>{t('inventoryManagement.assets.heldBy')}</dt><dd>{holder || t('campo.equipment.nobody')}</dd>
          </dl>

          {!canHandOut(asset) && <p style={mutedText}>{t('campo.equipment.unavailable')}</p>}
          {canAssign && canHandOut(asset) && (
            <>
              {!jobClient && (
                <ClientPicker
                  value={picked?.id ?? ''}
                  initialName={picked?.name}
                  required={false}
                  label={t('campo.equipment.client')}
                  onChange={(id, name) => setPicked(id ? { id, name } : null)}
                />
              )}
              {alreadyThere
                ? <p style={mutedText}>{t('campo.equipment.alreadyThere', { client: target?.name })}</p>
                : (
                  <button type="button" className="punto-btn-primary" disabled={busy || !target} onClick={() => { void give(); }}>
                    {target ? t('campo.equipment.giveTo', { client: target.name }) : t('campo.equipment.give')}
                  </button>
                )}
              {isOut(asset) && !confirmBack && (
                <button type="button" className="punto-btn-secondary" onClick={() => setConfirmBack(true)}>{t('campo.equipment.takeBack')}</button>
              )}
              {isOut(asset) && confirmBack && (
                <div className="campo-links">
                  <button type="button" className="punto-btn-danger" disabled={busy} onClick={() => { void takeBack(); }}>{t('campo.equipment.confirmTakeBack')}</button>
                  <button type="button" className="punto-btn-secondary" onClick={() => setConfirmBack(false)}>{t('common.cancel')}</button>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
