// =============================================================================
// VigaBSS 5.0 — WireGuard Provisioning Service (per-NAS, Part 1)
// =============================================================================
// Orchestrates the per-NAS WireGuard tunnel lifecycle:
//   provisionDesiredState  DB + host-side sync only (no router I/O). Idempotent.
//   bootstrap              Try RouterOS API → on reachability fail, return snippet.
//   discoverSubnets        Read connected subnets from the router (read-only).
//   confirmRoutes          Commit confirmed CIDRs; re-sync host peer + user scopes.
//   buildSnippet           Generate paste-once RouterOS CLI (WG-only writes).
//
// HARD CONSTRAINT: this service NEVER writes /ip/service or /ip/firewall on the
// router. The only allowed RouterOS writes are: /interface/wireguard,
// /ip/address, /interface/wireguard/peers (done via routerosService helpers).
//
// Mirror of routerProvisioningService.js: reuses nasToConn, emits steps[].
// RouterOS 7 native /interface/wireguard only — no v6 fallbacks.
// =============================================================================

'use strict';

const net = require('net');
const ros = require('./routerosService');
const wg = require('./wireguardServerService');
const { nasToConn } = require('./routerProvisioningService');
const NasWgTunnel = require('../models/NasWgTunnel');
const { encrypt, decrypt } = require('../utils/encryption');
const { ValidationError, ConflictError } = require('../utils/errors');
const config = require('../config');
const db = require('../config/database');
const logger = require('../utils/logger').child({ service: 'wgProvisioningService' });

// =============================================================================
// Internal helpers
// =============================================================================

/**
 * Safely parse a MySQL JSON column value that may arrive as a string or already
 * as an array (mysql2 auto-parses JSON columns in some configurations).
 *
 * @param {string|any[]|null} value
 * @param {any} fallback
 * @returns {any}
 */
function parseJsonField(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch (_) { return fallback; }
  }
  return value;
}

/**
 * Convert a dotted-quad IPv4 string to an unsigned 32-bit integer.
 * @param {string} ip
 * @returns {number}
 */
function ipToInt(ip) {
  const parts = ip.split('.').map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/**
 * Test whether a CIDR block contains a given IP address.
 * @param {string} cidr  e.g. '192.168.1.0/24'
 * @param {string} ip    e.g. '192.168.1.5'
 * @returns {boolean}
 */
function subnetContainsIp(cidr, ip) {
  const [netIp, prefixStr] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);
  // /0 means any IP; avoid the UB of <<32
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipToInt(netIp) & mask) === (ipToInt(ip) & mask);
}

/**
 * Test whether two CIDR blocks overlap (one is a subset/superset of the other
 * or they share any host addresses). Uses the common network-address comparison
 * at the shorter of the two prefix lengths.
 *
 * @param {string} cidrA
 * @param {string} cidrB
 * @returns {boolean}
 */
function overlapsSubnet(cidrA, cidrB) {
  const [ipA, prefA] = cidrA.split('/');
  const [ipB, prefB] = cidrB.split('/');
  const minPrefix = Math.min(parseInt(prefA, 10), parseInt(prefB, 10));
  const mask = minPrefix === 0 ? 0 : (~0 << (32 - minPrefix)) >>> 0;
  return (ipToInt(ipA) & mask) === (ipToInt(ipB) & mask);
}

/** A value as a quoted RouterOS CLI string. */
function rosQuote(value) {
  return `"${String(value).replace(/[\\"$]/g, (c) => `\\${c}`)}"`;
}

/**
 * What the paste-once script should set for RADIUS, or null. Only for a router
 * registered by its tunnel address: RADIUS from any other router arrives from
 * an address this server would not recognise through the tunnel.
 */
function snippetRadius(nas) {
  if (nas.access_mode !== 'nated' || !nas.secret) return null;
  return { address: wg.serverTunnelIp(), secret: nas.secret, coaPort: nas.coa_port || 3799 };
}

/**
 * Assemble a paste-once RouterOS CLI snippet from pre-resolved tunnel fields.
 * SECURITY: privateKey appears in the snippet (needed for NAS config) but is
 * NEVER emitted to the application logger.
 *
 * @param {{ id: number, interface_name: string, tunnel_address: string }} tunnel
 * @param {{ endpoint: string, port: number, publicKey: string,
 *            subnet: string, keepalive: number }} serverCfg
 * @param {string} privateKey Plaintext NAS private key (decrypted from DB)
 * @returns {string}
 */
const TUNNEL_WATCH_NAME = 'vigabss-tunnel-watch';
const TUNNEL_WATCH_INTERVAL = '10m';
const TUNNEL_WATCH_POLICY = 'read,write,test';
// Counted from midnight, so the task runs on round minutes (:00, :10, :20)
// instead of every 10 minutes from the second it was added.
const TUNNEL_WATCH_START = '00:00:00';

/**
 * The RouterOS script of the tunnel watch, or null when the server is given
 * as an IP address (there is no name to look up again).
 */
function tunnelWatchScript(endpoint) {
  if (!endpoint || net.isIP(endpoint)) return null;
  return ':local p [/interface/wireguard/peers/find comment="vigabss-server"]; '
    + ':if ([:len $p] > 0) do={ :local h [/interface/wireguard/peers/get $p last-handshake]; '
    + ':local stale true; :if ([:typeof $h] = "time") do={ :set stale ($h > 5m) }; '
    + `:if ($stale) do={ /interface/wireguard/peers/set $p endpoint-address=${endpoint} } }`;
}

