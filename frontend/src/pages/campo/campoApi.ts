// =============================================================================
// Field mode (/campo) — requests and shapes
// =============================================================================
// Field mode is the staff console's work-order and equipment data on a few
// phone-sized screens. It adds no endpoint of its own: a technician keeps the
// same login and the same permissions as on a desk.
// =============================================================================

import { ApiRequestError, apiFetch } from '@/api/apiFetch';
import { isOut } from '../assets/shared';

export { isOut };

export type JobStatus = 'pending' | 'assigned' | 'in_progress' | 'completed' | 'cancelled';

export interface FieldJob {
  id: number;
  title: string;
  description: string | null;
  status: JobStatus;
  priority: 'low' | 'medium' | 'high' | 'critical';
  work_type: string;
  scheduled_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  address: string | null;
  latitude: string | number | null;
  longitude: string | number | null;
  notes: string | null;
  client_id: number | null;
  service_order_id?: number | null;
  contract_id: number | null;
  client_name: string | null;
  client_phone: string | null;
  client_address: string | null;
  client_city: string | null;
  client_latitude: string | number | null;
  client_longitude: string | number | null;
  site_name: string | null;
  device_name: string | null;
}

export interface JobPatch {
  status?: JobStatus;
  notes?: string;
  acceptance_signal_dbm?: number;
  acceptance_link_mbps?: number;
  acceptance_rx_dbm?: number;
  acceptance_waived?: boolean;
  acceptance_notes?: string;
}

export const campoKeys = {
  jobs: ['campo', 'jobs'] as const,
  job: (id: number) => ['campo', 'job', id] as const,
};

/** The caller's open visits, the soonest first. */
export async function fetchMyJobs(): Promise<FieldJob[]> {
  const res = await apiFetch<{ data: FieldJob[] }>('/work-orders?assigned_to=me&open=true&order_by=scheduled_at&order=ASC&limit=200');
  return res.data;
}

export async function fetchJob(id: number): Promise<FieldJob> {
  const res = await apiFetch<{ data: FieldJob }>(`/work-orders/${id}`);
  return res.data;
}

