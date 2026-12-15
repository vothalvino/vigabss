// =============================================================================
// VigaBSS Operations Console — model logic tests
// =============================================================================
import { describe, it, expect } from 'vitest';
import {
  DEMO_MODEL, resolveModel, buildRealModel, hasRealData, buildChart, buildChartFromSeries,
  mapSite, mapDevice,
  type SummaryData, type MrrRow, type AlertEvent, type OverdueInvoice, type ThroughputSeries,
  type SiteRow, type DeviceRow,
} from '../consoleModel';

const summary = (total: number, active: number): SummaryData => ({
  clients: { total, active },
  contracts: { total: 9, active: 7, suspended: 2 },
  revenue_30d: { outstanding: '0', collected: '0', total_invoiced: '0' },
  tickets: { total: 5, open_count: 3 },
  devices: { total: 20, monitored: 3, online: 17 },
});

describe('demo↔real gate', () => {
  // A summary the user cannot read (403) or one still loading is not an empty
  // install: no fabricated figures, and the summary-only KPIs are unknown (FE-08).
  it('is not demo when there is no summary', () => {
    expect(hasRealData(undefined)).toBe(false);
    const m = resolveModel({ mrr: [{ currency: 'MXN', active_contracts: 7, mrr: '4280', arpu: '600' }] });
    expect(m.isDemo).toBe(false);
    expect(m.kpis.activeClients.value).toBe('—');
    expect(m.kpis.openTickets.value).toBe('—');
    expect(m.kpis.mrr.value).not.toBe(DEMO_MODEL.kpis.mrr.value);
  });

  // The summary carries only the blocks the person may read.
  it('shows the blocks it was given and marks the others unknown', () => {
    const partial: SummaryData = { ...summary(10, 8), clients: null, devices: null };
    expect(hasRealData(partial)).toBe(false);
    const m = resolveModel({ summary: partial });
    expect(m.isDemo).toBe(false);
    expect(m.kpis.activeClients.value).toBe('—');
    expect(m.kpis.openTickets.value).toBe('3');
    // No device count from the summary and none from device health: unknown, not 0/0.
    expect(m.kpis.devicesOnline.unknown).toBe(true);
    expect(resolveModel({ summary: summary(10, 8) }).kpis.devicesOnline.unknown).toBeUndefined();
  });

  it('is demo when the system has zero clients', () => {
    expect(hasRealData(summary(0, 0))).toBe(false);
    expect(resolveModel({ summary: summary(0, 0) })).toBe(DEMO_MODEL);
  });

  it('switches to real once the first client exists', () => {
    expect(hasRealData(summary(1, 1))).toBe(true);
    const m = resolveModel({ summary: summary(10, 8) });
    expect(m.isDemo).toBe(false);
    expect(m.kpis.activeClients.value).toBe('8');
  });

  it('labels demo MRR with the org currency', () => {
    const usd = resolveModel({ summary: summary(0, 0), orgCurrency: 'USD' });
    expect(usd.isDemo).toBe(true);
    expect(usd.kpis.mrr.code).toBe('USD');
    // Default (MXN) returns the shared DEMO_MODEL unchanged.
    expect(resolveModel({ summary: summary(0, 0), orgCurrency: 'MXN' })).toBe(DEMO_MODEL);
  });
});