// The networks behind the router get no route here: they are the router's own,
// and a route through the tunnel would send their traffic to the server.
function assembleSnippet(tunnel, serverCfg, privateKey, radius = null) {
  const ifaceName = tunnel.interface_name || `vigabss-nas-${tunnel.id}`;
  const tunnelIp  = tunnel.tunnel_address;

  const lines = [
    '# =================================================================',
    '# VigaBSS WireGuard — paste-once RouterOS CLI bootstrap',
    '# IMPORTANT: only /interface/wireguard, /ip/address, routes and, for a',
    '# router behind NAT, its RADIUS settings are written. Winbox (port 8291),',
    '# /ip/service, and /ip/firewall are NOT touched.',
    '# =================================================================',
    '',
    '# 1. Create the WireGuard interface (NAS dials out — no listen-port)',
    // Keys are quoted: a base64 key ends in "=", which RouterOS reads as the
    // start of another setting and refuses ("expected end of command").
    `/interface/wireguard/add name=${ifaceName} private-key=${rosQuote(privateKey)} comment=vigabss-server`,
    '',
    '# 2. Assign the tunnel /32 address',
    `/ip/address/add interface=${ifaceName} address=${tunnelIp}/32`,
    '',
    '# 3. Add the VigaBSS hub as a peer (NAS dials out)',
    `/interface/wireguard/peers/add interface=${ifaceName} \\`,
    `  public-key=${rosQuote(serverCfg.publicKey)} \\`,
    `  endpoint-address=${serverCfg.endpoint} \\`,
    `  endpoint-port=${serverCfg.port} \\`,
    `  allowed-address=${serverCfg.subnet} \\`,
    `  persistent-keepalive=${serverCfg.keepalive} \\`,
    '  comment=vigabss-server',
  ];

  // 4. Return route — RouterOS 7 does NOT auto-create routes from a peer's
  // allowed-address, so the NAS must have an explicit route for the VigaBSS hub
  // subnet back via the WireGuard interface. Without this, reply traffic from the
  // NAS to the hub's masqueraded source (10.255.0.1) exits via the WAN and is lost.
  lines.push('');
  lines.push('# 4. Return route — NAS must route the VigaBSS hub subnet via the WG interface');
  lines.push(`/ip/route/add dst-address=${serverCfg.subnet} gateway=${ifaceName} comment=vigabss-hub-return`);

  // RADIUS, for a router registered by its tunnel address: one paste then
  // leaves it authenticating against this server with nothing else to do on
  // the router. The same three settings Seed writes over the API.
  if (radius) {
    lines.push('');
    lines.push('# RADIUS through the tunnel: sign-in, accounting and disconnect messages');
    lines.push(`/radius/add service=ppp address=${radius.address} secret=${rosQuote(radius.secret)} \\`);
    lines.push(`  authentication-port=1812 accounting-port=1813 src-address=${tunnelIp} comment=vigabss-radius`);
    lines.push(`/radius/incoming/set accept=yes port=${radius.coaPort}`);
    lines.push('/ppp/aaa/set use-radius=yes accounting=yes interim-update=5m');
  }

  // A router looks the server's name up when the peer is set and then keeps
  // the address it got. After the installation moves to another server (a
  // switch-over to a standby) the name leads elsewhere, but the router would
  // go on calling the old address. Every 10 minutes this sets the name again
  // when the tunnel has been silent, which makes the router look it up anew.
  // Nothing to do when the server is given as an IP address.
  const watch = tunnelWatchScript(serverCfg.endpoint);
  if (watch) {
    lines.push('');
    lines.push('# Follow the server when its name moves to another address: every 10 minutes,');
    lines.push('# if the tunnel has been silent for 5, look the name up again');
    lines.push(`/system/scheduler/add name=${TUNNEL_WATCH_NAME} interval=${TUNNEL_WATCH_INTERVAL} start-time=${TUNNEL_WATCH_START} policy=${TUNNEL_WATCH_POLICY} comment=vigabss-server \\`);
    lines.push(`  on-event=${rosQuote(watch)}`);
  }

  return lines.join('\n');
}

// =============================================================================
// Load tunnel for a NAS (shared by multiple fns)
// =============================================================================

/**
 * @param {number} nasId
 * @returns {Promise<object|null>}
 */
async function loadTunnel(nasId) {
  const [rows] = await db.query(
    'SELECT * FROM nas_wg_tunnels WHERE nas_id = ? AND deleted_at IS NULL LIMIT 1',
    [nasId],
  );
  return rows[0] || null;
}

// =============================================================================
// provisionDesiredState
// =============================================================================

/**
 * Ensure the DB record and host-side WG peer exist for a NAS.
 *
 * DB + local-host only — no RouterOS API calls. Safe to call at any time,
 * including when the router is offline. Idempotent: if a live tunnel record
 * already exists, the existing keypair and tunnel IP are reused.
 *
 * @param {object} nas  NAS row from `nas` table
 * @param {object} [opts]
 * @param {string} [opts.preallocatedTunnelIp]  When provided, use this tunnel IP
 *   instead of calling allocateTunnelIp(). Used for NATed NAS creates where the
 *   tunnel IP was pre-allocated and written to nas.ip_address before insert.
 * @returns {Promise<{ tunnel: object, steps: Array<{step,status,detail}> }>}
 */
