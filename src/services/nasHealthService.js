// =============================================================================
// VigaBSS 5.0 — NAS Health Service
// =============================================================================
// Probes NAS devices via RADIUS Status-Server (RFC 5997, code 12) and records
// health transitions in the nas table. Emits named events on status change.
// =============================================================================

const crypto = require('crypto');
const dgram = require('dgram');
const net = require('net');
const db = require('../config/database');
const wireguard = require('./wireguardServerService');
const { orgScopeFilter } = require('./organizationFanOut');
const { assertManagementTarget } = require('../utils/managementTarget');
const logger = require('../utils/logger').child({ service: 'nasHealth' });

const PROBE_CONCURRENCY = 10;

// ---------------------------------------------------------------------------
// Status-Server packet construction
// ---------------------------------------------------------------------------

/**
 * Build a RADIUS Status-Server packet (code 12) including the required
 * Message-Authenticator attribute (type 80) as mandated by RFC 5997.
 *
 * Message-Authenticator for Status-Server is computed as:
 *   HMAC-MD5(packet, secret) with the Message-Authenticator field zeroed.
 *
 * Note: MD5 / HMAC-MD5 are mandated by the RADIUS protocol specs (RFC 2869,
 * RFC 5997) — this is not a free algorithmic choice.
 *
 * @param {string} secret - shared RADIUS secret
 * @returns {Buffer} fully authenticated Status-Server packet
 */
function buildStatusServerPacket(secret, identifier = crypto.randomInt(0, 256)) {

  // Message-Authenticator attribute: type=80, length=18, value=16 zero bytes (placeholder)
  const msgAuthAttr = Buffer.alloc(18);
  msgAuthAttr[0] = 80;   // Type: Message-Authenticator
  msgAuthAttr[1] = 18;   // Length: 2 + 16
  // value bytes are already zeroed

  // Request Authenticator — all zeros for Status-Server per RFC 5997
  const requestAuthenticator = Buffer.alloc(16, 0);

  const totalLength = 20 + msgAuthAttr.length;
  const packet = Buffer.alloc(totalLength);
  packet[0] = 12;   // Code: Status-Server
  packet[1] = identifier;
  packet.writeUInt16BE(totalLength, 2);
  requestAuthenticator.copy(packet, 4);
  msgAuthAttr.copy(packet, 20);

  // Compute HMAC-MD5 over the packet with Message-Authenticator zeroed (already is)
  const hmac = crypto.createHmac('md5', Buffer.from(secret, 'utf8'));
  hmac.update(packet);
  const mac = hmac.digest();

  // Overwrite the placeholder zeros with the actual HMAC
  mac.copy(packet, 22);  // offset 20 (type+len) + 2 = 22

  return packet;
}

/**
 * Whether a datagram is the NAS's authenticated reply to our Status-Server
 * (NET-32): it must come from the probed address and port, echo our
 * identifier, carry a consistent length, and hold the Response Authenticator
 * MD5(Code | Identifier | Length | Request Authenticator | Attributes | Secret).
 * Our Request Authenticator is all zeros (RFC 5997).
 */
function isAuthenticReply(msg, rinfo, { address, port, identifier, secret }) {
  if (!Buffer.isBuffer(msg) || msg.length < 20) return false;
  if (!rinfo || rinfo.address !== address || rinfo.port !== port) return false;
  if (msg[1] !== identifier) return false;
  const length = msg.readUInt16BE(2);
  if (length < 20 || length > msg.length) return false;
  const expected = crypto.createHash('md5')
    .update(msg.subarray(0, 4))
    .update(Buffer.alloc(16, 0))
    .update(msg.subarray(20, length))
    .update(Buffer.from(secret, 'utf8'))
    .digest();
  return crypto.timingSafeEqual(expected, msg.subarray(4, 20));
}

// ---------------------------------------------------------------------------
// Single NAS probe
// ---------------------------------------------------------------------------

/**
 * Probe a single NAS device using RADIUS Status-Server (RFC 5997, code 12).
 *
 * Sends the Status-Server packet to the NAS CoA port (default 3799).
 * A response code of 2 (Access-Accept) indicates the NAS is reachable.
 * Timeout (5 s) or socket error indicates the NAS is unreachable.
 *
 * @param {{ id: number, ip_address: string, coa_port: number|null, secret: string }} nas
 * @returns {Promise<{ up: boolean, responseCode: number|null, responseMs: number }>}
 */
