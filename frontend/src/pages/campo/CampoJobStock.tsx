// =============================================================================
// Field mode — stock on a visit
// =============================================================================
// Three things a technician records about stock at the door:
//   - the router or ONU installed on the service, found by the serial on its
//     label and installed as rented (stays ours) or sold (invoiced);
//   - the materials used (cable, connectors);
//   - on a pickup visit, what happened to each rented unit collected.
// Each uses the request the full site already uses; the server checks them.
// =============================================================================

import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useCameraCode } from '@/components/useCameraCode';
import { errorText, mutedText, sectionTitle } from '../punto/puntoUi';
import {
  addMaterial, campoKeys, fetchContractUnits, fetchMaterials, fetchPickupUnits, findStockUnit, installUnit,
  isConnectionError, resolvePickupUnit, stockKeys, type FieldJob, type StockUnit,
} from './campoApi';

const card = { display: 'flex', flexDirection: 'column', gap: 10 } as const;

function useSaver() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(action: () => Promise<void>): Promise<boolean> {
    setBusy(true); setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(isConnectionError(err) ? t('campo.notSaved') : (err as Error).message);
      return false;
    } finally { setBusy(false); }
  }
  return { busy, error, setError, save };
}

function UnitLine({ unit }: { unit: StockUnit }) {
  const { t } = useTranslation();
  return (
    <span style={{ overflowWrap: 'anywhere' }}>
      <strong>{unit.item_name || t('campo.stock.unnamed')}</strong>
      <span style={{ ...mutedText, display: 'block' }}>
        {[unit.serial_number, unit.ownership ? t(`campo.stock.ownership.${unit.ownership}`) : ''].filter(Boolean).join(' · ')}
      </span>
    </span>
  );
}

/** What is installed on the service of this visit, and installing one more by its serial. */
export function ServiceEquipmentCard({ job }: { job: FieldJob }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const contractId = job.contract_id ?? 0;
  const canInstall = can(user, 'cpe_inventory.manage') && job.status !== 'completed' && job.status !== 'cancelled';
  const units = useQuery({ queryKey: stockKeys.contract(contractId), queryFn: () => fetchContractUnits(contractId), enabled: contractId > 0 });
  const [serial, setSerial] = useState('');
  const [found, setFound] = useState<StockUnit | null>(null);
  const [ownership, setOwnership] = useState<'rented' | 'sold'>('rented');
  const { busy, error, setError, save } = useSaver();

  const [camera, setCamera] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  async function look(raw: string) {
    const code = raw.trim();
    if (code === '') return;
    setFound(null);
    await save(async () => {
      const unit = await findStockUnit(code);
      if (!unit) { setError(t('campo.stock.notInStock', { serial: code })); return; }
      setFound(unit);
    });
  }

  const { supported } = useCameraCode({
    videoRef,
    active: camera,
    onCode: (raw) => { setCamera(false); setSerial(raw.trim()); void look(raw); },
    onError: () => { setError(t('serialScan.cameraError')); setCamera(false); },
  });

  async function install() {
    if (!found) return;
    const done = await save(() => installUnit(job, found.id, ownership));
    if (!done) return;
    setFound(null); setSerial(''); setOwnership('rented');
    await qc.invalidateQueries({ queryKey: stockKeys.contract(contractId) });
  }

  return (
    <section className="punto-card" aria-labelledby="campo-service-equipment" style={card}>
      <h2 id="campo-service-equipment" style={{ ...sectionTitle, margin: 0 }}>{t('campo.stock.serviceTitle')}</h2>
      {units.isError && <p style={mutedText}>{t('campo.stock.loadError')}</p>}
      {units.data && units.data.length === 0 && <p style={mutedText}>{t('campo.stock.noneInstalled')}</p>}
      {units.data && units.data.length > 0 && (
        <ul className="punto-list">{units.data.map(unit => <li key={unit.id}><UnitLine unit={unit} /></li>)}</ul>
      )}
      {canInstall && (
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); void look(serial); }} style={card}>
          <label className="punto-field">
            <span>{t('campo.stock.serial')}</span>
            <input value={serial} maxLength={64} autoCapitalize="characters" autoCorrect="off" onChange={e => { setSerial(e.target.value); setFound(null); }} />
          </label>
          {camera && <video ref={videoRef} muted playsInline aria-label={t('serialScan.cameraLabel')} style={{ width: '100%', borderRadius: 8, background: '#000' }} />}
          {supported && !found && (
            <button type="button" className="punto-btn-secondary" onClick={() => { setError(''); setCamera(on => !on); }}>
              {camera ? t('serialScan.stop') : t('campo.stock.scan')}
            </button>
          )}
          {!found && <button type="submit" className="punto-btn-secondary" disabled={busy || serial.trim() === ''}>{t('campo.stock.find')}</button>}
        </form>
      )}
      {found && (
        <div style={card}>
          <UnitLine unit={found} />
          <fieldset style={{ border: 'none', padding: 0, margin: 0, ...card }}>
            <legend style={{ ...mutedText, padding: 0 }}>{t('campo.stock.how')}</legend>
            <label className="punto-check">
              <input type="radio" name="campo-ownership" checked={ownership === 'rented'} onChange={() => setOwnership('rented')} />
              <span>{t('campo.stock.rented')}</span>
            </label>
            <label className="punto-check">
              <input type="radio" name="campo-ownership" checked={ownership === 'sold'} onChange={() => setOwnership('sold')} />
              <span>{t('campo.stock.sold')}</span>
            </label>
          </fieldset>
          <button type="button" className="punto-btn-primary" disabled={busy} onClick={() => { void install(); }}>{t('campo.stock.install')}</button>
        </div>
      )}
      {error && <p role="alert" style={errorText}>{error}</p>}
    </section>
  );
}