async function provisionDesiredState(nas, opts = {}) {
  const steps = [];
  const record = (step, status, detail) => steps.push({ step, status, detail });
  const { preallocatedTunnelIp } = opts;

  let tunnel = await loadTunnel(nas.id);

  if (tunnel) {
    // Reuse existing record — idempotent
    record('keypair', 'exists', `Reusing keypair for tunnel IP ${tunnel.tunnel_address}`);
  } else {
    // Generate keypair and allocate tunnel IP.
    // For NATed NAS creates, the tunnel IP was pre-allocated by the route handler
    // (and written to nas.ip_address) — reuse it here so ip_address == tunnel_address.
    const { privateKey, publicKey } = wg.generateKeypair();
    // For a NATed NAS, ip_address IS its tunnel address (assigned at create). On the
    // deferred/bootstrap path preallocatedTunnelIp is absent, so reuse ip_address
    // instead of allocating a fresh one — otherwise tunnel_address would drift from
    // ip_address and break the RADIUS/RouterOS-API host. A direct NAS (ip_address =
    // the real device IP) always allocates a separate tunnel IP.
    const tunnelIp = preallocatedTunnelIp
      || (nas.access_mode === 'nated' && nas.ip_address ? nas.ip_address : await wg.allocateTunnelIp());

    const tunnelData = {
      organization_id: nas.organization_id || null,
      nas_id: nas.id,
      interface_name: `vigabss-nas-${nas.id}`,
      tunnel_address: tunnelIp,
      nas_public_key: publicKey,
      nas_private_key_encrypted: encrypt(privateKey),
      nas_config_method: 'manual',
      routed_subnets: JSON.stringify([]),
      state: 'pending',
      server_peer_synced: 0,
    };

    tunnel = await NasWgTunnel.create(tunnelData);
    // SECURITY: privateKey is NOT logged.
    record('keypair', 'created', `Keypair generated; tunnel IP ${tunnelIp}`);
  }

  // Sync host-side peer (/32 only; subnets are added later via confirmRoutes)
  const subnets = storedRoutedSubnets(tunnel.routed_subnets);
  const syncResult = await wg.syncPeer({
    publicKey: tunnel.nas_public_key,
    tunnelIp: tunnel.tunnel_address,
    subnets,
  });

  if (syncResult.applied) {
    await db.query(
      'UPDATE nas_wg_tunnels SET server_peer_synced = 1 WHERE id = ?',
      [tunnel.id],
    );
    record('syncPeer', 'ok', `Host wg-vigabss peer synced for ${tunnel.tunnel_address}/32`);
  } else {
    record('syncPeer', 'skipped', syncResult.reason || 'WireGuard hub is disabled');
  }

  logger.info(
    { nasId: nas.id, tunnelId: tunnel.id, tunnelIp: tunnel.tunnel_address },
    'wgProvisioningService: provisionDesiredState complete',
  );
  return { tunnel, steps };
}

// =============================================================================
// bootstrap
// =============================================================================

/**
 * Bootstrap the WireGuard tunnel on the router via the RouterOS API.
 *
 * Tries three ordered API writes (interface → address → peer). Error handling:
 *   • routerUnreachable → no throw; returns { method:'snippet', snippet, steps }
 *     with HTTP-200 semantics — the caller must surface the snippet to the admin.
 *     DB state is set to method='snippet', state='manual'.
 *   • routerAuthFailed / ValidationError → propagate (422 at the route layer).
 *   • Any other error propagates; the route maps unknown errors to 502.
 *
 * Idempotent: re-running applies the same RouterOS commands (upsert by name/comment).
 *
 * @param {object} nas  NAS row (must have api_username + api_password_encrypted)
 * @returns {Promise<{ method: 'api'|'snippet', snippet?: string,
 *                     steps: Array<{step,status,detail}>, tunnel?: object }>}
 */