function probeNas(nas) {
  return new Promise((resolve) => {
    if (!nas.secret) {
      logger.warn({ nasId: nas.id, ip: nas.ip_address }, 'NAS RADIUS secret not configured — skipping probe');
      resolve({ up: false, responseCode: null, responseMs: 0 });
      return;
    }

    const port = nas.coa_port || 3799;
    const startMs = Date.now();
    const socket = dgram.createSocket('udp4');

    const finish = (up, responseCode) => {
      const responseMs = Date.now() - startMs;
      resolve({ up, responseCode, responseMs });
    };

    const timer = setTimeout(() => {
      socket.close();
      logger.debug({ nasId: nas.id, ip: nas.ip_address, port }, 'NAS probe timed out');
      finish(false, null);
    }, 5000);

    const identifier = crypto.randomInt(0, 256);
    socket.on('message', (msg, rinfo) => {
      // Anything else on the socket (a spoofed or stray datagram) is ignored;
      // the probe keeps waiting until the timeout.
      if (!isAuthenticReply(msg, rinfo, { address: nas.ip_address, port, identifier, secret: nas.secret })) {
        logger.debug({ nasId: nas.id, from: rinfo?.address }, 'Ignored an unauthenticated NAS probe reply');
        return;
      }
      clearTimeout(timer);
      socket.close();
      const responseCode = msg[0];
      // Access-Accept (2) = NAS alive; other codes (3=Access-Reject) also indicate reachability
      const up = responseCode === 2 || responseCode === 3;
      logger.debug({ nasId: nas.id, ip: nas.ip_address, responseCode }, 'NAS probe response received');
      finish(up, responseCode);
    });

    socket.on('error', (err) => {
      clearTimeout(timer);
      socket.close();
      logger.debug({ nasId: nas.id, ip: nas.ip_address, err: err.message }, 'NAS probe socket error');
      finish(false, null);
    });

    let packet;
    try {
      packet = buildStatusServerPacket(nas.secret, identifier);
    } catch (err) {
      clearTimeout(timer);
      socket.close();
      logger.error({ nasId: nas.id, err: err.message }, 'Failed to build Status-Server packet');
      finish(false, null);
      return;
    }

    socket.send(packet, port, nas.ip_address);
  });
}

// ---------------------------------------------------------------------------
// Other signs of life
// ---------------------------------------------------------------------------
// RouterOS does not answer Status-Server at all, so silence on that probe says
// nothing about a MikroTik. Before a router is called down it is given three
// more chances to show it is there.

const CONNECT_TIMEOUT_MS = 3000;
const HANDSHAKE_FRESH_SECONDS = 180;
// Longer than the 5-minute accounting interval the router setup writes.
const ACCOUNTING_FRESH_MINUTES = 10;

/**
 * Whether something at the address answers a TCP connection to the RouterOS
 * API port. A refusal counts: it comes from the router itself. Silence and
 * "unreachable" do not.
 */
async function answersTcp(host, port) {
  assertManagementTarget(host, 'host');
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const finish = (up) => {
      clearTimeout(timer);
      socket.destroy();
      resolve(up);
    };
    const timer = setTimeout(() => finish(false), CONNECT_TIMEOUT_MS);
    socket.once('connect', () => finish(true));
    socket.once('error', (err) => finish(err.code === 'ECONNREFUSED'));
  });
}

/** The tunnel exchanged keys in the last 3 minutes (it does every 2 while it is up). */
async function tunnelIsUp(nas) {
  const [rows] = await db.query(
    'SELECT id, organization_id, nas_public_key, last_handshake_at FROM nas_wg_tunnels WHERE nas_id = ? AND organization_id = ? AND deleted_at IS NULL LIMIT 1',
    [nas.id, nas.organization_id],
  );
  if (!rows[0]) return false;
  const last = await wireguard.lastNasHandshake(rows[0]);
  return Boolean(last) && Date.now() - last.getTime() <= HANDSHAKE_FRESH_SECONDS * 1000;
}

/** The router reported a customer's session lately. */
async function reportedLately(nas) {
  const [rows] = await db.query(
    `SELECT 1 FROM connection_logs
      WHERE organization_id = ? AND nas_id = ?
        AND last_accounting_received_at >= DATE_SUB(NOW(), INTERVAL ${ACCOUNTING_FRESH_MINUTES} MINUTE)
      LIMIT 1`,
    [nas.organization_id, nas.id],
  );
  return rows.length > 0;
}

/** Status-Server first, then the other signs of life; down only when all are silent. */
async function checkNas(nas) {
  const probe = await probeNas(nas);
  if (probe.up) return probe;
  const signs = [
    ['api', () => answersTcp(nas.ip_address, nas.api_port || (nas.api_use_tls ? 8729 : 8728))],
    ['tunnel', () => tunnelIsUp(nas)],
    ['accounting', () => reportedLately(nas)],
  ];
  for (const [sign, check] of signs) {
    let up = false;
    try {
      up = await check();
    } catch (err) {
      logger.warn({ nasId: nas.id, sign, err: err.message }, 'NAS sign of life could not be checked');
    }
    if (up) {
      logger.debug({ nasId: nas.id, sign }, 'NAS is up although Status-Server got no answer');
      return { ...probe, up: true };
    }
  }
  return probe;
}

