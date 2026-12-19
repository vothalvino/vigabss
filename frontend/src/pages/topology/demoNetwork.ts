// The sample network the Topology page draws while the system has no devices
// (see lib/networkDemo). One small made-up network, the same in every view:
// a core router, two towers and a fiber cabinet, with one tower running hot
// and one access point down, so each colour and panel has something to show.
// On a map it sits in Mexico City.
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

/** Where each piece of the sample network stands. */
const PLACE: Record<number, [number, number]> = {
  [-1]: [19.4326, -99.1332], // core, city centre
  [-2]: [19.4840, -99.1190], // north tower
  [-3]: [19.3467, -99.1617], // south tower
  [-4]: [19.4195, -99.1620], // fiber cabinet
  [-5]: [19.4975, -99.1305],
  [-6]: [19.4905, -99.1010],
  [-7]: [19.3340, -99.1480],
  [-8]: [19.3395, -99.1820],
};

const node = (id: number, name: string, type: string, site: string, parent: number | null, children: TreeNode[] = [], extra: Partial<TreeNode> = {}): TreeNode => ({
  id, name, type, status: 'online', ip_address: null, site_id: null, site_name: site,
  latitude: PLACE[id][0], longitude: PLACE[id][1], parent_id: parent, children, ...extra,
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

// --- The Map tab's other two layers -----------------------------------------

/** Links and how full they are. */
export function demoGraph() {
  const fabric = demoFabric();
  return {
    nodes: fabric.nodes.map(n => ({
      id: n.id, name: n.name, type: n.type ?? 'other', role: n.role ?? '',
      status: n.status === 'online' ? 'active' : n.status === 'offline' ? 'down' : n.status,
      ip_address: null, latitude: PLACE[n.id][0], longitude: PLACE[n.id][1], site_name: n.site_name,
    })),
    edges: fabric.edges.map(e => ({ ...e, medium: e.target === -4 ? 'fiber' : 'wireless' })),
  };
}

/** Customers around each access point, and the sites that serve them. */
export const DEMO_CUSTOMERS = [-5, -6, -7, -8, -4].flatMap((ap, group) =>
  [[0.006, 0.004], [-0.005, 0.007], [0.003, -0.008], [-0.007, -0.004], [0.009, -0.002]].map(([dLat, dLng], i) => ({
    id: -(group * 5 + i + 1),
    name: `Sample customer ${group * 5 + i + 1}`,
    latitude: PLACE[ap][0] + dLat, longitude: PLACE[ap][1] + dLng,
    address: null, status: ap === -8 ? 'suspended' : 'active',
  })));

export const DEMO_INFRASTRUCTURE = {
  infrastructure: [],
  sites: [
    { id: -1, name: 'Main Office', type: 'office', latitude: PLACE[-1][0], longitude: PLACE[-1][1], address: null },
    { id: -2, name: 'North Tower', type: 'tower', latitude: PLACE[-2][0], longitude: PLACE[-2][1], address: null },
    { id: -3, name: 'South Tower', type: 'tower', latitude: PLACE[-3][0], longitude: PLACE[-3][1], address: null },
    { id: -4, name: 'Downtown cabinet', type: 'cabinet', latitude: PLACE[-4][0], longitude: PLACE[-4][1], address: null },
  ],
};

/** One fiber run, core to cabinet, as [longitude, latitude] pairs. */
export const DEMO_FIBER = [{
  id: -1, name: 'Core to Fiber Cabinet', status: 'active', gis_path: null,
  segments: [{ id: -1, status: 'active', coordinates: [[-99.1332, 19.4326], [-99.1480, 19.4290], [-99.1620, 19.4195]] }],
}];

// --- Dependency tab ---------------------------------------------------------

const dep = (id: number, name: string, type: string, status: string) => ({
  id, name, type, role: 'access', status, ip_address: null, latitude: null, longitude: null, site_name: 'South Tower',
});

/** What stops working if the South Tower does. */
export const DEMO_IMPACT = {
  device: dep(-3, 'South Tower', 'ptp', 'active'),
  impacted: [
    { ...dep(-7, 'South AP 1', 'ptmp_ap', 'active'), dependency_type: 'network', is_redundant: false },
    { ...dep(-8, 'South AP 2', 'ptmp_ap', 'down'), dependency_type: 'network', is_redundant: false },
  ],
  edge_count: 2,
};

export const DEMO_DUAL_HOMED = [{ ...dep(-4, 'Fiber Cabinet', 'olt', 'active'), upstream_link_count: 2 }];

// --- Incidents tab ----------------------------------------------------------

export function demoIncidents(status: 'open' | 'resolved') {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const row = { reopened_count: 0, closed_at: null, closed_by: null, closing_comment: null, customer_message: null, drafts: 0, last_good_at: null };
  if (status === 'resolved') {
    return [{
      ...row, id: -3, device_name: 'North Tower', device_type: 'ptp', site_name: 'North Tower', part: 'equipment' as const,
      cause_code: 'offline', worst_state: 'off' as const, status: 'resolved' as const, first_seen_at: ago(4320), last_seen_at: ago(4245),
      evidence: { reasons: [{ code: 'offline' }] }, affected_contracts: 84, reports: 6, closed_at: ago(4240),
    }];
  }
  return [
    {
      ...row, id: -1, device_name: 'South AP 2', device_type: 'ptmp_ap', site_name: 'South Tower', part: 'equipment' as const,
      cause_code: 'offline', worst_state: 'off' as const, status: 'open' as const, first_seen_at: ago(18), last_seen_at: ago(1),
      evidence: { reasons: [{ code: 'offline' }] }, affected_contracts: 31, reports: 3,
    },
    {
      ...row, id: -2, device_name: 'South Tower', device_type: 'ptp', site_name: 'South Tower', part: 'line' as const,
      cause_code: 'capacity', worst_state: 'degraded' as const, status: 'open' as const, first_seen_at: ago(64), last_seen_at: ago(2),
      evidence: { reasons: [{ code: 'capacity', value: 86, limit: 80 }] }, affected_contracts: 88, reports: 1,
    },
  ];
}