export async function patchJob(id: number, body: JobPatch): Promise<FieldJob> {
  const res = await apiFetch<{ data: FieldJob }>(`/work-orders/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
  return res.data;
}

/** True when the request never got an answer: no signal, or the server is unreachable. */
export function isConnectionError(err: unknown): boolean {
  return !(err instanceof ApiRequestError);
}

const toNumber = (v: string | number | null): number | null => {
  if (v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Where the visit is: the order's own address and pin, else the client's. */
export function jobPlace(job: FieldJob): { address: string; latitude: number | null; longitude: number | null } {
  const ownPin = toNumber(job.latitude) !== null && toNumber(job.longitude) !== null;
  return {
    address: job.address?.trim() || [job.client_address, job.client_city].filter(Boolean).join(', '),
    latitude: ownPin ? toNumber(job.latitude) : toNumber(job.client_latitude),
    longitude: ownPin ? toNumber(job.longitude) : toNumber(job.client_longitude),
  };
}

/** A link the phone opens in its map app: the pin when there is one, else the address. */
export function jobMapHref(job: FieldJob): string | null {
  const place = jobPlace(job);
  if (place.latitude !== null && place.longitude !== null) {
    return `https://www.google.com/maps/search/?api=1&query=${place.latitude},${place.longitude}`;
  }
  return place.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.address)}` : null;
}

export type JobGroup = 'inProgress' | 'late' | 'today' | 'upcoming' | 'unscheduled';
export const JOB_GROUPS: JobGroup[] = ['inProgress', 'late', 'today', 'upcoming', 'unscheduled'];

/** Which list a visit belongs in, by its status and the day it is planned for. */
export function jobGroup(job: FieldJob, now: Date = new Date()): JobGroup {
  if (job.status === 'in_progress') return 'inProgress';
  if (!job.scheduled_at) return 'unscheduled';
  const when = new Date(job.scheduled_at);
  if (Number.isNaN(when.getTime())) return 'unscheduled';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTomorrow = startOfToday + 24 * 60 * 60 * 1000;
  if (when.getTime() < startOfToday) return 'late';
  return when.getTime() < startOfTomorrow ? 'today' : 'upcoming';
}

// ---------------------------------------------------------------------------
// Equipment and photos
// ---------------------------------------------------------------------------

export interface FieldAsset {
  id: number;
  name: string;
  asset_tag: string | null;
  serial_number: string | null;
  category: string | null;
  lifecycle_status: string;
  held_by_client_id?: number | null;
  held_by_client_name?: string | null;
  held_by_device_name?: string | null;
  held_since?: string | null;
}

export interface JobAttachment {
  id: number;
  original_filename: string;
  mime_type: string | null;
  file_size: number;
  created_at: string;
}

export const equipmentKeys = {
  client: (clientId: number) => ['campo', 'client-assets', clientId] as const,
  attachments: (jobId: number) => ['campo', 'attachments', jobId] as const,
};

/** The asset a scanned or typed code belongs to, or null when no asset has it. */
export async function findAssetByCode(code: string): Promise<FieldAsset | null> {
  try {
    const res = await apiFetch<{ data: FieldAsset }>('/assets/scan', { method: 'POST', body: JSON.stringify({ barcode: code }) });
    return res.data;
  } catch (err) {
    if (err instanceof ApiRequestError && err.status === 404) return null;
    throw err;
  }
}

/** What a client holds now. */
export async function fetchClientAssets(clientId: number): Promise<FieldAsset[]> {
  const res = await apiFetch<{ data: FieldAsset[] }>(`/assets?held_by_client_id=${clientId}&limit=100`);
  return res.data;
}

/** Hand an asset to a client; one already out moves in a single step. */
export async function giveAsset(asset: FieldAsset, clientId: number, notes: string): Promise<void> {
  const body = JSON.stringify({ client_id: clientId, ...(notes ? { notes } : {}) });
  if (isOut(asset)) await apiFetch(`/assets/${asset.id}/swap`, { method: 'POST', body });
  else await apiFetch(`/assets/${asset.id}/assign`, { method: 'POST', body });
}

/** Take an asset back into stock. */
export async function takeBackAsset(assetId: number): Promise<void> {
  await apiFetch(`/assets/${assetId}/unassign`, { method: 'POST', body: JSON.stringify({}) });
}

/** An asset that is gone for good or away at a supplier cannot be handed out. */
export function canHandOut(asset: FieldAsset): boolean {
  return !['disposed', 'rma'].includes(asset.lifecycle_status);
}

export async function fetchAttachments(jobId: number): Promise<JobAttachment[]> {
  const res = await apiFetch<{ data: JobAttachment[] }>(`/work-orders/${jobId}/attachments`);
  return res.data;
}

export async function uploadAttachment(jobId: number, file: File): Promise<JobAttachment> {
  const form = new FormData();
  form.append('file', file);
  const res = await apiFetch<{ data: JobAttachment }>(`/work-orders/${jobId}/attachments`, { method: 'POST', body: form });
  return res.data;
}

// ---------------------------------------------------------------------------
// Clients
// ---------------------------------------------------------------------------

export interface FieldClient {
  id: number;
  name: string;
  status: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  latitude: string | number | null;
  longitude: string | number | null;
}

export interface FieldContract {
  id: number;
  status: string;
  ip_address: string | null;
}

export const clientKeys = {
  search: (term: string) => ['campo', 'clients', term] as const,
  client: (id: number) => ['campo', 'client', id] as const,
  contracts: (id: number) => ['campo', 'client-contracts', id] as const,
  jobs: (id: number) => ['campo', 'client-jobs', id] as const,
};

/** Clients whose name, phone, email or number matches. */
export async function searchClients(term: string): Promise<FieldClient[]> {
  const res = await apiFetch<{ data: FieldClient[] }>(`/clients?search=${encodeURIComponent(term)}&limit=20`);
  return res.data;
}

export async function fetchClient(id: number): Promise<FieldClient> {
  const res = await apiFetch<{ data: FieldClient }>(`/clients/${id}`);
  return res.data;
}

export async function fetchClientContracts(clientId: number): Promise<FieldContract[]> {
  const res = await apiFetch<{ data: FieldContract[] }>(`/contracts?client_id=${clientId}&limit=50`);
  return res.data;
}

/** A client's open work orders, whoever they are assigned to. */
export async function fetchClientJobs(clientId: number): Promise<FieldJob[]> {
  const res = await apiFetch<{ data: FieldJob[] }>(`/work-orders?client_id=${clientId}&open=true&order_by=scheduled_at&order=ASC&limit=50`);
  return res.data;
}

/** A map link for a client: the pin when there is one, else the address. */
export function clientMapHref(client: FieldClient): string | null {
  const lat = toNumber(client.latitude);
  const lng = toNumber(client.longitude);
  if (lat !== null && lng !== null) return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  const address = [client.address, client.city].filter(Boolean).join(', ');
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null;
}

// ---------------------------------------------------------------------------
// New installation: the steps before the service can be activated
// ---------------------------------------------------------------------------

export interface InstallDocument {
  id: number;
  template_type: string;
  title: string;
  status: string;
  signer_name: string | null;
}

export interface InstallSpeedTest {
  id: number;
  download_mbps: string | number;
  upload_mbps: string | number;
  tested_at: string;
  /** 'manual': typed in without the test line; it waits for a review. */
  entry_method?: 'measured' | 'manual';
  review_status?: 'pending' | 'approved' | 'rejected' | null;
}

/** Where a new installation stands. `applies` is false for any other visit. */
export interface InstallStatus {
  applies: boolean;
  work_order?: { id: number; status: JobStatus; acceptance_recorded: boolean };
  /** installation_fee: the charge the office agreed, before tax; null when none. */
  service_order?: { id: number; status: string; installation_fee?: number | null };
  contract?: {
    id: number;
    status: string;
    /** 'system': the test line is switched on from here; 'manual': it is not. */
    line: 'system' | 'manual';
    test_window: 'closed' | 'open' | 'closing';
    test_window_expires_at: string | null;
  };
  speed_test?: InstallSpeedTest | null;
  /** null when this person may not see documents. */
  documents?: InstallDocument[] | null;
  blocked?: { start: string | null; complete: string | null };
  can?: { work: boolean; test: boolean; sign: boolean; activate: boolean; invoice: boolean };
}

export interface SpeedMeasurement {
  download_mbps: number;
  upload_mbps: number;
  latency_ms?: number;
}

export const installKeys = {
  status: (jobId: number) => ['campo', 'install', jobId] as const,
};

export async function fetchInstall(jobId: number): Promise<InstallStatus> {
  const res = await apiFetch<{ data: InstallStatus }>(`/work-orders/${jobId}/installation`);
  return res.data;
}

/** Switch the temporary test line on, or off again. */
export async function switchTestLine(jobId: number, action: 'start' | 'end'): Promise<void> {
  await apiFetch(`/work-orders/${jobId}/test-window/${action}`, { method: 'POST' });
}

/**
 * Save the speed measured on site. With the test line on, the same request
 * switches it off; a service without one only records the result.
 */
export async function saveSpeedTest(jobId: number, withTestLine: boolean, measurement: SpeedMeasurement): Promise<void> {
  const path = withTestLine ? 'test-window/complete' : 'commissioning-test';
  await apiFetch(`/work-orders/${jobId}/${path}`, { method: 'POST', body: JSON.stringify(measurement) });
}

/** Activate the service of a finished installation; a fee raises its invoice. */
export async function activateService(orderId: number, installationFee: number | null): Promise<void> {
  const body = installationFee === null
    ? { billing: 'already_paid' }
    : { billing: 'create_invoice', installation_fee: installationFee };
  await apiFetch(`/service-orders/${orderId}/complete`, { method: 'POST', body: JSON.stringify(body) });
}

/** The steps that must be done before the visit can be completed. */
export function installReadyToComplete(install: InstallStatus): boolean {
  if (!install.applies) return true;
  return Boolean(install.speed_test) && install.contract?.test_window === 'closed' && !install.blocked?.complete;
}

// ---------------------------------------------------------------------------
// Stock on a visit: equipment installed on the service, materials, pickups
// ---------------------------------------------------------------------------

/** One serial-tracked unit of stock. */
export interface StockUnit {
  id: number;
  serial_number: string;
  item_name: string | null;
  lifecycle_state: string;
  ownership: 'rented' | 'sold' | null;
}

export interface JobMaterial {
  id: number;
  item_name: string;
  quantity: string | number;
  unit: string | null;
}

export const stockKeys = {
  contract: (contractId: number) => ['campo', 'contract-units', contractId] as const,
  materials: (jobId: number) => ['campo', 'materials', jobId] as const,
  pickup: (jobId: number) => ['campo', 'pickup', jobId] as const,
};

/** What is installed on a service. */
export async function fetchContractUnits(contractId: number): Promise<StockUnit[]> {
  const res = await apiFetch<{ data: StockUnit[] }>(`/cpe-management/devices?contract_id=${contractId}&limit=100`);
  return res.data;
}

/** The unit in stock with exactly this serial, or null. */
export async function findStockUnit(serial: string): Promise<StockUnit | null> {
  const res = await apiFetch<{ data: StockUnit[] }>(
    `/cpe-management/devices?lifecycle_state=in_stock&serial_number=${encodeURIComponent(serial)}&limit=1`,
  );
  return res.data[0] ?? null;
}

/** Install a unit from stock on a service: rented stays ours, sold is invoiced. */
export async function installUnit(job: FieldJob, unitId: number, ownership: 'rented' | 'sold'): Promise<void> {
  await apiFetch('/cpe-management/devices/install', {
    method: 'POST',
    body: JSON.stringify({
      contract_id: job.contract_id,
      cpe_device_id: unitId,
      ownership,
      ...(job.service_order_id ? { service_order_id: job.service_order_id } : {}),
    }),
  });
}

export async function fetchMaterials(jobId: number): Promise<JobMaterial[]> {
  const res = await apiFetch<{ data: JobMaterial[] }>(`/work-orders/${jobId}/materials`);
  return res.data;
}

export async function addMaterial(jobId: number, material: { item_name: string; quantity: number; unit?: string }): Promise<void> {
  await apiFetch(`/work-orders/${jobId}/materials`, { method: 'POST', body: JSON.stringify(material) });
}

/** The rented units still to collect on a pickup visit. */
export async function fetchPickupUnits(jobId: number): Promise<StockUnit[]> {
  const res = await apiFetch<{ data: StockUnit[] }>(`/work-orders/${jobId}/pickup-items`);
  return res.data;
}

/** Record what happened to one unit: back in stock, or faulty and sent for repair. */
export async function resolvePickupUnit(jobId: number, unitId: number, disposition: 'returned' | 'rma'): Promise<void> {
  await apiFetch(`/work-orders/${jobId}/pickup-items`, { method: 'POST', body: JSON.stringify({ cpe_device_id: unitId, disposition }) });
}
