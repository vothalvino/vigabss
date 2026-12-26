// =============================================================================
// Field mode — the equipment and the photos of one visit
// =============================================================================

import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiUrl } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { errorText, mutedText, sectionTitle } from '../punto/puntoUi';
import {
  equipmentKeys, fetchAttachments, fetchClientAssets, isConnectionError, takeBackAsset, uploadAttachment, type FieldJob,
} from './campoApi';
import { formatMoment } from './campoUi';

/** What a client holds, with a way to take a piece back and, from a visit, to scan another in. */
export function ClientEquipmentCard({ clientId, jobId }: { clientId: number; jobId?: number }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canAssign = can(user, 'assets.assign');
  const canScan = can(user, 'assets.scan');
  const assets = useQuery({ queryKey: equipmentKeys.client(clientId), queryFn: () => fetchClientAssets(clientId), enabled: clientId > 0 });
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function takeBack(id: number) {
    setBusy(true); setError('');
    try {
      await takeBackAsset(id);
      setAsking(null);
      await qc.invalidateQueries({ queryKey: equipmentKeys.client(clientId) });
    } catch (err) {
      setError(isConnectionError(err) ? t('campo.notSaved') : (err as Error).message);
    } finally { setBusy(false); }
  }

  return (
    <section className="punto-card" aria-labelledby="campo-job-equipment" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 id="campo-job-equipment" style={{ ...sectionTitle, margin: 0 }}>{t('campo.jobEquipment.title')}</h2>
      {assets.isError && <p style={mutedText}>{t('campo.jobEquipment.loadError')}</p>}
      {assets.data && assets.data.length === 0 && <p style={mutedText}>{t('campo.jobEquipment.none')}</p>}
      {assets.data && assets.data.length > 0 && (
        <ul className="punto-list">
          {assets.data.map(asset => (
            <li key={asset.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ overflowWrap: 'anywhere' }}>
                <strong>{asset.name}</strong>
                <span style={{ ...mutedText, display: 'block' }}>{[asset.asset_tag, asset.serial_number].filter(Boolean).join(' · ')}</span>
              </span>
              {canAssign && asking !== asset.id && (
                <button type="button" className="punto-btn-secondary" onClick={() => { setError(''); setAsking(asset.id); }} aria-label={t('campo.jobEquipment.takeBackNamed', { name: asset.name })}>
                  {t('campo.equipment.takeBack')}
                </button>
              )}
              {canAssign && asking === asset.id && (
                <span className="campo-links">
                  <button type="button" className="punto-btn-danger" disabled={busy} onClick={() => { void takeBack(asset.id); }}>{t('campo.equipment.confirmTakeBack')}</button>
                  <button type="button" className="punto-btn-secondary" onClick={() => setAsking(null)}>{t('common.cancel')}</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" style={{ ...errorText, margin: 0 }}>{error}</p>}
      {canScan && jobId && <Link to={`/campo/equipo?trabajo=${jobId}`} className="punto-btn-secondary">{t('campo.jobEquipment.scan')}</Link>}
    </section>
  );
}

/** The photos attached to the visit, and a button that opens the camera to add one. */
export function JobPhotos({ job }: { job: FieldJob }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canAdd = can(user, 'work_order_attachments.create');
  const files = useQuery({ queryKey: equipmentKeys.attachments(job.id), queryFn: () => fetchAttachments(job.id) });
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function add(file: File | undefined) {
    if (!file) return;
    setBusy(true); setError('');
    try {
      await uploadAttachment(job.id, file);
      await qc.invalidateQueries({ queryKey: equipmentKeys.attachments(job.id) });
    } catch (err) {
      setError(isConnectionError(err) ? t('campo.notSaved') : (err as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <section className="punto-card" aria-labelledby="campo-job-photos" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <h2 id="campo-job-photos" style={{ ...sectionTitle, margin: 0 }}>{t('campo.photos.title')}</h2>
      {files.isError && <p style={mutedText}>{t('campo.photos.loadError')}</p>}
      {files.data && files.data.length === 0 && <p style={mutedText}>{t('campo.photos.none')}</p>}
      {files.data && files.data.length > 0 && (
        <ul className="punto-list">
          {files.data.map(file => (
            <li key={file.id} style={{ overflowWrap: 'anywhere' }}>
              <a href={apiUrl(`/work-orders/${job.id}/attachments/${file.id}/download`)} target="_blank" rel="noreferrer">{file.original_filename}</a>
              <span style={{ ...mutedText, display: 'block' }}>{formatMoment(file.created_at, i18n.language)}</span>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" style={{ ...errorText, margin: 0 }}>{error}</p>}
      {canAdd && (
        <>
          <input
            ref={input} type="file" accept="image/*" capture="environment" hidden
            aria-label={t('campo.photos.add')}
            onChange={e => { void add(e.target.files?.[0]); }}
          />
          <button type="button" className="punto-btn-secondary" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? t('campo.photos.sending') : t('campo.photos.add')}
          </button>
        </>
      )}
    </section>
  );
}