async function bootstrap(nas) {
  const steps = [];

  // Ensure a tunnel record exists before touching the router
  let tunnel = await loadTunnel(nas.id);
  if (!tunnel) {
    const provisioned = await provisionDesiredState(nas);
    tunnel = provisioned.tunnel;
    steps.push(...provisioned.steps);
  }

  const ifaceName  = tunnel.interface_name || `vigabss-nas-${nas.id}`;
  const tunnelIp   = tunnel.tunnel_address;
  // SECURITY: privateKey is decrypted for use in RouterOS API calls and the
  // snippet body but is NEVER logged.
  const privateKey = decrypt(tunnel.nas_private_key_encrypted);

  const serverCfg = {
    endpoint:  config.wireguard.serverEndpoint,
    port:      config.wireguard.serverListenPort,
    publicKey: config.wireguard.serverPublicKey,
    subnet:    config.wireguard.serverSubnet,
    keepalive: config.wireguard.keepalive,
  };

  // No API account on file: there is nothing to try, so hand the script over
  // straight away instead of refusing.
  if (!nas.api_username) {
    await db.query(
      'UPDATE nas_wg_tunnels SET nas_config_method = ?, state = ?, last_error = NULL WHERE id = ? AND organization_id <=> ?',
      ['snippet', 'manual', tunnel.id, nas.organization_id ?? null],
    );
    steps.push({ step: 'reachability', status: 'skipped', detail: 'No RouterOS API account is configured for this router' });
    return { method: 'snippet', snippet: assembleSnippet(tunnel, serverCfg, privateKey, snippetRadius(nas)), steps };
  }

  const conn = nasToConn(nas);

  try {
    // ── 1. WireGuard interface (NAS dials out — no listen-port) ──────────────
    const ifaceRes = await ros.wireguardInterfaceUpsert(conn, {
      name:       ifaceName,
      privateKey,
      comment:    'vigabss-server',
    });
    steps.push({
      step:   'interface',
      status: ifaceRes.created ? 'created' : 'updated',
      detail: `WireGuard interface ${ifaceName}`,
    });

    // ── 2. Tunnel /32 address ─────────────────────────────────────────────────
    const addrRes = await ros.wireguardAddressUpsert(conn, {
      interface: ifaceName,
      address:   `${tunnelIp}/32`,
    });
    steps.push({
      step:   'address',
      status: addrRes.created ? 'created' : 'updated',
      detail: `IP address ${tunnelIp}/32 on ${ifaceName}`,
    });

    // ── 3. Server peer (stable comment survives key rotation) ─────────────────
    const peerRes = await ros.wireguardPeerUpsert(conn, {
      interface:       ifaceName,
      publicKey:       serverCfg.publicKey,
      endpointAddress: serverCfg.endpoint,
      endpointPort:    serverCfg.port,
      allowedAddress:  serverCfg.subnet,
      keepalive:       serverCfg.keepalive,
      comment:         'vigabss-server',
    });
    steps.push({
      step:   'peer',
      status: peerRes.created ? 'created' : 'updated',
      detail: `Server peer ${serverCfg.endpoint}:${serverCfg.port}`,
    });

    // ── 4. Return route (RouterOS 7 does not auto-create routes from peer allowed-address) ─
    const routeRes = await ros.wireguardRouteUpsert(conn, {
      dstAddress: serverCfg.subnet,
      gateway:    ifaceName,
      comment:    'vigabss-hub-return',
    });
    steps.push({
      step:   'return-route',
      status: routeRes.created ? 'created' : 'exists',
      detail: `Return route ${serverCfg.subnet} via ${ifaceName}`,
    });

    // ── 5. Tunnel watch: look the server's name up again when the tunnel is
    // silent (see assembleSnippet). The tunnel works without it, so a router
    // that refuses the task is still set up.
    const watch = tunnelWatchScript(serverCfg.endpoint);
    if (watch) {
      try {
        const watchRes = await ros.schedulerUpsert(conn, {
          name: TUNNEL_WATCH_NAME, interval: TUNNEL_WATCH_INTERVAL, startTime: TUNNEL_WATCH_START, policy: TUNNEL_WATCH_POLICY,
          onEvent: watch, comment: 'vigabss-server',
        });
        steps.push({ step: 'tunnel-watch', status: watchRes.created ? 'created' : 'updated', detail: `Scheduler ${TUNNEL_WATCH_NAME} every ${TUNNEL_WATCH_INTERVAL}` });
      } catch (err) {
        if (err && err.routerUnreachable) throw err;
        logger.warn({ nasId: nas.id, err: err.message }, 'wgProvisioningService: the tunnel watch could not be added');
        steps.push({ step: 'tunnel-watch', status: 'failed', detail: (err.message || '').slice(0, 200) });
      }
    }

    // ── Persist success ───────────────────────────────────────────────────────
    await db.query(
      'UPDATE nas_wg_tunnels SET nas_config_method = ?, state = ?, provisioned_at = NOW(), last_error = NULL WHERE id = ?',
      ['api', 'active', tunnel.id],
    );
    steps.push({ step: 'state', status: 'active', detail: 'NAS configured via RouterOS API' });

    logger.info(
      { nasId: nas.id, tunnelId: tunnel.id, tunnelIp },
      'wgProvisioningService: bootstrap via API succeeded',
    );
    return {
      method: 'api',
      steps,
      tunnel: { ...tunnel, state: 'active', nas_config_method: 'api' },
    };

  } catch (err) {
    // ── routerUnreachable → snippet mode, HTTP-200 ────────────────────────────
    if (err && err.routerUnreachable) {
      const snippet = assembleSnippet(tunnel, serverCfg, privateKey, snippetRadius(nas));

      await db.query(
        'UPDATE nas_wg_tunnels SET nas_config_method = ?, state = ?, last_error = ? WHERE id = ?',
        ['snippet', 'manual', (err.message || '').slice(0, 1000), tunnel.id],
      );
      steps.push({ step: 'reachability', status: 'unreachable', detail: err.message });

      logger.info({ nasId: nas.id }, 'wgProvisioningService: router unreachable — returning snippet (HTTP 200)');
      return { method: 'snippet', snippet, steps };
    }

    // routerAuthFailed / ValidationError → propagate so the route can 422
    throw err;
  }
}

// =============================================================================
// discoverSubnets
// =============================================================================