/** Cable, connectors and the like used on this visit. */
export function MaterialsCard({ job }: { job: FieldJob }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canAdd = can(user, 'work_order_materials.create') && job.status !== 'cancelled';
  const materials = useQuery({ queryKey: stockKeys.materials(job.id), queryFn: () => fetchMaterials(job.id) });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState('');
  const { busy, error, setError, save } = useSaver();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const amount = Number(quantity);
    if (name.trim() === '' || !Number.isFinite(amount) || amount <= 0) { setError(t('campo.materials.needNameAndQuantity')); return; }
    const done = await save(() => addMaterial(job.id, { item_name: name.trim(), quantity: amount, ...(unit.trim() ? { unit: unit.trim() } : {}) }));
    if (!done) return;
    setName(''); setQuantity('1'); setUnit(''); setAdding(false);
    await qc.invalidateQueries({ queryKey: stockKeys.materials(job.id) });
  }

  return (
    <section className="punto-card" aria-labelledby="campo-materials" style={card}>
      <h2 id="campo-materials" style={{ ...sectionTitle, margin: 0 }}>{t('campo.materials.title')}</h2>
      {materials.isError && <p style={mutedText}>{t('campo.materials.loadError')}</p>}
      {materials.data && materials.data.length === 0 && <p style={mutedText}>{t('campo.materials.none')}</p>}
      {materials.data && materials.data.length > 0 && (
        <ul className="punto-list">
          {materials.data.map(m => (
            <li key={m.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ overflowWrap: 'anywhere' }}>{m.item_name}</span>
              <span style={{ whiteSpace: 'nowrap' }}>{[Number(m.quantity), m.unit].filter(v => v !== null && v !== '').join(' ')}</span>
            </li>
          ))}
        </ul>
      )}
      {canAdd && !adding && <button type="button" className="punto-btn-secondary" onClick={() => { setError(''); setAdding(true); }}>{t('campo.materials.add')}</button>}
      {canAdd && adding && (
        <form onSubmit={e => { void submit(e); }} style={card}>
          <label className="punto-field">
            <span>{t('campo.materials.name')}</span>
            <input value={name} maxLength={255} onChange={e => setName(e.target.value)} />
          </label>
          <label className="punto-field">
            <span>{t('campo.materials.quantity')}</span>
            <input type="number" inputMode="decimal" step="any" min="0" value={quantity} onChange={e => setQuantity(e.target.value)} />
          </label>
          <label className="punto-field">
            <span>{t('campo.materials.unit')}</span>
            <input value={unit} maxLength={50} onChange={e => setUnit(e.target.value)} />
          </label>
          <button type="submit" className="punto-btn-primary" disabled={busy}>{t('campo.materials.save')}</button>
          <button type="button" className="punto-btn-secondary" onClick={() => setAdding(false)}>{t('common.cancel')}</button>
        </form>
      )}
      {error && <p role="alert" style={errorText}>{error}</p>}
    </section>
  );
}

/** A pickup visit: each rented unit to collect, and what happened to it. */
export function PickupCard({ job }: { job: FieldJob }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const canResolve = can(user, 'work_orders.update') && job.status !== 'completed' && job.status !== 'cancelled';
  const units = useQuery({ queryKey: stockKeys.pickup(job.id), queryFn: () => fetchPickupUnits(job.id) });
  const { busy, error, save } = useSaver();

  async function resolve(unitId: number, disposition: 'returned' | 'rma') {
    await save(() => resolvePickupUnit(job.id, unitId, disposition));
    // The visit completes by itself once the last unit is resolved.
    await Promise.all([
      qc.invalidateQueries({ queryKey: stockKeys.pickup(job.id) }),
      qc.invalidateQueries({ queryKey: campoKeys.job(job.id) }),
      qc.invalidateQueries({ queryKey: campoKeys.jobs }),
    ]);
  }

  return (
    <section className="punto-card" aria-labelledby="campo-pickup" style={card}>
      <h2 id="campo-pickup" style={{ ...sectionTitle, margin: 0 }}>{t('campo.pickup.title')}</h2>
      {units.isError && <p style={mutedText}>{t('campo.pickup.loadError')}</p>}
      {units.data && units.data.length === 0 && <p style={mutedText}>{t('campo.pickup.none')}</p>}
      {units.data && units.data.length > 0 && (
        <>
          <p style={mutedText}>{t('campo.pickup.hint')}</p>
          <ul className="punto-list">
            {units.data.map(unit => (
              <li key={unit.id} style={card}>
                <UnitLine unit={unit} />
                {canResolve && (
                  <span className="campo-links">
                    <button type="button" className="punto-btn-secondary" disabled={busy} onClick={() => { void resolve(unit.id, 'returned'); }}
                      aria-label={t('campo.pickup.returnedNamed', { serial: unit.serial_number })}>
                      {t('campo.pickup.returned')}
                    </button>
                    <button type="button" className="punto-btn-secondary" disabled={busy} onClick={() => { void resolve(unit.id, 'rma'); }}
                      aria-label={t('campo.pickup.faultyNamed', { serial: unit.serial_number })}>
                      {t('campo.pickup.faulty')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p role="alert" style={errorText}>{error}</p>}
    </section>
  );
}
