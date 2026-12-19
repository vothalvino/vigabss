// The sample network the Topology page draws while the system has no devices
// (see lib/networkDemo). One small made-up network, the same in every view:
// a core router, two towers and a fiber cabinet, with one tower running hot
// and one access point down, so each colour and panel has something to show.
import type { FabricData } from './NetworkFabricTab';
import type { NetworkTree, TreeNode } from './networkTree';
import type { HealthReport, Verdict } from './linkHealth';

const metrics = (cpu: number, clients: number | null, extra: Partial<FabricData['nodes'][number]['metrics']> = {}) => ({
  cpu_usage: cpu, memory_usage: cpu + 12, uptime_ticks: 86400 * 100 * 41, temperature_c: 38,
  rx_power_dbm: null, firmware: '7.16', clients, ...extra,
});

/** Started a fixed time before the page opened, so the timer runs. */
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export function demoFabric(): FabricData {
  return {
    nodes: [
      { id: -1, name: 'Core Router', type: 'router', role: 'core', status: 'online', site_id: -1, site_name: 'Main Office', tier: 0, metrics: metrics(21, null) },
      { id: -2, name: 'North Tower', type: 'ptp', role: 'distribution', status: 'online', site_id: -2, site_name: 'North Tower', tier: 1, metrics: metrics(34, null) },
      { id: -3, name: 'South Tower', type: 'ptp', role: 'distribution', status: 'online', site_id: -3, site_name: 'South Tower', tier: 1, metrics: metrics(71, null, { temperature_c: 58 }) },
      { id: -4, name: 'Fiber Cabinet', type: 'olt', role: 'distribution', status: 'maintenance', site_id: -4, site_name: 'Downtown', tier: 1, metrics: metrics(18, 212, { rx_power_dbm: -19.4 }) },
      { id: -5, name: 'North AP 1', type: 'ptmp_ap', role: 'access', status: 'online', site_id: null, site_name: 'North Tower', tier: 2, metrics: metrics(29, 46) },
      { id: -6, name: 'North AP 2', type: 'ptmp_ap', role: 'access', status: 'online', site_id: null, site_name: 'North Tower', tier: 2, metrics: metrics(33, 38) },
      { id: -7, name: 'South AP 1', type: 'ptmp_ap', role: 'access', status: 'online', site_id: null, site_name: 'South Tower', tier: 2, metrics: metrics(64, 57) },
      { id: -8, name: 'South AP 2', type: 'ptmp_ap', role: 'access', status: 'offline', site_id: null, site_name: 'South Tower', tier: 2, metrics: metrics(0, 0, { uptime_ticks: null, temperature_c: null }) },
    ],
    edges: [
      { id: -1, source: -1, target: -2, status: 'active', utilization: 42, bandwidth_mbps: 1000 },
      { id: -2, source: -1, target: -3, status: 'active', utilization: 86, bandwidth_mbps: 500 },
      { id: -3, source: -1, target: -4, status: 'maintenance', utilization: 12, bandwidth_mbps: 10000 },
      { id: -4, source: -2, target: -5, status: 'active', utilization: 35, bandwidth_mbps: 300 },
      { id: -5, source: -2, target: -6, status: 'active', utilization: 28, bandwidth_mbps: 300 },
      { id: -6, source: -3, target: -7, status: 'active', utilization: 61, bandwidth_mbps: 300 },
      { id: -7, source: -3, target: -8, status: 'down', utilization: null, bandwidth_mbps: 300 },
    ],
    incidents: [
      { id: -1, device_id: -8, site_id: -3, title: 'South AP 2 is not answering', detail: '31 clients without service', severity: 'critical', started_at: minutesAgo(18) },
      { id: -2, device_id: -3, site_id: -3, title: 'South Tower backhaul is nearly full', detail: '86% of 500 Mbps', severity: 'minor', started_at: minutesAgo(64) },
    ],
  };
}

const node = (id: number, name: string, type: string, site: string, parent: number | null, children: TreeNode[] = [], extra: Partial<TreeNode> = {}): TreeNode => ({
  id, name, type, status: 'online', ip_address: null, site_id: null, site_name: site,
  latitude: null, longitude: null, parent_id: parent, children, ...extra,
});

export const DEMO_TREE: NetworkTree = {
  trees: [
    node(-1, 'Core Router', 'router', 'Main Office', null, [
      node(-2, 'North Tower', 'ptp', 'North Tower', -1, [
        node(-5, 'North AP 1', 'ptmp_ap', 'North Tower', -2),
        node(-6, 'North AP 2', 'ptmp_ap', 'North Tower', -2),
      ]),
      node(-3, 'South Tower', 'ptp', 'South Tower', -1, [
        node(-7, 'South AP 1', 'ptmp_ap', 'South Tower', -3),
        node(-8, 'South AP 2', 'ptmp_ap', 'South Tower', -3, [], { status: 'offline' }),
      ]),
      node(-4, 'Fiber Cabinet', 'olt', 'Downtown', -1),
    ], { kind: 'nas', nas_id: -1, is_main: true }),
  ],
  unplaced: [],
  sites: [],
};

const good: Verdict = { state: 'good', reasons: [] };
const off: Verdict = { state: 'off', reasons: [{ code: 'offline' }] };
const full: Verdict = { state: 'degraded', reasons: [{ code: 'capacity', value: 86, limit: 80 }] };

export const DEMO_HEALTH: HealthReport = {
  checked_at: new Date(0).toISOString(),
  limits: {},
  nodes: {
    '-1': { equipment: good, uplink: null },
    '-2': { equipment: good, uplink: good },
    '-3': { equipment: good, uplink: full },
    '-4': { equipment: good, uplink: good },
    '-5': { equipment: good, uplink: good },
    '-6': { equipment: good, uplink: good },
    '-7': { equipment: good, uplink: good },
    '-8': { equipment: off, uplink: off },
  },
};
