// =============================================================================
// Field mode (/campo) — requests and shapes
// =============================================================================
// Field mode is the staff console's work-order and equipment data on a few
// phone-sized screens. It adds no endpoint of its own: a technician keeps the
// same login and the same permissions as on a desk.
// =============================================================================

import { ApiRequestError, apiFetch } from '@/api/apiFetch';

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
