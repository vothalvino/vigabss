// =============================================================================
// VigaBSS 5.0 — Dashboard Controller
// =============================================================================
// Aggregated metrics, revenue, device health, and operational KPIs.
// =============================================================================

const db = require('../config/database');
const { sqlBusinessToday } = require('../utils/businessDate');
const { aggregateThroughput, deviceThroughput } = require('../services/throughputService');

// Network-throughput ranges → SNMP lookback window + number of chart buckets.
const THROUGHPUT_RANGES = {
  '1H': { hours: 1, buckets: 60 },
  '6H': { hours: 6, buckets: 72 },
  '24H': { hours: 24, buckets: 96 },
  '7D': { hours: 168, buckets: 84 },
};

// Summary block → the permission that guards the data it counts.
const SUMMARY_BLOCKS = {
  clients: 'clients.view',
  contracts: 'contracts.view',
  revenue_30d: 'invoices.view',
  tickets: 'tickets.view',
  devices: 'devices.view',
};

const SUMMARY_QUERIES = {
  clients: 'SELECT COUNT(*) AS total, SUM(status = \'active\') AS active FROM clients WHERE organization_id = ?',
  contracts: 'SELECT COUNT(*) AS total, SUM(status = \'active\') AS active, SUM(status = \'suspended\') AS suspended FROM contracts WHERE organization_id = ?',
  revenue_30d: `SELECT
           COALESCE(SUM(CASE WHEN status IN ('issued', 'sent', 'overdue') THEN total ELSE 0 END), 0) AS outstanding,
           COALESCE(SUM(CASE WHEN status = 'paid' THEN total ELSE 0 END), 0) AS collected,
           COALESCE(SUM(CASE WHEN status NOT IN ('draft', 'void', 'cancelled') THEN total ELSE 0 END), 0) AS total_invoiced
         FROM invoices
         WHERE organization_id = ? AND deleted_at IS NULL AND created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)`,
  tickets: 'SELECT COUNT(*) AS total, SUM(status = \'open\') AS open_count FROM tickets WHERE organization_id = ?',
  devices: 'SELECT COUNT(*) AS total, SUM(snmp_enabled = 1) AS monitored, SUM(status = \'online\') AS online FROM devices WHERE organization_id = ? AND deleted_at IS NULL',
};

/**
 * GET /api/dashboard/summary
 * High-level KPI overview for the current organization. Only the blocks in
 * req.summaryBlocks (set by the route from the caller's permissions) are
 * counted; every other block is null.
 */