// ---------------------------------------------------------------------------
// Event emission (lazy — eventBus may not exist in all deployments)
// ---------------------------------------------------------------------------

/**
 * Emit a named event via eventBus if available; otherwise just log.
 * @param {string} event - e.g. 'nas.down' | 'nas.up'
 * @param {object} payload
 */
function emitEvent(event, payload) {
  try {
    const { emit } = require('./eventBus');
    emit(event, payload);
  } catch {
    // eventBus is optional — log the transition instead
    logger.info({ event, ...payload }, `NAS health event: ${event}`);
  }
}

// ---------------------------------------------------------------------------
// Batch health check run
// ---------------------------------------------------------------------------

/**
 * Run health checks for all active NAS devices (or a single organisation's NAS).
 *
 * For each NAS:
 *  1. Probes via RADIUS Status-Server, then looks for other signs of life
 *  2. Determines new health_status ('up' | 'down')
 *  3. Detects status transitions and emits 'nas.up' / 'nas.down' events
 *  4. Updates health_status and last_health_check_at in the nas table
 *
 * @param {number|null} [organizationId=null] - scope to a single org, or null for all
 * @param {object} [opts]
 * @param {number} [opts.nasId] - check only this NAS
 * @returns {Promise<{checked: number, up: number, down: number, transitions: Array<{id:number,from:string,to:string}>}>}
 */
async function runHealthChecks(organizationId = null, { nasId } = {}) {
  const { sql: scopeFilter, params } = orgScopeFilter('organization_id', organizationId);
  let orgFilter = scopeFilter;
  if (nasId !== undefined) {
    orgFilter += ' AND id = ?';
    params.push(nasId);
  }

  const [nasDevices] = await db.query(
    `SELECT id, ip_address, coa_port, api_port, api_use_tls, secret, health_status, organization_id
     FROM nas
     WHERE status = 'active'${orgFilter}`,
    params,
  );

  logger.info({ count: nasDevices.length, organizationId }, 'Starting NAS health checks');

  let upCount = 0;
  let downCount = 0;
  const transitions = [];

  // Probe concurrently with a bound: one at a time, a fleet of silent NAS took
  // 5 s each and stretched the 5-minute task (NET-32).
  const results = new Array(nasDevices.length);
  let next = 0;
  async function worker() {
    while (next < nasDevices.length) {
      const index = next++;
      try {
        results[index] = await checkNas(nasDevices[index]);
      } catch (err) {
        logger.error({ nasId: nasDevices[index].id, err: err.message }, 'Unexpected error probing NAS');
        results[index] = { up: false, responseCode: null, responseMs: 0 };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, nasDevices.length) }, worker));

  for (const [index, nas] of nasDevices.entries()) {
    const probeResult = results[index];

    const newStatus = probeResult.up ? 'up' : 'down';
    const previousStatus = nas.health_status || null;

    if (newStatus === 'up') {
      upCount++;
    } else {
      downCount++;
    }

    // Detect and record transitions
    if (previousStatus !== null && previousStatus !== newStatus) {
      transitions.push({ id: nas.id, from: previousStatus, to: newStatus });

      if (newStatus === 'down') {
        logger.warn(
          { nasId: nas.id, ip: nas.ip_address, responseMs: probeResult.responseMs },
          'NAS transitioned to DOWN',
        );
        emitEvent('nas.down', {
          nas_id: nas.id,
          ip_address: nas.ip_address,
          organization_id: nas.organization_id,
        });
      } else {
        logger.info(
          { nasId: nas.id, ip: nas.ip_address, responseMs: probeResult.responseMs },
          'NAS transitioned to UP',
        );
        emitEvent('nas.up', {
          nas_id: nas.id,
          ip_address: nas.ip_address,
          organization_id: nas.organization_id,
          responseMs: probeResult.responseMs,
        });
      }
    }

    // Persist result
    try {
      await db.query(
        'UPDATE nas SET health_status = ?, last_health_check_at = NOW() WHERE id = ?',
        [newStatus, nas.id],
      );
    } catch (err) {
      logger.error({ nasId: nas.id, err: err.message }, 'Failed to update NAS health_status');
    }
  }

  const summary = {
    checked: nasDevices.length,
    up: upCount,
    down: downCount,
    transitions,
  };

  logger.info(summary, 'NAS health checks completed');
  return summary;
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

module.exports = { probeNas, runHealthChecks, isAuthenticReply, buildStatusServerPacket };