/**
 * Read the connected subnets from the router and propose CIDRs to route.
 *
 * Makes a read-only RouterOS topology query, then excludes:
 *   - The WireGuard server subnet (10.255.0.0/16 or WG_SERVER_SUBNET)
 *   - Any subnet whose CIDR contains the NAS's own management/WAN IP
 *     (prevents routing the router's uplink through itself)
 *   - Any network the router's internet connection is on, found by its default
 *     routes. A router added through its tunnel is known here by its tunnel
 *     address, so the rule above does not see its WAN; sending that network
 *     into the tunnel would cut the tunnel itself.
 *
 * Propagates connection errors so the caller can map them to 502/422.
 *
 * @param {object} nas
 * @returns {Promise<{ proposed: string[], topology: object }>}
 */
async function discoverSubnets(nas) {
  const uplinkOf = (route) => {
    // RouterOS 7 names the way out "192.0.2.1%ether1", "192.0.2.1" or "pppoe-out1".
    const parts = [route.gateway, route['immediate-gw']]
      .flatMap((value) => String(value || '').split(','))
      .flatMap((value) => value.split('%'))
      .map((value) => value.trim())
      .filter(Boolean);
    return { ips: parts.filter((p) => net.isIPv4(p)), interfaces: parts.filter((p) => !net.isIP(p)) };
  };
  const conn = nasToConn(nas);
  const topology = await ros.wireguardReadTopology(conn);

  const wgSubnet = config.wireguard.serverSubnet;
  const nasIp    = nas.ip_address;
  const proposed = [];
  const uplinks = (topology.defaultRoutes || []).map(uplinkOf);
  const uplinkIps = new Set(uplinks.flatMap((u) => u.ips));
  const uplinkInterfaces = new Set(uplinks.flatMap((u) => u.interfaces));

  for (const route of topology.routes) {
    const prefix = route['dst-address'] || '';
    if (!prefix || !prefix.includes('/')) continue;

    // Skip single-host routes (/32 IPv4, /128 IPv6) and malformed masks. A host
    // route is never a LAN "behind the NAS" — e.g. a cloud router's WAN gateway
    // link-route (203.0.113.1/32) is connected but must not be proposed as a site
    // subnet. Real customer LANs are always a prefix wider than a single host.
    const maskBits = parseInt(prefix.split('/')[1], 10);
    if (!Number.isFinite(maskBits) || maskBits === 32 || maskBits === 128) continue;

    // Exclude the WireGuard server tunnel pool
    if (overlapsSubnet(prefix, wgSubnet)) continue;

    // Exclude the subnet that directly contains the NAS management IP
    // (the NAS's uplink/WAN side — it must not be routed back through itself)
    if (nasIp && subnetContainsIp(prefix, nasIp)) continue;

    // Exclude the networks of the internet connection
    if ([...uplinkIps].some((ip) => subnetContainsIp(prefix, ip))) continue;
    if (uplinkOf(route).interfaces.some((name) => uplinkInterfaces.has(name))) continue;

    proposed.push(prefix);
  }

  logger.info({ nasId: nas.id, proposed: proposed.length }, 'wgProvisioningService: discoverSubnets complete');
  return { proposed, topology };
}

// =============================================================================
// confirmRoutes
// =============================================================================

