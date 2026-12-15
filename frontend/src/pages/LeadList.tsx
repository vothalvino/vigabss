// =============================================================================
// VigaBSS 5.0 — Lead List (prospect pipeline) — §1.2
// =============================================================================
// CRUD for sales leads plus pipeline-stage summary and lead → client conversion.
// =============================================================================

import { ListSearch } from '@/components/ListSearch';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { Pagination } from '@/components/Pagination';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import {
  extractApiError,
  overlay,
  modalBox,
  errorBox,
  labelStyle,
  inputStyle,
  submitBtn,
  cancelBtn,
  twoCol,
  threeCol,
} from '@/components/ClientFormModal';
import { queryKeys } from '@/api/queryKeys';
import { ClientTypePicker } from '@/components/ClientTypePicker';
import { FormSection } from '@/components/FormSection';
import { clientTypeName, isHousehold, mayHaveCurp } from '@/lib/clientTypes';
import { ResellerListNotice, resellersOnly, useResellerOptions } from './resellers/resellerOptions';

interface Lead {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  client_type?: string | null;
  source: string;
  status: string;
  estimated_value: number | null;
  assigned_to: number | null;
  converted_client_id: number | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip_code: string | null;
  latitude: number | null;
  longitude: number | null;
  desired_plan_id: number | null;
  rfc: string | null;
  curp: string | null;
  razon_social: string | null;
  regimen_fiscal: string | null;
  codigo_postal_fiscal: string | null;
  /** The reseller that captured the lead in the reseller app, if any. */
  reseller_id?: number | null;
  reseller_name?: string | null;
  created_at: string;
}

