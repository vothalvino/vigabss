// =============================================================================
// VigaBSS — sending a router's RADIUS through its WireGuard tunnel
// =============================================================================
// A router registered by its own address ("direct") sends RADIUS to this
// server's public address. RouterOS takes only an IP address there, never a
// name, so when the installation moves to another server (a standby made the
// main server) every such router has to be changed by hand.
//
// A router that reaches the server through its tunnel has no such problem:
// the tunnel dials the installation's name, and the server's address inside
// the tunnel is the same on every server. The RADIUS server knows a router by
// the address its packets come from, so moving a router means two things that
// must happen together:
//
//   1. the router sends RADIUS to the server's tunnel address;
//   2. the router is registered by its own tunnel address (which is what
//      "behind NAT" registration has always been), so that its packets are
//      recognised and disconnect messages go back the same way.
//
// With RouterOS API access the first is done here, over the tunnel itself —
// which also proves the tunnel works before anything is changed. Without it
// the operator changes the router and confirms; the tunnel must then have
// been heard from in the last few minutes.
// =============================================================================

const db = require('../config/database');
const config = require('../config');
const wireguard = require('./wireguardServerService');
const routerProvisioning = require('./routerProvisioningService');
const { AppError } = require('../utils/errors');

const HANDSHAKE_FRESH_SECONDS = 180;
const refuse = (status, code, message) => new AppError(message, status, code);

async function tunnelOf(nas) {
  const [rows] = await db.query(
    'SELECT tunnel_address, nas_public_key FROM nas_wg_tunnels WHERE nas_id = ? AND organization_id <=> ? AND deleted_at IS NULL LIMIT 1',
    [nas.id, nas.organization_id ?? null],
  );
  return rows[0] || null;
}

async function tunnelHeardFrom(tunnel, now = Date.now()) {
  const peers = await wireguard.readPeerHandshakes(config.wireguard.serverInterface).catch(() => ({}));
  const last = Number(peers?.[tunnel.nas_public_key]?.lastHandshakeUnix || 0);
  return last > 0 && now / 1000 - last <= HANDSHAKE_FRESH_SECONDS;
}

/**
 * @param {object} nas     the NAS row, with its secret and API settings
 * @param {{manual?: boolean}} opts  manual: the operator changed the router by hand
 * @returns {Promise<{ip_address: string, previous_ip_address: string, radius_address: string,
 *                    pushed: boolean, other_radius_clients: number}>}
 */
async function moveToTunnel(nas, { manual = false } = {}) {
  if ((nas.access_mode ?? 'direct') !== 'direct') {
    throw refuse(409, 'ALREADY_THROUGH_TUNNEL', 'This router already reaches the server through its tunnel');
  }
  if (!config.wireguard.serverEnabled) {
    throw refuse(409, 'WIREGUARD_OFF', 'The WireGuard server is turned off. Turn it on under Settings first');
  }
  const tunnel = await tunnelOf(nas);
  if (!tunnel) throw refuse(409, 'NO_TUNNEL', 'This router has no tunnel yet. Set the tunnel up first');
  const radiusAddress = wireguard.serverTunnelIp();

  let pushed = false;
  let otherClients = 0;
  if (nas.api_username && !manual) {
    let result;
    try {
      // Over the tunnel, not the registered address: if this answers, the
      // tunnel carries traffic both ways.
      result = await routerProvisioning.pointRadiusAt({ ...nas, ip_address: tunnel.tunnel_address }, radiusAddress);
    } catch (err) {
      if (err.routerUnreachable) {
        throw refuse(409, 'TUNNEL_DOWN', 'The router did not answer through its tunnel. Set the tunnel up and check it connects, then try again');
      }
      throw err;
    }
    pushed = true;
    otherClients = result.otherClients;
  } else {
    if (!manual) {
      throw refuse(422, 'MANUAL_CHANGE_REQUIRED', `This router is not managed through its API. Set its RADIUS server to ${radiusAddress} yourself, then confirm`);
    }
    if (!await tunnelHeardFrom(tunnel)) {
      throw refuse(409, 'TUNNEL_DOWN', 'The tunnel has not been heard from in the last few minutes. Check that it connects, then try again');
    }
  }

  const [result] = await db.query(
    "UPDATE nas SET access_mode = 'nated', ip_address = ? WHERE id = ? AND organization_id <=> ? AND access_mode = 'direct' AND deleted_at IS NULL",
    [tunnel.tunnel_address, nas.id, nas.organization_id ?? null],
  );
  if (result.affectedRows !== 1) throw refuse(409, 'ALREADY_THROUGH_TUNNEL', 'This router was changed by someone else meanwhile. Reload the page');
  require('./tenantNasResolverService').invalidateNasRoutingCache();

  return {
    ip_address: tunnel.tunnel_address,
    previous_ip_address: nas.ip_address,
    radius_address: radiusAddress,
    pushed,
    other_radius_clients: otherClients,
  };
}