// Routed subnets become `allowed-ips` and `ip route replace` on the shared
// wg-vigabss hub (NET-08), so each must be a canonical IPv4 network that no
// other tunnel, tunnel address or the hub subnet already covers: an overlap
// (equal, wider or narrower) would pull another NAS's traffic — possibly
// another tenant's — into this tunnel.
const MAX_ROUTED_SUBNETS = 64;
const MIN_ROUTED_PREFIX = 8;
const CIDR_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/;
const RESERVED_NETWORKS = ['0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '224.0.0.0/4', '240.0.0.0/4'];

/**
 * Validate the confirmed subnet list: canonical IPv4 CIDRs (host bits zero),
 * prefix /8–/32, no reserved ranges, no duplicates or overlaps within the list.
 * @param {unknown} subnets
 * @returns {string[]}
 */
function normalizeRoutedSubnets(subnets) {
  if (!Array.isArray(subnets)) {
    throw new ValidationError('subnets must be an array of CIDR strings');
  }
  if (subnets.length > MAX_ROUTED_SUBNETS) {
    throw new ValidationError(`At most ${MAX_ROUTED_SUBNETS} routed subnets are allowed`);
  }
  const result = [];
  for (const raw of subnets) {
    const m = typeof raw === 'string' ? CIDR_RE.exec(raw.trim()) : null;
    const octets = m ? m.slice(1, 5).map(Number) : [];
    const prefix = m ? Number(m[5]) : NaN;
    if (!m || octets.some(o => o > 255) || prefix < MIN_ROUTED_PREFIX || prefix > 32) {
      throw new ValidationError(`"${String(raw).slice(0, 50)}" is not an IPv4 network between /${MIN_ROUTED_PREFIX} and /32`);
    }
    const mask = (~0 << (32 - prefix)) >>> 0;
    const network = (ipToInt(octets.join('.')) & mask) >>> 0;
    const canonical = `${[24, 16, 8, 0].map(shift => (network >>> shift) & 255).join('.')}/${prefix}`;
    if (canonical !== `${octets.join('.')}/${prefix}`) {
      throw new ValidationError(`${raw} has host bits set; use ${canonical}`);
    }
    if (RESERVED_NETWORKS.some(r => overlapsSubnet(r, canonical))) {
      throw new ValidationError(`${canonical} is a reserved range and cannot be routed`);
    }
    const clash = result.find(r => overlapsSubnet(r, canonical));
    if (clash) throw new ValidationError(`${canonical} overlaps ${clash} in the same list`);
    result.push(canonical);
  }
  return result;
}

/**
 * Routed subnets as stored, keeping only valid networks. Rows written before
 * NET-08 may hold anything; a bad entry is dropped (and logged) rather than
 * pushed into `wg set`/`ip route` or a RouterOS script.
 * @param {*} value nas_wg_tunnels.routed_subnets
 * @returns {string[]}
 */
function storedRoutedSubnets(value) {
  const valid = [];
  const stored = parseJsonField(value, []);
  for (const cidr of Array.isArray(stored) ? stored : []) {
    try {
      valid.push(...normalizeRoutedSubnets([cidr]));
    } catch {
      logger.warn({ cidr: String(cidr).slice(0, 50) }, 'Ignoring invalid stored WireGuard routed subnet');
    }
  }
  return valid;
}

/**
 * Commit confirmed subnets, re-sync the host-side peer, and refresh user scopes.
 *
 * Validates `subnets` (normalizeRoutedSubnets), refuses with 409 any subnet
 * that overlaps the hub subnet or another live tunnel's address or routed
 * subnets, stores them in `nas_wg_tunnels.routed_subnets` and calls syncPeer
 * with [tunnelIp/32, ...subnets]. The check and the write run under a lock on
 * the tunnel rows so two confirmations cannot both claim the same range.
 *
 * Also calls `userTunnelService.refreshAffectedByNas(nas.id)` so live user
 * scopes track the route change. The userTunnelService require is lazy (it
 * belongs to another task) — failure is non-fatal.
 *
 * @param {object} nas
 * @param {{ subnets: string[] }} body
 * @returns {Promise<{ steps: Array<{step,status,detail}>, tunnel: object }>}
 */
async function confirmRoutes(nas, { subnets: requested }) {
  const steps = [];
  const record = (step, status, detail) => steps.push({ step, status, detail });

  const subnets = normalizeRoutedSubnets(requested);

  const tunnel = await loadTunnel(nas.id);
  if (!tunnel) {
    throw new ValidationError('No WireGuard tunnel found for this NAS — call bootstrap first');
  }

  // ── Overlap guard + persist, under a lock on the live tunnel rows ──────────
  const store = async () => {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const [liveTunnels] = await conn.query(
        'SELECT id, tunnel_address, routed_subnets FROM nas_wg_tunnels WHERE deleted_at IS NULL FOR UPDATE',
      );
      const taken = [];
      if (config.wireguard.serverSubnet) taken.push(config.wireguard.serverSubnet);
      for (const other of liveTunnels) {
        if (Number(other.id) === Number(tunnel.id)) continue;
        if (other.tunnel_address) taken.push(`${String(other.tunnel_address).split('/')[0]}/32`);
        taken.push(...storedRoutedSubnets(other.routed_subnets));
      }
      for (const cidr of subnets) {
        // Never name the other tunnel: it may belong to another organization.
        if (taken.some(t => overlapsSubnet(t, cidr))) {
          throw new ConflictError(`${cidr} overlaps a network already routed through the WireGuard hub`);
        }
      }
      record('overlap-check', subnets.length ? 'ok' : 'skipped',
        subnets.length ? 'No overlap with the hub or other tunnels' : 'No subnets to check');

      await conn.query(
        'UPDATE nas_wg_tunnels SET routed_subnets = ?, updated_at = NOW() WHERE id = ?',
        [JSON.stringify(subnets), tunnel.id],
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }
  };
  await require('./addressRegistryService').guard({
    source: 'tunnel',
    organizationId: nas.organization_id ?? null,
    row: { routed_subnets: subnets },
    old: { routed_subnets: tunnel.routed_subnets },
    write: store,
    idOf: () => tunnel.id,
  });
  record('store-subnets', 'ok', `Stored ${subnets.length} subnet(s) in nas_wg_tunnels`);

  // ── Re-sync host-side peer (tunnelIp/32 + all confirmed subnets) ───────────
  const syncResult = await wg.syncPeer({
    publicKey: tunnel.nas_public_key,
    tunnelIp:  tunnel.tunnel_address,
    subnets,
  });
  if (syncResult.applied) {
    await db.query(
      'UPDATE nas_wg_tunnels SET server_peer_synced = 1 WHERE id = ?',
      [tunnel.id],
    );
    record('syncPeer', 'ok', `Host wg-vigabss peer updated with ${subnets.length} subnet(s)`);
  } else {
    record('syncPeer', 'skipped', syncResult.reason || 'WireGuard hub is disabled');
  }

  // ── Refresh affected user tunnel scopes ────────────────────────────────────
  // Lazy require: userTunnelService belongs to a parallel task.
  // Non-fatal — user scopes will be stale until that service is deployed.
  try {
    const userTunnelService = require('./userTunnelService');
    await userTunnelService.refreshAffectedByNas(nas.id);
    record('user-scopes', 'ok', 'Affected user tunnel scopes refreshed');
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') {
      record('user-scopes', 'skipped', 'userTunnelService not yet deployed');
    } else {
      logger.warn(
        { nasId: nas.id, err: err.message },
        'confirmRoutes: refreshAffectedByNas failed (non-fatal)',
      );
      record('user-scopes', 'warning', `refreshAffectedByNas failed: ${err.message}`);
    }
  }

  logger.info(
    { nasId: nas.id, tunnelId: tunnel.id, subnetCount: subnets.length },
    'wgProvisioningService: confirmRoutes complete',
  );
  return { steps, tunnel: { ...tunnel, routed_subnets: subnets } };
}

