// What the router panel and the connection page ask the API for
// (src/routes/routerControls.js).
import { api } from '@/api/client';
import { parseApiError } from '@/api/errors';

export interface RouterWifi {
  key: string;
  name: string | null;
  enabled: boolean;
  band: string | null;
  can_rename: boolean;
  can_set_password: boolean;
}
export interface RouterTask {
  id: number;
  task_type: string;
  status: string;
  error_message: string | null;
  queued_at: string;
  completed_at: string | null;
}
export interface RouterStatus {
  managed: boolean;
  service_running: boolean;
  online: boolean;
  last_inform_at: string | null;
  ip: string | null;
  manufacturer: string | null;
  model: string | null;
  serial_number: string;
  software_version: string | null;
  wifi: RouterWifi[];
  firmware: { id: number; version: string; is_stable: number }[];
  tasks: RouterTask[];
}
export interface RouterConnection {
  managed_by: 'genieacs' | 'builtin';
  running: boolean;
  url: string;
  username: string;
}

function unwrap<T>(res: unknown): T {
  const { data, error } = res as { data?: { data: T }; error?: unknown };
  if (error || !data) throw new Error(parseApiError(error, 'Request failed'));
  return data.data;
}

export const getRouterStatus = async (id: number) =>
  unwrap<RouterStatus>(await api.GET('/cpe-management/devices/{id}/router', { params: { path: { id } } }));
export const changeRouterWifi = async (id: number, body: { keys: string[]; name?: string; password?: string }) =>
  unwrap(await api.PUT('/cpe-management/devices/{id}/router/wifi', { params: { path: { id } }, body }));
export const rebootRouter = async (id: number) =>
  unwrap(await api.POST('/cpe-management/devices/{id}/router/reboot', { params: { path: { id } } }));
export const updateRouterFirmware = async (id: number, versionId: number) =>
  unwrap(await api.POST('/cpe-management/devices/{id}/router/firmware', { params: { path: { id } }, body: { firmware_version_id: versionId } }));

export const getRouterConnection = async () =>
  unwrap<RouterConnection>(await api.GET('/cpe-management/router-connection'));
export const showRouterPassword = async () =>
  unwrap<{ password: string }>(await api.POST('/cpe-management/router-connection/password')).password;
export const newRouterPassword = async () =>
  unwrap<{ password: string }>(await api.POST('/cpe-management/router-connection/new-password')).password;