describe('real mapping', () => {
  const mrr: MrrRow[] = [{ currency: 'MXN', active_contracts: 7, mrr: '4280000', arpu: '600' }];

  it('formats MRR into a compact value + unit + currency code', () => {
    const m = buildRealModel({ summary: summary(10, 8), mrr });
    expect(m.kpis.mrr.value).toBe('4.28');
    expect(m.kpis.mrr.unit).toBe('M');
    expect(m.kpis.mrr.code).toBe('MXN');
  });

  const multiCcy: MrrRow[] = [
    { currency: 'MXN', active_contracts: 40, mrr: '1000000', arpu: '600' },
    { currency: 'USD', active_contracts: 3, mrr: '50000', arpu: '900' },
  ];

  it('shows MRR in the organization currency, never a cross-currency sum', () => {
    const m = buildRealModel({ summary: summary(10, 8), mrr: multiCcy, orgCurrency: 'MXN' });
    // 1.00M MXN (the org's own row) — NOT 1.05M mixing pesos + dollars.
    expect(m.kpis.mrr.value).toBe('1.00');
    expect(m.kpis.mrr.unit).toBe('M');
    expect(m.kpis.mrr.code).toBe('MXN');
  });

  it('picks the org currency row even when it is not the largest', () => {
    const m = buildRealModel({ summary: summary(10, 8), mrr: multiCcy, orgCurrency: 'USD' });
    expect(m.kpis.mrr.value).toBe('50.0');
    expect(m.kpis.mrr.unit).toBe('K');
    expect(m.kpis.mrr.code).toBe('USD');
  });

  it('shows 0 in the org currency when no MRR row matches it', () => {
    const m = buildRealModel({ summary: summary(10, 8), mrr: multiCcy, orgCurrency: 'EUR' });
    expect(m.kpis.mrr.value).toBe('0');
    expect(m.kpis.mrr.code).toBe('EUR');
  });

  it('maps devices online/total from the summary: online by status, not how many are SNMP-monitored', () => {
    const m = buildRealModel({ summary: summary(10, 8) });
    expect(m.kpis.devicesOnline.online).toBe(17);
    expect(m.kpis.devicesOnline.total).toBe(20);
  });

  it('maps alert severity/status to event levels', () => {
    const events: AlertEvent[] = [
      { severity: 'critical', status: 'open', rule_name: 'CPU high', device_name: 'rtr-1', created_at: '2026-07-02T14:31:58Z' },
      { severity: 'high', status: 'resolved', rule_name: 'Link', device_name: 'sw-2', created_at: '2026-07-02T14:00:00Z' },
      { severity: 'low', rule_name: 'Info', created_at: '2026-07-02T13:00:00Z' },
    ];
    const m = buildRealModel({ summary: summary(10, 8), events });
    expect(m.events).toHaveLength(3);
    expect(m.events[0].level).toBe('danger');   // critical
    expect(m.events[1].level).toBe('success');  // resolved wins
    expect(m.events[2].level).toBe('accent');   // low/info
    expect(m.events[0].strong).toBe('rtr-1');
  });

  it('caps the overdue count at "100+" when the endpoint saturates its LIMIT 100', () => {
    const many: OverdueInvoice[] = Array.from({ length: 100 }, (_, i) => ({
      id: i, invoice_number: `INV-${i}`, total: '100', currency: 'MXN',
      due_date: '2026-01-01', client_id: 1, first_name: 'A', last_name: 'B', days_overdue: 40,
    }));
    const m = buildRealModel({ summary: summary(500, 480), overdue: many });
    expect(m.kpis.overdue.value).toBe('100+');
    expect(m.kpis.overdue.note).toBe('past due · top 100');
  });

  it('labels a small overdue list "past due" (not "> 30d") and counts exactly', () => {
    const few: OverdueInvoice[] = [
      { id: 1, invoice_number: 'INV-1', total: '1000', currency: 'MXN', due_date: '2026-06-30', client_id: 1, first_name: 'A', last_name: 'B', days_overdue: 3 },
      { id: 2, invoice_number: 'INV-2', total: '500', currency: 'MXN', due_date: '2026-06-20', client_id: 2, first_name: 'C', last_name: 'D', days_overdue: 13 },
    ];
    const m = buildRealModel({ summary: summary(10, 8), overdue: few });
    expect(m.kpis.overdue.value).toBe('2');
    expect(m.kpis.overdue.note).toBe('past due');
    expect(m.kpis.overdue.amount).toBe('1.5K'); // 1000 + 500 MXN
  });

  it('never mixes currencies in the overdue amount', () => {
    const mixed: OverdueInvoice[] = [
      { id: 1, invoice_number: 'INV-1', total: '1000000', currency: 'MXN', due_date: '2026-06-01', client_id: 1, first_name: 'A', last_name: 'B', days_overdue: 40 },
      { id: 2, invoice_number: 'INV-2', total: '5000', currency: 'USD', due_date: '2026-06-01', client_id: 2, first_name: 'C', last_name: 'D', days_overdue: 40 },
    ];
    const m = buildRealModel({ summary: summary(10, 8), overdue: mixed });
    // Dominant (MXN) bucket only — 1,000,000 → "1.00M"; the 5,000 USD is not added in.
    expect(m.kpis.overdue.amount).toBe('1.00M');
  });

  it('tolerates a non-array events payload without throwing', () => {
    // A malformed endpoint response (object instead of array) must not crash.
    const m = buildRealModel({ summary: summary(10, 8), events: {} as unknown as AlertEvent[] });
    expect(m.events).toEqual([]);
  });

  it('starts real mode with empty site/device panels (no live source yet)', () => {
    const m = buildRealModel({ summary: summary(10, 8) });
    expect(m.sites).toEqual([]);
    expect(m.devices).toEqual([]);
  });
});