// =============================================================================
// buildSnippet (exported public API)
// =============================================================================

/**
 * Generate the paste-once RouterOS CLI bootstrap snippet for a NAS.
 *
 * Fetches the tunnel record from DB (decrypts private key) and renders a
 * deterministic sequence of RouterOS CLI commands. WireGuard-only: only
 * /interface/wireguard, /ip/address, and /ip/route writes are emitted.
 *
 * HARD CONSTRAINT: does NOT emit /ip/service or /ip/firewall commands.
 * Winbox (port 8291) is NOT touched.
 *
 * SECURITY: privateKey appears in the returned string (the admin pastes it
 * into the router terminal) but is NEVER written to the application logger.
 *
 * @param {object} nas
 * @param {{ endpoint: string, port: number, publicKey: string,
 *            subnet: string, keepalive: number }} serverCfg
 * @param {string[]} subnets  CIDRs to include as /ip/route entries (may be [])
 * @returns {Promise<string>}
 */
async function buildSnippet(nas, serverCfg, subnets) {
  const tunnel = await loadTunnel(nas.id);
  if (!tunnel) {
    throw new ValidationError(
      'No WireGuard tunnel found for this NAS — call provisionDesiredState (or bootstrap) first',
    );
  }
  const privateKey = decrypt(tunnel.nas_private_key_encrypted);
  return assembleSnippet(tunnel, serverCfg, subnets || [], privateKey, snippetRadius(nas));
}

// =============================================================================
// rehydrateNasPeers
// =============================================================================

/**
 * Re-add every live NAS hub peer to wg-vigabss from the database.
 *
 * A NAS peer and its routes live ONLY in the wg-vigabss interface's runtime
 * kernel state, which is wiped whenever the hub container restarts.
 * `wireguardServerService.bootstrapHost()` recreates the interfaces but NOT the
 * per-NAS peers, so without this step every site tunnel would stay down after a
 * restart until its routes were manually re-confirmed. Call once at startup
 * (server.js), right after bootstrapHost().
 *
 * Idempotent: `syncPeer` issues `wg set … peer` + `ip route replace`, both of
 * which converge rather than duplicate, so running on every boot is safe even
 * when nothing was lost. Per-row best-effort — a single bad tunnel is logged and
 * never aborts the rest. No-op unless the installation WireGuard setting is enabled.
 *
 * Restores every live tunnel regardless of state ('pending'/'active'/'manual'):
 * the server-side peer is added at provision time for all of them, so a faithful
 * restore re-adds them all ('pending' tunnels simply carry no routed subnets
 * yet). "Live" means the tunnel row is not soft-deleted AND its parent NAS is
 * not soft-deleted: a NAS soft-delete does NOT cascade to its tunnel row (the FK
 * cascades only on a hard DELETE), so without the nas join a restart would
 * resurrect kernel peers + routes for a deleted NAS — and could hijack a CIDR
 * that has since been reassigned to a live NAS. (nas_public_key/tunnel_address
 * are NOT NULL in the schema, so no null guard is needed.)
 *
 * @returns {Promise<{ rehydrated: number, total: number, skipped?: boolean }>}
 */
async function rehydrateNasPeers() {
  if (!config.wireguard.serverEnabled) {
    return { rehydrated: 0, total: 0, skipped: true };
  }

  const [tunnels] = await db.query(
    `SELECT t.id, t.nas_public_key, t.tunnel_address, t.routed_subnets
       FROM nas_wg_tunnels t
       JOIN nas n ON n.id = t.nas_id AND n.deleted_at IS NULL
      WHERE t.deleted_at IS NULL`,
  );

  let rehydrated = 0;
  for (const tunnel of tunnels) {
    try {
      const subnets = storedRoutedSubnets(tunnel.routed_subnets);
      await wg.syncPeer({
        publicKey: tunnel.nas_public_key,
        tunnelIp:  tunnel.tunnel_address,
        subnets,
      });
      rehydrated += 1;
    } catch (err) {
      logger.warn(
        { tunnelId: tunnel.id, err: err.message },
        'rehydrateNasPeers: syncPeer failed (non-fatal)',
      );
    }
  }

  logger.info(
    { rehydrated, total: tunnels.length },
    'rehydrateNasPeers: NAS hub peers restored from DB',
  );
  return { rehydrated, total: tunnels.length };
}

// =============================================================================
// teardownNas
// =============================================================================

/**
 * Tear down a NAS's WireGuard tunnel when the NAS is deleted.
 *
 * A NAS soft-delete does NOT cascade to nas_wg_tunnels (the FK cascades only on
 * a hard DELETE), so without this the hub peer + its kernel routes would linger
 * — and rehydrateNasPeers would otherwise resurrect them on the next restart.
 * Called from the /nas DELETE route (crudController afterDelete hook).
 *
 * For each live tunnel of the NAS: removes the hub peer + its routes
 * (`removePeer`, a no-op while the hub is disabled), soft-deletes the tunnel
 * row, then recomputes scope for affected users so the now-gone subnets drop out
 * of their nftables ACL. Best-effort throughout — the NAS delete itself must not
 * fail because a hub op did.
 *
 * @param {number} nasId
 * @returns {Promise<{ tornDown: number }>}
 */