async function summary(req, res, next) {
  try {
    const allowed = Array.isArray(req.summaryBlocks) ? req.summaryBlocks : [];
    const blocks = Object.keys(SUMMARY_BLOCKS).filter((block) => allowed.includes(block));
    const results = await Promise.all(
      blocks.map((block) => db.queryReplica(SUMMARY_QUERIES[block], [req.orgId])),
    );

    const data = {};
    for (const block of Object.keys(SUMMARY_BLOCKS)) data[block] = null;
    blocks.forEach((block, i) => { data[block] = results[i][0][0]; });

    res.json({ data });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/revenue
 * Monthly revenue breakdown (last 12 months).
 */
async function revenue(req, res, next) {
  try {
    const [rows] = await db.queryReplica(
      `SELECT
         DATE_FORMAT(created_at, '%Y-%m') AS month,
         currency,
         COALESCE(SUM(CASE WHEN status NOT IN ('draft', 'void', 'cancelled') THEN total ELSE 0 END), 0) AS invoiced,
         COALESCE(SUM(CASE WHEN status = 'paid' THEN total ELSE 0 END), 0) AS collected,
         COUNT(CASE WHEN status NOT IN ('draft', 'void', 'cancelled') THEN 1 END) AS invoice_count
       FROM invoices
       WHERE organization_id = ? AND deleted_at IS NULL AND created_at >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
       GROUP BY month, currency
       ORDER BY month DESC`,
      [req.orgId],
    );
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/mrr
 * Monthly Recurring Revenue and ARPU based on active contracts.
 */
async function mrr(req, res, next) {
  try {
    const [rows] = await db.queryReplica(
      `SELECT
         p.currency,
         COUNT(c.id) AS active_contracts,
         COALESCE(SUM(COALESCE(c.price_override, p.price)), 0) AS mrr,
         ROUND(COALESCE(SUM(COALESCE(c.price_override, p.price)), 0) / NULLIF(COUNT(DISTINCT c.client_id), 0), 2) AS arpu
       FROM contracts c
       JOIN plans p ON p.id = c.plan_id
       WHERE c.organization_id = ? AND c.status = 'active' AND c.deleted_at IS NULL
       GROUP BY p.currency`,
      [req.orgId],
    );
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/device-health
 * Device health overview — uptime, alerts, and monitored count.
 */
async function deviceHealth(req, res, next) {
  try {
    const [devices] = await db.queryReplica(
      `SELECT
         d.type,
         COUNT(*) AS total,
         SUM(d.snmp_enabled = 1) AS monitored,
         SUM(d.status = 'online') AS active
       FROM devices d
       WHERE d.organization_id = ? AND d.deleted_at IS NULL
       GROUP BY d.type`,
      [req.orgId],
    );

    // Latest network health snapshots (last 7 days)
    const [health] = await db.queryReplica(
      `SELECT
         snapshot_date,
         COUNT(*) AS device_count,
         ROUND(AVG(uptime_pct), 2) AS avg_uptime,
         ROUND(AVG(avg_latency_ms), 2) AS avg_latency,
         ROUND(AVG(packet_loss_pct), 2) AS avg_packet_loss
       FROM network_health_snapshots
       WHERE organization_id = ? AND snapshot_date >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
       GROUP BY snapshot_date
       ORDER BY snapshot_date DESC`,
      [req.orgId],
    );

    res.json({ data: { devices_by_type: devices, health_snapshots: health } });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/overdue
 * List overdue invoices with days past due.
 */
async function overdue(req, res, next) {
  try {
    const [rows] = await db.queryReplica(
      `SELECT i.id, i.invoice_number, i.total, i.currency, i.due_date,
              i.client_id,
              SUBSTRING_INDEX(cl.name, ' ', 1) AS first_name,
              CASE
                WHEN LOCATE(' ', cl.name) > 0 THEN SUBSTRING(cl.name, LOCATE(' ', cl.name) + 1)
                ELSE ''
              END AS last_name,
              DATEDIFF(${sqlBusinessToday()}, i.due_date) AS days_overdue
       FROM invoices i
       JOIN clients cl ON cl.id = i.client_id
       WHERE i.organization_id = ?
         AND i.deleted_at IS NULL
         AND i.status = 'issued'
         AND i.due_date < ${sqlBusinessToday()}
       ORDER BY days_overdue DESC
       LIMIT 100`,
      [req.orgId],
    );
    res.json({ data: rows });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/throughput?range=1H|6H|24H|7D
 * Org-wide network throughput derived from SNMP interface octet counters.
 * Returns bucketed in/out bit-rate points + peak/avg/p95 Gbps. `has_data` is
 * false when no SNMP telemetry exists yet (the console then shows an empty
 * state instead of a chart).
 */
async function throughput(req, res, next) {
  try {
    const range = THROUGHPUT_RANGES[req.query.range] ? req.query.range : '24H';
    const cfg = THROUGHPUT_RANGES[range];

    const [rows] = await db.queryReplica(
      `SELECT CONCAT(m.device_id, ':', m.interface_id) AS iface,
              UNIX_TIMESTAMP(m.polled_at) * 1000 AS t,
              m.if_in_octets  AS inO,
              m.if_out_octets AS outO
       FROM snmp_metrics m
       JOIN devices d ON d.id = m.device_id
       WHERE d.organization_id = ?
         AND d.deleted_at IS NULL
         AND m.interface_id IS NOT NULL
         AND m.if_in_octets IS NOT NULL
         AND m.if_out_octets IS NOT NULL
         AND m.polled_at >= NOW() - INTERVAL ? HOUR
       ORDER BY m.polled_at DESC
       LIMIT 50000`,
      [req.orgId, cfg.hours],
    );
    // Cap favors the most recent rows (DESC); the aggregator re-sorts per
    // interface. Very large orgs on wide ranges may see only the most recent
    // window until SQL-side rollup aggregation is added.

    const now = Date.now();
    const samples = rows.map((r) => ({
      iface: r.iface,
      t: Number(r.t),
      inO: Number(r.inO),
      outO: Number(r.outO),
    }));

    const result = aggregateThroughput(samples, {
      fromMs: now - cfg.hours * 3600 * 1000,
      toMs: now,
      buckets: cfg.buckets,
    });

    res.json({ data: { range, ...result } });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/live-sessions
 * Count of currently-online RADIUS/PPPoE sessions (connection_logs 'start' with
 * no matching 'stop') vs the active-contract subscriber base. Org-scoped via the
 * clients join, with a NAS fallback for accounting rows that carry no client_id.
 */
async function liveSessions(req, res, next) {
  try {
    const livenessMinutes = Math.min(Math.max(
      Number.parseInt(process.env.RADIUS_SESSION_LIVENESS_MINUTES || '60', 10) || 60, 1,
    ), 1440);
    const [[row]] = await db.queryReplica(
      `SELECT
         (
           SELECT COUNT(*)
           FROM connection_logs cl
           WHERE cl.organization_id = ?
             AND cl.event_type IN ('start', 'interim-update')
             AND COALESCE(cl.last_accounting_received_at, cl.last_accounting_at, cl.event_at) >=
                 DATE_SUB(NOW(), INTERVAL ${livenessMinutes} MINUTE)
             AND (cl.session_instance_id IS NOT NULL OR cl.id = (
               SELECT legacy_latest.id FROM connection_logs legacy_latest
                WHERE legacy_latest.organization_id = cl.organization_id
                  AND legacy_latest.session_instance_id IS NULL
                  AND legacy_latest.nas_id <=> cl.nas_id
                  AND legacy_latest.username = cl.username
                  AND legacy_latest.contract_id = cl.contract_id
                  AND COALESCE(legacy_latest.acct_session_id, legacy_latest.session_id)
                      <=> COALESCE(cl.acct_session_id, cl.session_id)
                ORDER BY COALESCE(legacy_latest.last_accounting_received_at, legacy_latest.last_accounting_at, legacy_latest.event_at) DESC,
                         legacy_latest.id DESC LIMIT 1))
         ) AS live_sessions,
         (
           SELECT COUNT(*)
           FROM contracts
           WHERE organization_id = ? AND status = 'active' AND deleted_at IS NULL
         ) AS subscriber_base`,
      [req.orgId, req.orgId],
    );
    const live = Number(row?.live_sessions ?? 0);
    const base = Number(row?.subscriber_base ?? 0);
    const pct = base > 0 ? Math.round((live / base) * 100) : 0;
    res.json({
      data: {
        value: live.toLocaleString('en-US'),
        note: base > 0 ? `RADIUS · ${pct}% of base` : 'RADIUS · no active contracts',
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/sites-utilization
 * Per-site device-health signal for the Sites & POPs strip. True uplink
 * utilization has no reliable source yet (link throughput columns are unwritten),
 * so the honest, always-available metric is devices-online / devices-total per
 * site. The frontend renders it as a health bar + status.
 */
async function sitesUtilization(req, res, next) {
  try {
    const [rows] = await db.queryReplica(
      `SELECT s.id, s.name, s.city, s.site_type,
              COUNT(d.id) AS device_count,
              COALESCE(SUM(d.status = 'online'), 0) AS devices_online
       FROM sites s
       LEFT JOIN devices d ON d.site_id = s.id AND d.deleted_at IS NULL
       WHERE s.organization_id = ? AND s.deleted_at IS NULL AND s.status = 'active'
       GROUP BY s.id, s.name, s.city, s.site_type
       ORDER BY s.name
       LIMIT 24`,
      [req.orgId],
    );
    res.json({
      data: rows.map((r) => ({
        id: r.id,
        name: r.name,
        city: r.city,
        site_type: r.site_type,
        device_count: Number(r.device_count),
        devices_online: Number(r.devices_online),
      })),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/dashboard/network-devices
 * Per-device operational feed for the Network Devices table: status, mgmt IP,
 * type, latest CPU (from snmp_metrics), and active-client count (RADIUS sessions
 * correlated to a NAS by management IP). Throughput/uptime have no clean per-device
 * source yet and are returned null so the frontend can render an honest placeholder.
 */
async function networkDevices(req, res, next) {
  try {
    const livenessMinutes = Math.min(Math.max(
      Number.parseInt(process.env.RADIUS_SESSION_LIVENESS_MINUTES || '60', 10) || 60, 1,
    ), 1440);
    const [rows] = await db.queryReplica(
      `SELECT
         d.id, d.name, d.status, d.ip_address, d.type, d.manufacturer, d.model,
         d.role, d.last_poll_error,
         (
           SELECT sm.cpu_usage
           FROM snmp_metrics sm
           WHERE sm.device_id = d.id
             AND sm.cpu_usage IS NOT NULL
             AND sm.polled_at >= NOW() - INTERVAL 24 HOUR
           ORDER BY sm.polled_at DESC
           LIMIT 1
         ) AS cpu,
         (
           SELECT sm.uptime_ticks
           FROM snmp_metrics sm
           WHERE sm.device_id = d.id
             AND sm.uptime_ticks IS NOT NULL
             AND sm.polled_at >= NOW() - INTERVAL 24 HOUR
           ORDER BY sm.polled_at DESC
           LIMIT 1
         ) AS uptime_ticks,
         COALESCE(ac.active_clients, 0) AS clients
       FROM devices d
       LEFT JOIN nas n ON n.ip_address = d.ip_address
         AND n.organization_id <=> d.organization_id AND n.deleted_at IS NULL
       LEFT JOIN (
         SELECT cl.organization_id, cl.nas_id, COUNT(*) AS active_clients
         FROM connection_logs cl
         WHERE cl.event_type IN ('start', 'interim-update')
           AND COALESCE(cl.last_accounting_received_at, cl.last_accounting_at, cl.event_at) >=
               DATE_SUB(NOW(), INTERVAL ${livenessMinutes} MINUTE)
           AND (cl.session_instance_id IS NOT NULL OR cl.id = (
             SELECT legacy_latest.id FROM connection_logs legacy_latest
              WHERE legacy_latest.organization_id = cl.organization_id
                AND legacy_latest.session_instance_id IS NULL
                AND legacy_latest.nas_id <=> cl.nas_id
                AND legacy_latest.username = cl.username
                AND legacy_latest.contract_id = cl.contract_id
                AND COALESCE(legacy_latest.acct_session_id, legacy_latest.session_id)
                    <=> COALESCE(cl.acct_session_id, cl.session_id)
              ORDER BY COALESCE(legacy_latest.last_accounting_received_at, legacy_latest.last_accounting_at, legacy_latest.event_at) DESC,
                       legacy_latest.id DESC LIMIT 1))
         GROUP BY cl.organization_id, cl.nas_id
       ) ac ON ac.nas_id = n.id AND ac.organization_id = d.organization_id
       WHERE d.organization_id = ? AND d.deleted_at IS NULL
       ORDER BY (d.status = 'online') DESC, d.name ASC
       LIMIT 200`,
      [req.orgId],
    );

    // Per-device throughput from raw SNMP octet counters over the last hour.
    // Empty until the SNMP poller has cycled — devices then show tp/sparkline.
    const now = Date.now();
    const TP_HOURS = 1;
    const TP_BUCKETS = 12;
    const [octetRows] = await db.queryReplica(
      `SELECT m.device_id AS device,
              CONCAT(m.device_id, ':', m.interface_id) AS iface,
              UNIX_TIMESTAMP(m.polled_at) * 1000 AS t,
              m.if_in_octets AS inO, m.if_out_octets AS outO
       FROM snmp_metrics m
       JOIN devices d ON d.id = m.device_id
       WHERE d.organization_id = ?
         AND d.deleted_at IS NULL
         AND m.interface_id IS NOT NULL
         AND m.if_in_octets IS NOT NULL AND m.if_out_octets IS NOT NULL
         AND m.polled_at >= NOW() - INTERVAL ? HOUR
       ORDER BY m.polled_at DESC
       LIMIT 20000`,
      [req.orgId, TP_HOURS],
    );
    const perDevice = deviceThroughput(
      octetRows.map((r) => ({ device: r.device, iface: r.iface, t: Number(r.t), inO: Number(r.inO), outO: Number(r.outO) })),
      { fromMs: now - TP_HOURS * 3600 * 1000, toMs: now, buckets: TP_BUCKETS },
    );

    res.json({
      data: rows.map((r) => {
        const dt = perDevice[String(r.id)];
        return {
          id: r.id,
          name: r.name,
          status: r.status,
          ip_address: r.ip_address,
          type: r.type,
          manufacturer: r.manufacturer,
          model: r.model,
          role: r.role,
          last_poll_error: r.last_poll_error,
          cpu: (r.cpu === null || r.cpu === undefined) ? null : Number(r.cpu),
          uptime_ticks: (r.uptime_ticks === null || r.uptime_ticks === undefined) ? null : Number(r.uptime_ticks),
          clients: Number(r.clients),
          tp_bps: dt ? dt.tp_bps : null,
          spark: dt ? dt.series : null,
        };
      }),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { SUMMARY_BLOCKS, summary, revenue, mrr, deviceHealth, overdue, throughput, liveSessions, sitesUtilization, networkDevices };