describe('live panels (sessions / sites / devices)', () => {
  const site = (name: string, total: number, online: number): SiteRow => ({
    id: 1, name, device_count: total, devices_online: online,
  });

  it('maps a fully-up site to util 100 / ok', () => {
    const m = mapSite(site('Norte', 5, 5));
    expect(m).toEqual({ code: 'NOR', util: 100, status: 'ok' });
  });

  it('maps a partly-down site to warn, majority-down to crit', () => {
    expect(mapSite(site('Poniente', 5, 4)).status).toBe('warn'); // 80%
    expect(mapSite(site('Poniente', 5, 4)).util).toBe(80);
    expect(mapSite(site('Bajio', 5, 1)).status).toBe('crit');    // 20%
  });

  it('maps a site with no devices to util 0 / ok', () => {
    expect(mapSite(site('Empty', 0, 0))).toEqual({ code: 'EMP', util: 0, status: 'ok' });
  });

  it('uses word initials for multi-word site names so codes stay distinct', () => {
    expect(mapSite(site('POP Norte', 4, 4)).code).toBe('PN');
    expect(mapSite(site('POP Sur', 4, 4)).code).toBe('PS');
  });

  const dev = (over: Partial<DeviceRow>): DeviceRow => ({
    id: 1, name: 'bras-01', status: 'online', ip_address: '10.0.0.1', type: 'router',
    manufacturer: 'MikroTik', model: 'CCR', role: 'core', last_poll_error: null,
    cpu: 28, clients: 8420, ...over,
  });

  it('maps an online device with derived sub / type label / formatted clients', () => {
    const m = mapDevice(dev({}));
    expect(m.status).toBe('online');
    expect(m.sub).toBe('MikroTik · Core');
    expect(m.type).toBe('Router');
    expect(m.clients).toBe('8,420');
    expect(m.cpu).toBe(28);
    expect(m.tp).toBe('—');       // no per-device throughput source yet
    expect(m.uptime).toBe('—');
    expect(m.spark).toBeNull();
  });

  it('derives degraded from maintenance or a poll error, offline from status', () => {
    expect(mapDevice(dev({ status: 'offline', cpu: null })).status).toBe('offline');
    expect(mapDevice(dev({ status: 'maintenance' })).status).toBe('degraded');
    expect(mapDevice(dev({ status: 'online', last_poll_error: 'timeout' })).status).toBe('degraded');
    expect(mapDevice(dev({ status: 'offline', cpu: null })).cpu).toBeNull();
  });

  it('labels the device sub with the type label (not a raw enum) when role is null', () => {
    const m = mapDevice(dev({ role: null, type: 'ptmp_ap', manufacturer: 'Ubiquiti' }));
    expect(m.sub).toBe('Ubiquiti · PTMP'); // not "Ubiquiti · Ptmp_ap"
  });

  it('formats real per-device throughput and normalizes the sparkline', () => {
    const m = mapDevice(dev({ tp_bps: 184_200_000, spark: [0, 90_000_000, 184_200_000] }));
    expect(m.tp).toBe('184.2M');
    expect(m.spark).toHaveLength(3);
    // peak → top of the sparkline (smallest y in the SVG coordinate space)
    expect(Math.min(...(m.spark as number[]))).toBeLessThan(Math.max(...(m.spark as number[])));
  });

  it('shows dash throughput and null sparkline when no octet data yet', () => {
    const m = mapDevice(dev({ tp_bps: null, spark: null }));
    expect(m.tp).toBe('—');
    expect(m.spark).toBeNull();
  });

  it('formats sub-Mbps rates as Kbps with a decimal (never "0K")', () => {
    expect(mapDevice(dev({ tp_bps: 3 })).tp).toBe('0.0K');
    expect(mapDevice(dev({ tp_bps: 500_000 })).tp).toBe('500.0K');
  });

  it('formats device uptime from SNMP sysUpTime ticks', () => {
    const ticks = (312 * 86400 + 4 * 3600) * 100; // 312d 4h in TimeTicks (1/100 s)
    expect(mapDevice(dev({ uptime_ticks: ticks })).uptime).toBe('312d 4h');
    expect(mapDevice(dev({ uptime_ticks: null })).uptime).toBe('—');
  });

  it('wires sessions/sites/devices into the real model, with a session fallback', () => {
    const m = buildRealModel({
      summary: summary(10, 8),
      sessions: { value: '1,284', note: 'RADIUS · 93% of base' },
      sitesData: [site('Norte', 5, 5), site('Bajio', 5, 1)],
      devicesData: [dev({}), dev({ id: 2, name: 'ptmp-2', status: 'offline', cpu: null, clients: 0 })],
    });
    expect(m.kpis.liveSessions).toEqual({ value: '1,284', note: 'RADIUS · 93% of base' });
    expect(m.sites).toHaveLength(2);
    expect(m.devices).toHaveLength(2);
    expect(m.devices[1].clients).toBe('0');

    // No sessions payload → placeholder.
    const m2 = buildRealModel({ summary: summary(10, 8) });
    expect(m2.kpis.liveSessions).toEqual({ value: '—', note: 'RADIUS' });
    expect(m2.sites).toEqual([]);
    expect(m2.devices).toEqual([]);
  });
});