async function teardownNas(nasId) {
  const [tunnels] = await db.query(
    'SELECT id, nas_public_key, tunnel_address, routed_subnets FROM nas_wg_tunnels WHERE nas_id = ? AND deleted_at IS NULL',
    [nasId],
  );
  if (!tunnels.length) return { tornDown: 0 };

  let tornDown = 0;
  for (const tunnel of tunnels) {
    const subnets = storedRoutedSubnets(tunnel.routed_subnets);
    // Remove the hub peer + every route it owns (its /32 plus routed subnets).
    try {
      await wg.removePeer({
        publicKey: tunnel.nas_public_key,
        subnets: [`${tunnel.tunnel_address}/32`, ...subnets],
      });
    } catch (err) {
      logger.warn(
        { tunnelId: tunnel.id, err: err.message },
        'teardownNas: removePeer failed (non-fatal)',
      );
    }
    // Soft-delete the tunnel row so it is never rehydrated.
    await db.query(
      'UPDATE nas_wg_tunnels SET deleted_at = NOW(), updated_at = NOW() WHERE id = ?',
      [tunnel.id],
    );
    tornDown += 1;
  }

  // Recompute scope for users who were reaching this NAS so its subnets are
  // dropped from their nftables ACL now (not just on the next refresh/restart).
  try {
    const userTunnelService = require('./userTunnelService');
    await userTunnelService.refreshAffectedByNas(nasId);
  } catch (err) {
    logger.warn({ nasId, err: err.message }, 'teardownNas: refreshAffectedByNas failed (non-fatal)');
  }

  logger.info({ nasId, tornDown }, 'teardownNas: NAS WireGuard tunnel torn down on delete');
  return { tornDown };
}

// =============================================================================
// restoreNas
// =============================================================================

/**
 * Revive the WireGuard tunnel teardownNas soft-deleted, when the NAS is restored.
 *
 * The inverse of teardownNas: un-soft-deletes the most recently torn-down tunnel
 * row for the NAS and re-adds the hub peer + routes with the SAME keypair, so the
 * site tunnel comes back without a router reconfig (teardown only ever touched
 * the hub side, never the router). Called from the /nas restore route
 * (crudController afterRestore hook).
 *
 * No-op when a live tunnel already exists for the NAS (e.g. it was re-provisioned
 * by a re-add-by-IP in the meantime) or when there is nothing to revive. Re-sync
 * is a no-op while the hub is disabled. Best-effort — restore must not fail
 * because a hub op did.
 *
 * @param {number} nasId
 * @returns {Promise<{ restored: number }>}
 */
async function restoreNas(nasId) {
  // If a live tunnel already exists (re-added by IP in the meantime), the old
  // soft-deleted row must stay archived — reviving it would collide on the
  // (nas_id, active_flag) / (tunnel_address, active_flag) unique keys.
  const [live] = await db.query(
    'SELECT id FROM nas_wg_tunnels WHERE nas_id = ? AND deleted_at IS NULL LIMIT 1',
    [nasId],
  );
  if (live.length) return { restored: 0 };

  // Find the most recently torn-down tunnel for this NAS.
  const [rows] = await db.query(
    `SELECT id, nas_public_key, tunnel_address, routed_subnets
       FROM nas_wg_tunnels
      WHERE nas_id = ? AND deleted_at IS NOT NULL
      ORDER BY updated_at DESC, id DESC
      LIMIT 1`,
    [nasId],
  );
  if (!rows.length) return { restored: 0 };
  const tunnel = rows[0];

  // Un-soft-delete the original row (keeps id / keypair / tunnel IP).
  await db.query(
    'UPDATE nas_wg_tunnels SET deleted_at = NULL, updated_at = NOW() WHERE id = ?',
    [tunnel.id],
  );

  // Re-add the hub peer + its routes (no-op when WG disabled).
  try {
    const subnets = storedRoutedSubnets(tunnel.routed_subnets);
    await wg.syncPeer({
      publicKey: tunnel.nas_public_key,
      tunnelIp:  tunnel.tunnel_address,
      subnets,
    });
  } catch (err) {
    logger.warn({ tunnelId: tunnel.id, err: err.message }, 'restoreNas: syncPeer failed (non-fatal)');
  }

  // Re-add this NAS's subnets back into affected users' scope.
  try {
    const userTunnelService = require('./userTunnelService');
    await userTunnelService.refreshAffectedByNas(nasId);
  } catch (err) {
    logger.warn({ nasId, err: err.message }, 'restoreNas: refreshAffectedByNas failed (non-fatal)');
  }

  logger.info({ nasId, tunnelId: tunnel.id }, 'restoreNas: NAS WireGuard tunnel revived on restore');
  return { restored: 1 };
}

// =============================================================================
// Exports
// =============================================================================

module.exports = {
  provisionDesiredState,
  bootstrap,
  discoverSubnets,
  confirmRoutes,
  normalizeRoutedSubnets,
  buildSnippet,
  rehydrateNasPeers,
  teardownNas,
  restoreNas,
};