interface LeadsResponse {
  data: Lead[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface LeadFormBody {
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  client_type: string;
  source: string;
  status: string;
  estimated_value?: number;
  address?: string;
  city?: string;
  state?: string;
  zip_code?: string;
  latitude?: number;
  longitude?: number;
  desired_plan_id?: number;
  rfc?: string;
  curp?: string;
  razon_social?: string;
  regimen_fiscal?: string;
  codigo_postal_fiscal?: string;
}

// The network payload allows `null` for the nullable string fields (an
// explicit clear on edit — see handleSubmit) even though the controlled
// <input>'s `value` prop (bound to LeadFormBody, always a plain string in
// local form state) cannot.
type LeadSubmitBody = Omit<LeadFormBody, 'email' | 'phone' | 'company' | 'address' | 'city' | 'state' | 'zip_code' | 'latitude' | 'longitude' | 'desired_plan_id' | 'rfc' | 'curp' | 'razon_social' | 'regimen_fiscal' | 'codigo_postal_fiscal'> & {
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  zip_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  desired_plan_id?: number | null;
  rfc?: string | null;
  curp?: string | null;
  razon_social?: string | null;
  regimen_fiscal?: string | null;
  codigo_postal_fiscal?: string | null;
};

const SOURCES = ['website', 'referral', 'phone', 'walk_in', 'social', 'campaign', 'other'];
const STAGES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];

async function fetchLeads(page: number, pageSize: number, resellerId: number | null, search: string): Promise<LeadsResponse> {
  const query = { page, limit: pageSize, ...(resellerId ? { reseller_id: resellerId } : {}), ...(search ? { search } : {}) };
  const res = await api.GET('/leads', { params: { query: query as never } });
  if (res.error) throw new Error('Failed to load leads');
  return res.data as unknown as LeadsResponse;
}

async function fetchPipeline(): Promise<Record<string, number>> {
  const res = await api.GET('/leads/pipeline');
  if (res.error) throw new Error('Failed to load pipeline');
  return (res.data as unknown as { data: Record<string, number> }).data;
}

interface PlanOption { id: number; name: string }

async function fetchPlansLookup(): Promise<PlanOption[]> {
  const res = await api.GET('/plans', {
    params: { query: { limit: 200, order_by: 'name', order: 'ASC' } },
  });
  if (res.error) return [];
  return (res.data as unknown as { data: PlanOption[] }).data ?? [];
}

function leadInstallationAddress(lead: Lead): string {
  return [lead.address, lead.city, lead.state, lead.zip_code]
    .map(value => (value ?? '').trim())
    .filter(Boolean)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Feasibility desk check — GET /leads/:id/feasibility
// ---------------------------------------------------------------------------
interface FeasibilityZone { id?: number; name?: string; zone_type?: string; status?: string; max_download_mbps?: number | null; max_upload_mbps?: number | null; error?: string }
interface FeasibilityAp { device_id: number; ap_name: string; distance_km: number; frequency_mhz: number | null; sector_azimuth_deg: number | null; signal_min_dbm: number | null; link_capacity_min_mbps: number | null }
interface FeasibilityOdf { id: number; name: string; site_name: string; distance_km: number; port_count: number; ports_tracked: number; free_ports: number }
interface FeasibilityResult {
  has_coordinates: boolean;
  coverage_zones: FeasibilityZone[];
  wireless: FeasibilityAp[];
  ftth: FeasibilityOdf[];
}

async function fetchFeasibility(leadId: number): Promise<FeasibilityResult> {
  const res = await (api.GET as unknown as (p: string, o: unknown) => Promise<{ data?: unknown; error?: unknown }>)(
    '/leads/{id}/feasibility', { params: { path: { id: leadId } } },
  );
  if (res.error) throw new Error('Failed to run the feasibility check');
  return (res.data as { data: FeasibilityResult }).data;
}

function FeasibilityModal({ lead, onClose }: { lead: Lead; onClose: () => void }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['lead-feasibility', lead.id], queryFn: () => fetchFeasibility(lead.id) });
  const km = (v: number) => `${Number(v).toFixed(2)} km`;
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={t('leads.feasibility.title')}>
      <div style={{ ...modalBox, width: 560, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{t('leads.feasibility.title')}</h3>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{lead.name}</p>
        {q.isLoading && <p>{t('common.loading')}</p>}
        {q.isError && <p style={{ color: 'var(--danger)' }}>{(q.error as Error).message}</p>}
        {q.data && !q.data.has_coordinates && (
          <p style={{ color: 'var(--text-secondary)' }}>{t('leads.feasibility.noCoordinates')}</p>
        )}
        {q.data?.has_coordinates && (
          <div style={{ display: 'grid', gap: '1rem' }}>
            <section>
              <h4 style={{ margin: '0 0 0.5rem' }}>{t('leads.feasibility.zones')}</h4>
              {q.data.coverage_zones.length === 0 && <p style={{ color: 'var(--text-secondary)', margin: 0 }}>{t('leads.feasibility.noZones')}</p>}
              {q.data.coverage_zones.map((z, i) => (
                <p key={z.id ?? i} style={{ margin: '2px 0' }}>
                  {z.error
                    ? <span style={{ color: 'var(--danger)' }}>{z.error}</span>
                    : <>✔ {z.name} · {z.zone_type} · {z.status}{z.max_download_mbps ? ` · ≤${z.max_download_mbps}/${z.max_upload_mbps ?? '—'} Mbps` : ''}</>}
                </p>
              ))}
            </section>
            <section>
              <h4 style={{ margin: '0 0 0.5rem' }}>{t('leads.feasibility.wireless')}</h4>
              {q.data.wireless.length === 0 && <p style={{ color: 'var(--text-secondary)', margin: 0 }}>{t('leads.feasibility.noAps')}</p>}
              {q.data.wireless.map(ap => (
                <p key={`${ap.device_id}-${ap.sector_azimuth_deg}`} style={{ margin: '2px 0' }}>
                  📡 {ap.ap_name} — {km(ap.distance_km)}
                  {ap.frequency_mhz ? ` · ${ap.frequency_mhz} MHz` : ''}
                  {ap.sector_azimuth_deg !== null ? ` · az ${ap.sector_azimuth_deg}°` : ''}
                </p>
              ))}
              <p style={{ margin: '4px 0 0', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{t('leads.feasibility.losNote')}</p>
            </section>
            <section>
              <h4 style={{ margin: '0 0 0.5rem' }}>{t('leads.feasibility.ftth')}</h4>
              {q.data.ftth.length === 0 && <p style={{ color: 'var(--text-secondary)', margin: 0 }}>{t('leads.feasibility.noFtth')}</p>}
              {q.data.ftth.map(f => (
                <p key={f.id} style={{ margin: '2px 0' }}>
                  🔌 {f.name} ({f.site_name}) — {km(f.distance_km)} ·{' '}
                  {f.ports_tracked > 0
                    ? t('leads.feasibility.freePorts', { free: f.free_ports, total: f.ports_tracked })
                    : t('leads.feasibility.portsUntracked', { total: f.port_count })}
                </p>
              ))}
            </section>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
          <button type="button" style={cancelBtn} onClick={onClose}>{t('common.close')}</button>
        </div>
      </div>
    </div>
  );
}

function LeadFormModal({
  mode,
  initial,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  initial?: Lead;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isMxOrg = user?.organization_locale === 'MX';
  const [form, setForm] = useState<LeadFormBody>({
    name: initial?.name ?? '',
    email: initial?.email ?? '',
    phone: initial?.phone ?? '',
    company: initial?.company ?? '',
    client_type: initial?.client_type ?? 'residential',
    source: initial?.source ?? 'other',
    status: initial?.status ?? 'new',
    estimated_value: initial?.estimated_value ?? undefined,
    address: initial?.address ?? '',
    city: initial?.city ?? '',
    state: initial?.state ?? '',
    zip_code: initial?.zip_code ?? '',
    latitude: initial?.latitude ?? undefined,
    longitude: initial?.longitude ?? undefined,
    desired_plan_id: initial?.desired_plan_id ?? undefined,
    rfc: initial?.rfc ?? '',
    curp: initial?.curp ?? '',
    razon_social: initial?.razon_social ?? '',
    regimen_fiscal: initial?.regimen_fiscal ?? '',
    codigo_postal_fiscal: initial?.codigo_postal_fiscal ?? '',
  });
  const [error, setError] = useState('');
  const [geocoding, setGeocoding] = useState(false);
  const { data: plans = [] } = useQuery({ queryKey: ['plans-lookup'], queryFn: fetchPlansLookup, staleTime: 60_000 });

  // Edit-mode only (needs a stored lead to read the address from): resolve the
  // typed address to coordinates via the server-side geocoder.
  async function geocodeFromAddress() {
    if (!initial) return;
    setGeocoding(true);
    setError('');
    try {
      const res = await (api.POST as unknown as (p: string, o: unknown) => Promise<{ data?: unknown; error?: unknown }>)(
        '/leads/{id}/geocode',
        {
          params: { path: { id: initial.id } },
          body: {
            address: (form.address ?? '').trim() || undefined,
            city: (form.city ?? '').trim() || undefined,
            state: (form.state ?? '').trim() || undefined,
            zip_code: (form.zip_code ?? '').trim() || undefined,
          },
        },
      );
      if (res.error) throw new Error(extractApiError(res.error, 'Could not geocode the address'));
      const geo = (res.data as { geocode: { latitude: number; longitude: number } }).geocode;
      setForm(p => ({ ...p, latitude: geo.latitude, longitude: geo.longitude }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not geocode the address');
    } finally {
      setGeocoding(false);
    }
  }

  const mutation = useMutation({
    mutationFn: async (body: LeadSubmitBody) => {
      if (mode === 'create') {
        const { error } = await api.POST('/leads', { body: body });
        if (error) throw new Error(extractApiError(error, 'Failed to create lead'));
      } else {
        const { error } = await api.PUT('/leads/{id}', {
          params: { path: { id: initial!.id } },
          body: body,
        });
        if (error) throw new Error(extractApiError(error, 'Failed to update lead'));
      }
    },
    onSuccess: () => { onSaved(); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : 'Failed to save lead'),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError(t('recordForm.nameRequired')); return; }
    const body: LeadSubmitBody = { name: form.name.trim(), client_type: form.client_type, source: form.source, status: form.status };

    // Optional string fields: on create there's nothing to clear yet, so a
    // blank field is simply omitted. On edit, a field the technician just
    // BLANKED (previously non-empty on `initial`, now empty) must be sent as
    // an explicit `null` — validate() and BaseModel.update both treat an
    // omitted key as "not part of this PATCH/PUT" (old value survives), while
    // `null` is validation-safe for these optional/nullable columns and
    // actually clears them (see .claude/agent-memory
    // patch-diff-explicit-clear-vs-omit.md).
    (['email', 'phone', 'company', 'address', 'city', 'state', 'zip_code', 'rfc', 'curp', 'razon_social', 'regimen_fiscal', 'codigo_postal_fiscal'] as const).forEach(key => {
      const value = (form[key] ?? '').trim();
      const original = (initial?.[key] ?? '').toString().trim();
      if (value) {
        body[key] = value;
      } else if (mode === 'edit' && original) {
        body[key] = null;
      }
    });

    if (form.estimated_value !== undefined && !Number.isNaN(form.estimated_value)) body.estimated_value = Number(form.estimated_value);
    // Same explicit-clear-vs-omit contract as the string fields above.
    if (form.desired_plan_id) {
      body.desired_plan_id = form.desired_plan_id;
    } else if (mode === 'edit' && initial?.desired_plan_id) {
      body.desired_plan_id = null;
    }
    (['latitude', 'longitude'] as const).forEach(key => {
      const value = form[key];
      if (value !== undefined && !Number.isNaN(value)) {
        body[key] = Number(value);
      } else if (mode === 'edit' && initial?.[key] !== null && initial?.[key] !== undefined) {
        body[key] = null;
      }
    });
    setError('');
    mutation.mutate(body);
  }

  const title = mode === 'create' ? t('recordForm.newLead') : t('recordForm.editTitle', { name: initial?.name ?? '' });
  const household = isHousehold(form.client_type);
  const hasPosition = form.latitude !== undefined && form.longitude !== undefined;
  const hasTax = Boolean(form.rfc || form.curp || form.razon_social || form.regimen_fiscal || form.codigo_postal_fiscal);
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={title}>
      <div style={{ ...modalBox, width: 560, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 1rem' }}>{title}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <ClientTypePicker value={form.client_type} onChange={next => setForm(p => ({ ...p, client_type: next }))} />

          <FormSection title={t('recordForm.contact')}>
            <label style={labelStyle} htmlFor="lead-name">{t('ui.leadList.name')}</label>
            <input id="lead-name" style={inputStyle} type="text" value={form.name} autoFocus
              onChange={e => setForm(p => ({ ...p, name: e.target.value }))} required />
            {!household && (
              <>
                <label style={labelStyle} htmlFor="lead-company">{t('recordForm.businessName')}</label>
                <input id="lead-company" style={inputStyle} type="text" value={form.company}
                  onChange={e => setForm(p => ({ ...p, company: e.target.value }))} />
              </>
            )}
            <div style={twoCol}>
              <div>
                <label style={labelStyle} htmlFor="lead-phone">{t('ui.leadList.phone')}</label>
                <input id="lead-phone" style={inputStyle} type="text" value={form.phone}
                  onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} />
              </div>
              <div>
                <label style={labelStyle} htmlFor="lead-email">{t('ui.leadList.email')}</label>
                <input id="lead-email" style={inputStyle} type="email" value={form.email}
                  onChange={e => setForm(p => ({ ...p, email: e.target.value }))} />
              </div>
            </div>
          </FormSection>

          <FormSection title={t('recordForm.serviceAddress')}>
            <label style={labelStyle} htmlFor="lead-address">{t('leads.addressField', 'Address')}</label>
            <input id="lead-address" style={inputStyle} type="text" value={form.address}
              onChange={e => setForm(p => ({ ...p, address: e.target.value }))} />
            <div style={threeCol}>
              <div>
                <label style={labelStyle} htmlFor="lead-city">{t('leads.cityField', 'City')}</label>
                <input id="lead-city" style={inputStyle} type="text" value={form.city}
                  onChange={e => setForm(p => ({ ...p, city: e.target.value }))} />
              </div>
              <div>
                <label style={labelStyle} htmlFor="lead-state">{t('leads.stateField', 'State')}</label>
                <input id="lead-state" style={inputStyle} type="text" value={form.state}
                  onChange={e => setForm(p => ({ ...p, state: e.target.value }))} />
              </div>
              <div>
                <label style={labelStyle} htmlFor="lead-zip">{t('leads.zipCodeField', 'ZIP / Postal Code')}</label>
                <input id="lead-zip" style={inputStyle} type="text" value={form.zip_code}
                  onChange={e => setForm(p => ({ ...p, zip_code: e.target.value }))} />
              </div>
            </div>
            <div style={twoCol}>
              <div>
                <label style={labelStyle} htmlFor="lead-plan">{t('leads.desiredPlan')}</label>
                <select id="lead-plan" style={inputStyle} value={form.desired_plan_id ?? ''}
                  onChange={e => setForm(p => ({ ...p, desired_plan_id: e.target.value ? Number(e.target.value) : undefined }))}>
                  <option value="">{t('leads.desiredPlanNone')}</option>
                  {plans.map(pl => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="lead-source">{t('ui.leadList.source')}</label>
                <select id="lead-source" style={inputStyle} value={form.source}
                  onChange={e => setForm(p => ({ ...p, source: e.target.value }))}>
                  {SOURCES.map(s => <option key={s} value={s}>{t(`recordForm.sources.${s}`)}</option>)}
                </select>
              </div>
            </div>
          </FormSection>

          <FormSection collapsible title={t('recordForm.mapPosition')}
            hint={hasPosition ? t('recordForm.mapPositionSet') : t('recordForm.mapPositionEmpty')}>
            <div style={twoCol}>
              <div>
                <label style={labelStyle} htmlFor="lead-lat">{t('leads.latitude')}</label>
                <input id="lead-lat" style={inputStyle} type="number" step="0.0000001" min={-90} max={90}
                  value={form.latitude ?? ''} placeholder="19.4326"
                  onChange={e => setForm(p => ({ ...p, latitude: e.target.value === '' ? undefined : Number(e.target.value) }))} />
              </div>
              <div>
                <label style={labelStyle} htmlFor="lead-lng">{t('leads.longitude')}</label>
                <input id="lead-lng" style={inputStyle} type="number" step="0.0000001" min={-180} max={180}
                  value={form.longitude ?? ''} placeholder="-99.1332"
                  onChange={e => setForm(p => ({ ...p, longitude: e.target.value === '' ? undefined : Number(e.target.value) }))} />
              </div>
            </div>
            {mode === 'edit' && (
              <button type="button" style={{ ...cancelBtn, marginTop: 8, padding: '4px 10px' }}
                disabled={geocoding} onClick={geocodeFromAddress}>
                {geocoding ? t('leads.geocoding') : t('leads.geocodeFromAddress')}
              </button>
            )}
          </FormSection>

          {isMxOrg && (
            <FormSection collapsible defaultOpen={hasTax} title={t('recordForm.tax')} hint={hasTax ? undefined : t('recordForm.optional')}>
              <p style={{ margin: '8px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('recordForm.taxLeadHelp')}</p>
              <div style={twoCol}>
                <div>
                  <label style={labelStyle} htmlFor="lead-rfc">RFC</label>
                  <input id="lead-rfc" style={inputStyle} type="text" maxLength={13} value={form.rfc ?? ''} placeholder={t('ui.leadList.xaxx010101000')}
                    onChange={e => setForm(p => ({ ...p, rfc: e.target.value.toUpperCase() }))} />
                </div>
                {mayHaveCurp(form.client_type) && (
                  <div>
                    <label style={labelStyle} htmlFor="lead-curp">CURP</label>
                    <input id="lead-curp" style={inputStyle} type="text" maxLength={18} value={form.curp ?? ''}
                      onChange={e => setForm(p => ({ ...p, curp: e.target.value.toUpperCase() }))} />
                  </div>
                )}
              </div>
              <label style={labelStyle} htmlFor="lead-razon">{t('ui.leadList.razonSocial')}</label>
              <input id="lead-razon" style={inputStyle} type="text" maxLength={254} value={form.razon_social ?? ''}
                onChange={e => setForm(p => ({ ...p, razon_social: e.target.value }))} />
              <div style={twoCol}>
                <div>
                  <label style={labelStyle} htmlFor="lead-regimen">{t('ui.leadList.regimenFiscal')}</label>
                  <input id="lead-regimen" style={inputStyle} type="text" maxLength={3} value={form.regimen_fiscal ?? ''} placeholder="612"
                    onChange={e => setForm(p => ({ ...p, regimen_fiscal: e.target.value }))} />
                </div>
                <div>
                  <label style={labelStyle} htmlFor="lead-cp-fiscal">{t('ui.leadList.cPFiscal')}</label>
                  <input id="lead-cp-fiscal" style={inputStyle} type="text" maxLength={5} value={form.codigo_postal_fiscal ?? ''} placeholder="03100"
                    onChange={e => setForm(p => ({ ...p, codigo_postal_fiscal: e.target.value }))} />
                </div>
              </div>
            </FormSection>
          )}

          <FormSection collapsible defaultOpen={mode === 'edit'} title={t('recordForm.followUp')}
            hint={t(`recordForm.stages.${form.status}`)}>
            <div style={twoCol}>
              <div>
                <label style={labelStyle} htmlFor="lead-stage">{t('ui.leadList.pipelineStage')}</label>
                <select id="lead-stage" style={inputStyle} value={form.status}
                  onChange={e => setForm(p => ({ ...p, status: e.target.value }))}>
                  {STAGES.map(s => <option key={s} value={s}>{t(`recordForm.stages.${s}`)}</option>)}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="lead-value">{t('ui.leadList.estimatedValue')}</label>
                <input id="lead-value" style={inputStyle} type="number" min={0} step="0.01" value={form.estimated_value ?? ''}
                  onChange={e => setForm(p => ({ ...p, estimated_value: e.target.value ? Number(e.target.value) : undefined }))} />
              </div>
            </div>
          </FormSection>

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('ui.leadList.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? t('recordForm.saving') : mode === 'create' ? t('recordForm.create') : t('recordForm.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface InstallationStartResult {
  contract?: { id: number };
  contract_id?: number | null;
}

function StartInstallationModal({
  lead,
  onClose,
  onStarted,
}: {
  lead: Lead;
  onClose: () => void;
  onStarted: (contractId: number) => void;
}) {
  const { t } = useTranslation();
  const [planId, setPlanId] = useState<number | ''>(lead.desired_plan_id ?? '');
  const [address, setAddress] = useState(() => leadInstallationAddress(lead));
  const [createdOrderId, setCreatedOrderId] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const { data: plans = [], isLoading: plansLoading } = useQuery({
    queryKey: ['plans-lookup'],
    queryFn: fetchPlansLookup,
    staleTime: 60_000,
  });

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (planId === '') {
      setError(t('leads.installation.planRequired', 'Choose a plan before starting the installation.'));
      return;
    }

    setPending(true);
    setError('');
    try {
      let orderId = createdOrderId;
      if (orderId === null) {
        const createResult = await (api.POST as unknown as (
          path: string,
          options: unknown,
        ) => Promise<{ data?: unknown; error?: unknown }>)('/service-orders', {
          body: {
            lead_id: lead.id,
            plan_id: Number(planId),
            order_type: 'new_install',
            ...(address.trim() ? { address: address.trim() } : {}),
          },
        });
        if (createResult.error) {
          throw new Error(extractApiError(
            createResult.error,
            t('leads.installation.createFailed', 'Failed to create the installation order.'),
          ));
        }
        orderId = (createResult.data as unknown as { data?: { id?: number } })?.data?.id ?? null;
        if (orderId === null) {
          throw new Error(t('leads.installation.createFailed', 'Failed to create the installation order.'));
        }
        // Keep the successfully-created order in component state. If Start
        // fails, the next submit retries this order instead of creating a
        // duplicate installation request.
        setCreatedOrderId(orderId);
      } else {
        // The previous Start response may have been lost after the server
        // committed. Recover the durable order before retrying so a harmless
        // network timeout never strands the operator or creates another order.
        const savedResult = await (api.GET as unknown as (
          path: string,
          options: unknown,
        ) => Promise<{ data?: unknown; error?: unknown }>)('/service-orders/{id}', {
          params: { path: { id: orderId } },
        });
        if (savedResult.error) {
          throw new Error(extractApiError(
            savedResult.error,
            t('leads.installation.recoveryFailed', 'The saved installation order could not be checked.'),
          ));
        }
        const savedOrder = (savedResult.data as { data?: {
          status?: string;
          contract_id?: number | null;
        } } | undefined)?.data;
        if (savedOrder?.contract_id && savedOrder.status !== 'new') {
          onStarted(savedOrder.contract_id);
          return;
        }
        if (savedOrder?.status && savedOrder.status !== 'new') {
          throw new Error(t(
            'leads.installation.contractMissing',
            'The installation started, but its pending contract could not be found. Open the saved service order to continue.',
          ));
        }
      }

      const startResult = await (api.POST as unknown as (
        path: string,
        options: unknown,
      ) => Promise<{ data?: unknown; error?: unknown }>)('/service-orders/{id}/start', {
        params: { path: { id: orderId } },
        body: {},
      });
      if (startResult.error) {
        throw new Error(extractApiError(
          startResult.error,
          t('leads.installation.startFailed', 'The order was created, but the installation could not be started.'),
        ));
      }

      const started = (startResult.data as unknown as { data?: InstallationStartResult })?.data;
      const contractId = started?.contract?.id ?? started?.contract_id ?? null;
      if (contractId === null) {
        throw new Error(t(
          'leads.installation.contractMissing',
          'The installation started, but the pending contract was not returned. Open the service order to continue.',
        ));
      }
      onStarted(contractId);
    } catch (err) {
      setError(err instanceof Error
        ? err.message
        : t('leads.installation.startFailed', 'The installation could not be started.'));
    } finally {
      setPending(false);
    }
  }

  const title = t('leads.installation.title', 'Start installation');
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={title}>
      <div style={{ ...modalBox, width: 500, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 0.25rem' }}>{title}</h3>
        <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
          {t(
            lead.converted_client_id
              ? 'leads.installation.descriptionConverted'
              : 'leads.installation.description',
            lead.converted_client_id
              ? 'Create the installation order and prepare a pending contract for this existing client.'
              : 'Create the installation order, convert this lead to a client, and prepare a pending contract for approval.',
          )}
        </p>
        <div style={{ marginBottom: '1rem', fontWeight: 600 }}>{lead.name}</div>
        {error && <div style={errorBox}>{error}</div>}
        {createdOrderId !== null && error && (
          <p style={{ margin: '0 0 0.75rem', color: 'var(--text-secondary)', fontSize: '0.8rem' }}>
            {t(
              'leads.installation.retryExisting',
              {
                id: createdOrderId,
                defaultValue: 'Service order #{{id}} was saved. Retry will start the same order.',
              },
            )}
          </p>
        )}
        <form onSubmit={handleSubmit}>
          <label style={labelStyle} htmlFor="lead-installation-plan">
            {t('leads.installation.plan', 'Service plan')} *
          </label>
          <select
            id="lead-installation-plan"
            style={inputStyle}
            value={planId}
            onChange={event => setPlanId(event.target.value ? Number(event.target.value) : '')}
            disabled={pending || createdOrderId !== null}
            required
          >
            <option value="">
              {plansLoading
                ? t('common.loading', 'Loading…')
                : t('leads.installation.choosePlan', 'Choose a plan')}
            </option>
            {plans.map(plan => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
          </select>

          <label style={labelStyle} htmlFor="lead-installation-address">
            {t('leads.installation.address', 'Installation address')}
          </label>
          <textarea
            id="lead-installation-address"
            style={{ ...inputStyle, minHeight: 72, resize: 'vertical' }}
            value={address}
            onChange={event => setAddress(event.target.value)}
            disabled={pending || createdOrderId !== null}
          />

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn} disabled={pending}>
              {t('common.cancel', 'Cancel')}
            </button>
            <button type="submit" style={submitBtn} disabled={pending || planId === ''}>
              {pending
                ? t('leads.installation.starting', 'Starting…')
                : createdOrderId !== null
                  ? t('leads.installation.retry', 'Retry installation')
                  : t('leads.installation.confirm', 'Create order and continue')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function LeadList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [editLead, setEditLead] = useState<Lead | null>(null);
  const [feasibilityLead, setFeasibilityLead] = useState<Lead | null>(null);
  const [installationLead, setInstallationLead] = useState<Lead | null>(null);
  const [actionError, setActionError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [resellerId, setResellerId] = useState<number | null>(null);

  const canCreate = can(user, 'leads.create');
  const canUpdate = can(user, 'leads.update');
  const canConvert = can(user, 'clients.create');
  const canPrepareInstallation = can(user, 'service_orders.create')
    && can(user, 'service_orders.update')
    && can(user, 'installations.start');

  const canFilterByReseller = can(user, 'resellers.view');
  const [search, setSearch] = useState('');

  const { data, isLoading, error } = useQuery({
    queryKey: ['leads', page, pageSize, resellerId, search],
    queryFn: () => fetchLeads(page, pageSize, resellerId, search),
  });
  const resellersQ = useResellerOptions({ enabled: canFilterByReseller });
  // A collector never captures leads (migration 011).
  const resellers = resellersQ.data ? resellersOnly(resellersQ.data.rows) : undefined;
  const { data: pipeline } = useQuery({ queryKey: ['leads', 'pipeline'], queryFn: fetchPipeline });

  const convertMutation = useMutation({
    mutationFn: async (id: number) => {
      const { data: converted, error: e } = await api.POST('/leads/{id}/convert', { params: { path: { id } }, body: {} });
      if (e) throw new Error(extractApiError(e, 'Failed to convert lead'));
      return (converted as unknown as { data?: { client?: { id?: number } } })?.data?.client?.id;
    },
    onSuccess: () => {
      setActionError('');
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['clients'] });
    },
    onError: (err: unknown) => setActionError(
      err instanceof Error ? err.message : t('leads.convertFailed', 'Failed to convert lead'),
    ),
  });

  function installationStarted(contractId: number) {
    setInstallationLead(null);
    setActionError('');
    qc.invalidateQueries({ queryKey: ['leads'] });
    qc.invalidateQueries({ queryKey: ['clients'] });
    qc.invalidateQueries({ queryKey: ['service-orders'] });
    qc.invalidateQueries({ queryKey: queryKeys.contracts.all });
    navigate(`/contracts/${contractId}`);
  }

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['leads'] });
  };

  return (
    <div style={{ padding: '1.5rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0 }}>{t('ui.leadList.leads')}</h2>
        {canCreate && (
          <button type="button" style={submitBtn} onClick={() => setShowCreate(true)}>{t('ui.leadList.newLead')}</button>
        )}
      </div>

      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: 0 }}>
        {t('ui.leadList.captureProspectsAndMoveThem')}
      </p>

      {pipeline && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '0.5rem 0 1rem' }}>
          {STAGES.map(stage => (
            <span key={stage} style={{
              padding: '4px 10px', borderRadius: 6, fontSize: '0.8rem',
              background: 'var(--bg-subtle)', color: 'var(--text-secondary)',
              border: '1px solid var(--border)',
            }}>
              {stage}: <strong>{pipeline[stage] ?? 0}</strong>
            </span>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', marginBottom: '0.75rem' }}>
        <ListSearch placeholder={t('listSearch.leads')} onSearch={term => { setSearch(term); setPage(1); }} />
      </div>

      {canFilterByReseller && (resellers?.length ?? 0) > 0 && (
        <div style={{ marginBottom: '0.75rem' }}>
          <label htmlFor="lead-reseller-filter" style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginRight: 8 }}>
            {t('leadReseller.resellerFilter')}
          </label>
          <select
            id="lead-reseller-filter"
            value={resellerId ?? ''}
            onChange={e => { setResellerId(Number(e.target.value) || null); setPage(1); }}
            style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid var(--input-border)' }}
          >
            <option value="">{t('leadReseller.resellerFilterAll')}</option>
            {(resellers ?? []).map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <ResellerListNotice list={resellersQ.data} />
        </div>
      )}

      {actionError && <div style={errorBox}>{actionError}</div>}
      {isLoading && <p>{t('ui.leadList.loading')}</p>}
      {error && <div style={errorBox}>{(error as Error).message}</div>}

      {data && (
        <>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-strong)' }}>
              <th style={{ padding: '8px' }}>{t('ui.leadList.name2')}</th>
              <th style={{ padding: '8px' }}>{t('clientTypes.label')}</th>
              <th style={{ padding: '8px' }}>{t('ui.leadList.source')}</th>
              <th style={{ padding: '8px' }}>{t('ui.leadList.stage')}</th>
              <th style={{ padding: '8px', textAlign: 'right' }}>{t('ui.leadList.estValue')}</th>
              <th style={{ padding: '8px', textAlign: 'right' }}>{t('ui.leadList.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {data.data.length === 0 && (
              <tr><td colSpan={6} style={{ padding: '1rem', color: 'var(--text-secondary)' }}>{t('ui.leadList.noLeadsYet')}</td></tr>
            )}
            {data.data.map(l => (
              <tr key={l.id} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '8px', fontWeight: 600 }}>
                  {l.name}
                  {l.reseller_name && (
                    <span
                      title={t('leadReseller.resellerBadgeTitle')}
                      style={{
                        marginLeft: 6, padding: '1px 8px', borderRadius: 10, fontSize: '0.72rem', fontWeight: 600,
                        background: 'var(--accent-soft)', color: 'var(--accent)', whiteSpace: 'nowrap',
                      }}
                    >
                      {t('leadReseller.resellerBadge', { name: l.reseller_name })}
                    </span>
                  )}
                </td>
                <td style={{ padding: '8px' }}>
                  {clientTypeName(t, l.client_type ?? 'residential')}
                  {l.company && <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{l.company}</div>}
                </td>
                <td style={{ padding: '8px' }}>{t(`recordForm.sources.${l.source}`, l.source)}</td>
                <td style={{ padding: '8px' }}>{t(`recordForm.stages.${l.status}`, l.status)}</td>
                <td style={{ padding: '8px', textAlign: 'right', fontFamily: 'monospace' }}>{l.estimated_value ?? '—'}</td>
                <td style={{ padding: '8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button type="button" style={{ ...cancelBtn, padding: '4px 10px', marginRight: 6 }}
                    onClick={() => setFeasibilityLead(l)}>{t('leads.feasibility.button')}</button>
                  {canUpdate && (
                    <button type="button" style={{ ...cancelBtn, padding: '4px 10px', marginRight: 6 }}
                      onClick={() => setEditLead(l)}>{t('ui.leadList.edit')}</button>
                  )}
                  {canPrepareInstallation && (
                    <button
                      type="button"
                      style={{ ...submitBtn, padding: '4px 10px', marginRight: 6 }}
                      onClick={() => { setActionError(''); setInstallationLead(l); }}
                    >
                      {t('leads.installation.button', 'Start installation')}
                    </button>
                  )}
                  {canConvert && !l.converted_client_id && (
                    <button type="button" style={{ ...cancelBtn, padding: '4px 10px' }}
                      disabled={convertMutation.isPending}
                      onClick={() => { setActionError(''); convertMutation.mutate(l.id); }}>
                      {t('leads.convert', 'Convert')}
                    </button>
                  )}
                  {l.converted_client_id && (
                    <Link to={`/clients/${l.converted_client_id}`} style={{ fontSize: '0.8rem' }}>
                      {t('leads.clientLink', { id: l.converted_client_id, defaultValue: 'Client #{{id}}' })}
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* Pagination */}
        <Pagination
          page={page}
          totalPages={data?.meta?.totalPages ?? 1}
          total={data?.meta?.total}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
        />
        </>
      )}

      {showCreate && (
        <LeadFormModal mode="create" onClose={() => setShowCreate(false)} onSaved={refresh} />
      )}
      {feasibilityLead && (
        <FeasibilityModal lead={feasibilityLead} onClose={() => setFeasibilityLead(null)} />
      )}
      {editLead && (
        <LeadFormModal mode="edit" initial={editLead} onClose={() => setEditLead(null)} onSaved={refresh} />
      )}
      {installationLead && (
        <StartInstallationModal
          lead={installationLead}
          onClose={() => setInstallationLead(null)}
          onStarted={installationStarted}
        />
      )}
    </div>
  );
}