describe('throughput chart', () => {
  it('is deterministic for a given range', () => {
    expect(buildChart(7, '24H')).toEqual(buildChart(7, '24H'));
  });

  it('differs across ranges', () => {
    expect(buildChart(7, '1H').inLine).not.toBe(buildChart(7, '7D').inLine);
  });

  it('produces path data and stats', () => {
    const c = buildChart(7, '24H');
    expect(c.inLine.startsWith('M')).toBe(true);
    expect(c.inArea.endsWith('Z')).toBe(true);
    expect(Number(c.peak.value)).toBeGreaterThan(0);
    expect(c.peak.unit).toBe('Gbps');
    expect(c.commit).toBe(68);
    // Hover points cover every bucket; demo carries no timestamps.
    expect(c.points.length).toBeGreaterThan(0);
    expect(c.points[0].ts).toBeNull();
    expect(c.points[0].in_bps).toBeGreaterThan(0);
  });

  it('builds paths + Gbps stats from a real SNMP series (commit null)', () => {
    const series: ThroughputSeries = {
      points: [
        { ts: '2026-07-02T00:00:00Z', in_bps: 0, out_bps: 0 },
        { ts: '2026-07-02T00:15:00Z', in_bps: 8_000_000_000, out_bps: 4_000_000_000 },
      ],
      peak_bps: 8_000_000_000, avg_bps: 4_000_000_000, p95_bps: 7_600_000_000,
      peak_gbps: 8, avg_gbps: 4, p95_gbps: 7.6, has_data: true,
    };
    const c = buildChartFromSeries(series);
    expect(c.inLine.startsWith('M')).toBe(true);
    expect(c.inArea.endsWith('Z')).toBe(true);
    expect(c.peak).toEqual({ value: '8.000', unit: 'Gbps' });
    expect(c.avg).toEqual({ value: '4.000', unit: 'Gbps' });
    expect(c.p95).toEqual({ value: '7.600', unit: 'Gbps' });
    expect(c.commit).toBeNull();
  });

  it('scales each stat independently — Mbps traffic never reads "0.04 Gbps"', () => {
    const series: ThroughputSeries = {
      points: [
        { ts: '2026-07-02T00:00:00Z', in_bps: 12_000_000, out_bps: 3_000_000 },
        { ts: '2026-07-02T00:15:00Z', in_bps: 42_600_000, out_bps: 9_000_000 },
      ],
      peak_bps: 42_600_000, avg_bps: 27_300_000, p95_bps: 42_600_000,
      peak_gbps: 0.04, avg_gbps: 0.03, p95_gbps: 0.04, has_data: true,
    };
    const c = buildChartFromSeries(series);
    expect(c.peak).toEqual({ value: '42.60', unit: 'Mbps' });
    expect(c.avg).toEqual({ value: '27.30', unit: 'Mbps' });

    const kseries: ThroughputSeries = {
      points: [{ ts: '2026-07-02T00:00:00Z', in_bps: 512_000, out_bps: 96_000 }],
      peak_bps: 512_000, avg_bps: 512_000, p95_bps: 512_000,
      peak_gbps: 0, avg_gbps: 0, p95_gbps: 0, has_data: true,
    };
    expect(buildChartFromSeries(kseries).peak).toEqual({ value: '512.0', unit: 'Kbps' });
  });

  it('bursty series: a tiny avg keeps its own unit instead of rounding to zero', () => {
    // Live-observed shape on a populated install: one 40 Mbps spike over a ~650 bps
    // baseline. A single shared unit would render AVG as "0.0 Mbps".
    const series: ThroughputSeries = {
      points: [{ ts: '2026-07-02T00:00:00Z', in_bps: 40_000_000, out_bps: 900 }],
      peak_bps: 40_000_000, avg_bps: 646, p95_bps: 920,
      peak_gbps: 0.04, avg_gbps: 0, p95_gbps: 0, has_data: true,
    };
    const c = buildChartFromSeries(series);
    expect(c.peak).toEqual({ value: '40.00', unit: 'Mbps' });
    expect(c.avg).toEqual({ value: '646', unit: 'bps' });
    expect(c.p95).toEqual({ value: '920', unit: 'bps' });
  });

  it('falls back to the legacy Gbps-rounded stats when *_bps is absent', () => {
    const series: ThroughputSeries = {
      points: [{ ts: '2026-07-02T00:00:00Z', in_bps: 8_000_000_000, out_bps: 1 }],
      peak_gbps: 8, avg_gbps: 4, p95_gbps: 7.6, has_data: true,
    };
    const c = buildChartFromSeries(series);
    expect(c.peak).toEqual({ value: '8.000', unit: 'Gbps' });
  });

  it('exposes hover points with viewBox coordinates and raw rates', () => {
    const series: ThroughputSeries = {
      points: [
        { ts: '2026-07-02T00:00:00Z', in_bps: 10_000_000, out_bps: 2_000_000 },
        { ts: '2026-07-02T00:15:00Z', in_bps: 40_000_000, out_bps: 8_000_000 },
      ],
      peak_bps: 40_000_000, avg_bps: 25_000_000, p95_bps: 40_000_000,
      peak_gbps: 0.04, avg_gbps: 0.03, p95_gbps: 0.04, has_data: true,
    };
    const c = buildChartFromSeries(series);
    expect(c.points).toHaveLength(2);
    expect(c.points[0].ts).toBe('2026-07-02T00:00:00Z');
    expect(c.points[0].in_bps).toBe(10_000_000);
    expect(c.points[1].out_bps).toBe(8_000_000);
    // x spans the padded viewBox left→right; higher rate → smaller y (SVG-down).
    expect(c.points[0].x).toBeLessThan(c.points[1].x);
    expect(c.points[1].yIn).toBeLessThan(c.points[0].yIn);
  });
});