/**
 * Routers that would have to be changed by hand after a switch-over: active,
 * registered by their own address. For the Standby servers page.
 */
async function routersOutsideTunnel() {
  const [rows] = await db.query(
    `SELECT n.id, n.name, n.organization_id
       FROM nas n
      WHERE n.status = 'active' AND n.deleted_at IS NULL AND n.access_mode = 'direct'
      ORDER BY n.name LIMIT 500`,
  );
  const [[{ total }]] = await db.query(
    "SELECT COUNT(*) AS total FROM nas n WHERE n.status = 'active' AND n.deleted_at IS NULL",
  );
  return { total: Number(total), outside_tunnel: rows.length, routers: rows.slice(0, 50).map((r) => ({ id: r.id, name: r.name })) };
}

const OUTCOME_OF = {
  MANUAL_CHANGE_REQUIRED: 'manual', NO_TUNNEL: 'no_tunnel', TUNNEL_DOWN: 'tunnel_down', ALREADY_THROUGH_TUNNEL: 'moved_meanwhile',
};
const MOVE_ALL_LIMIT = 500;
const MOVE_ALL_AT_ONCE = 5;

/**
 * Move every active router that is still outside the tunnel, a few at a time.
 * Only routers this server can change itself are moved: one without API
 * access needs a person at the router, and is reported as such. One router
 * failing never stops the others.
 *
 * @param {{userId?: number, ipAddress?: string, userAgent?: string}} actor  for the audit log
 * @returns {Promise<{moved: number, left: number, results: Array<{id: number, name: string, outcome: string}>, organizations: Array<number|null>}>}
 */
async function moveAllToTunnel(actor = {}) {
  if (!config.wireguard.serverEnabled) {
    throw refuse(409, 'WIREGUARD_OFF', 'The WireGuard server is turned off. Turn it on under Settings first');
  }
  const Nas = require('../models/Nas');
  const auditLog = require('./auditLog');
  const [rows] = await db.query(
    `SELECT n.id, n.name, n.organization_id
       FROM nas n
      WHERE n.status = 'active' AND n.deleted_at IS NULL AND n.access_mode = 'direct'
      ORDER BY n.name LIMIT ${MOVE_ALL_LIMIT}`,
  );

  const results = new Array(rows.length);
  const one = async (row, index) => {
    let outcome;
    try {
      const nas = await Nas.findById(row.id, row.organization_id ?? Nas.UNSCOPED);
      if (!nas) outcome = 'moved_meanwhile';
      else {
        const out = await moveToTunnel(nas);
        outcome = 'moved';
        await auditLog.log({
          userId: actor.userId, organizationId: nas.organization_id ?? null, action: 'update',
          tableName: 'nas', recordId: nas.id,
          oldValues: { access_mode: 'direct', ip_address: out.previous_ip_address },
          newValues: { access_mode: 'nated', ip_address: out.ip_address },
          ipAddress: actor.ipAddress, userAgent: actor.userAgent,
        });
      }
    } catch (err) {
      outcome = OUTCOME_OF[err.code] || 'failed';
    }
    results[index] = { id: row.id, name: row.name, outcome };
  };
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const index = next;
      next += 1;
      await one(rows[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MOVE_ALL_AT_ONCE, rows.length) }, worker));

  const moved = results.filter((r) => r.outcome === 'moved' || r.outcome === 'moved_meanwhile').length;
  return { moved, left: results.length - moved, results, organizations: [...new Set(rows.map((r) => r.organization_id))] };
}

/** True when the address is the server's own address inside the tunnel network. */
function isHubTunnelAddress(address) {
  try { return String(address || '').trim() === wireguard.serverTunnelIp(); } catch (_err) { return false; }
}

module.exports = { moveToTunnel, moveAllToTunnel, routersOutsideTunnel, isHubTunnelAddress, HANDSHAKE_FRESH_SECONDS };
