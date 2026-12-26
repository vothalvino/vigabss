// =============================================================================
// VigaBSS 5.0 — WireGuard Hub Service (§2)
// =============================================================================
// The ONLY module that shells out to wg/ip/nft. All child processes use
// execFile with array argv — never string concatenation or shell:true.
//
// Two surfaces, one module, interface-parameterized:
//   wg-vigabss  — per-NAS tunnels (Part 1). Peers dial in; VigaBSS routes to
//                 device subnets. Subnet: WG_SERVER_SUBNET (10.255.0.0/16).
//   wg-clients  — user access tunnels (Part 2). Roaming clients (laptop/phone)
//                 dial in; VigaBSS forwards through wg-vigabss to device subnets
//                 under per-user nftables FORWARD ACL + MASQUERADE.
//                 Subnet: WG_CLIENT_SUBNET (10.99.0.0/16).
//
// HARD CONSTRAINT: no writes to /ip/service or /ip/firewall on any RouterOS
// device (those are entirely separate from this module). The only RouterOS
// writes are done by routerosService.js wireguard* helpers.
//
// Security invariants:
//   - Private and preshared keys are NEVER logged.
//   - PSK is passed to `wg` via a 0600 temp keyfile, not argv.
//   - All nft updates use temp files and `nft -f` (array argv, no shell).
//   - The public process never shells out in production; it sends allowlisted
//     semantic operations to the isolated helper over a private Unix socket.
//   - When config.wireguard.serverEnabled is false every privileged function
//     returns without invoking the helper.
//
// Deployment prerequisite (Ubuntu Linux):
//   - wireguard-tools, nftables, iproute2 installed in the helper image.
//   - bootstrapHost() (called at startup) auto-provisions both interfaces: it
//     generates + persists the server keypairs to WG_KEY_DIR, brings wg-vigabss +
//     wg-clients up, sets net.ipv4.ip_forward=1, and installs the nft base. The
//     server private keys live only in WG_KEY_DIR — NEVER in the DB or git.
//   - Self-managed alternative: bring the interfaces up yourself (host wg-quick@)
//     and pin WG_*_PUBLIC_KEY to the matching keys (docs/wireguard-setup.md §2).
//
// RouterOS 7 only — no v6 fallbacks.
// =============================================================================

'use strict';

const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const os = require('os');
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');

const config = require('../config');
const db = require('../config/database');
const { ValidationError } = require('../utils/errors');
const logger = require('../utils/logger').child({ service: 'wireguardServerService' });

const execFileP = promisify(execFile);
const helperSocket = process.env.WG_HELPER_SOCKET || '';
const proxyToHelper = Boolean(helperSocket) && process.env.WG_PRIVILEGED_HELPER !== 'true';

// =============================================================================
// Internal constants & helpers
// =============================================================================

/** Sentinel returned by every shell-out function when the hub is disabled. */
const NOOP_RESULT = Object.freeze({ applied: false, reason: 'WireGuard hub is disabled' });

/**
 * Execute a binary with an explicit argument array.
 * Never use shell:true or string concatenation.
 *
 * @param {string} cmd
 * @param {string[]} args
 * @returns {Promise<{stdout:string, stderr:string}>}
 */
function execFileAsync(cmd, args) {
  return execFileP(cmd, args, { encoding: 'utf8' });
}

/** Invoke one semantic operation on the isolated CAP_NET_ADMIN helper. */
function callHelper(operation, params = {}) {
  const payload = JSON.stringify({ operation, params });
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath: helperSocket,
      path: '/v1/operation',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
      timeout: 15000,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => {
        let parsed;
        try { parsed = JSON.parse(body); } catch (_) { parsed = {}; }
        if (res.statusCode !== 200) {
          const err = new Error(parsed.error || `WireGuard helper returned HTTP ${res.statusCode}`);
          err.code = 'WIREGUARD_HELPER_ERROR';
          reject(err);
          return;
        }
        resolve(parsed.data);
      });
    });
    req.on('timeout', () => req.destroy(new Error('WireGuard helper timed out')));
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * Write content to a 0600 temp file and return its path.
 * Used for nft scripts and PSK keyfiles — never for key material in argv.
 *
 * @param {string} content
 * @returns {string} absolute path to the temp file
 */
function writeTmpFile(content) {
  const tmpPath = path.join(
    os.tmpdir(),
    `vigabss-wg-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  fs.writeFileSync(tmpPath, content, { mode: 0o600 });
  return tmpPath;
}

/** Best-effort unlink of a temp file (logs on error, never throws). */
function unlinkSafe(filePath) {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    logger.debug({ filePath, err: err.message }, 'wireguardServerService: temp file unlink failed');
  }
}

// =============================================================================
// IP arithmetic helpers
// =============================================================================

/**
 * Convert a dotted-quad IPv4 string to an unsigned 32-bit integer.
 * @param {string} ip
 * @returns {number}
 */
function ipToInt(ip) {
  const [a, b, c, d] = ip.split('.').map(Number);
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

/**
 * Convert an unsigned 32-bit integer to a dotted-quad IPv4 string.
 * @param {number} n
 * @returns {string}
 */
function intToIp(n) {
  return [
    (n >>> 24) & 0xff,
    (n >>> 16) & 0xff,
    (n >>> 8) & 0xff,
    n & 0xff,
  ].join('.');
}

/**
 * Parse a CIDR string into the network and broadcast integers (inclusive).
 * @param {string} cidr  e.g. '10.255.0.0/16'
 * @returns {{ network: number, broadcast: number }}
 */
function subnetToRange(cidr) {
  const [ip, prefixStr] = cidr.split('/');
  const prefixLen = parseInt(prefixStr, 10);
  const shift = 32 - prefixLen;
  // Guard against /0 (full mask) — shift of 32 is undefined in JS bitwise
  const hostMask = shift >= 32 ? 0xffffffff : ((1 << shift) - 1) >>> 0;
  const netMask = (~hostMask) >>> 0;
  const network = (ipToInt(ip) & netMask) >>> 0;
  const broadcast = (network | hostMask) >>> 0;
  return { network, broadcast };
}

/**
 * The VigaBSS hub's own wg-vigabss tunnel IP (first host in the server subnet,
 * network+1 — e.g. 10.255.0.1 for 10.255.0.0/16). This is the address every
 * managed NAS should point RADIUS/API/CoA at so that traffic rides the encrypted
 * tunnel and no management port needs to face the public internet.
 * @returns {string}
 */
function serverTunnelIp() {
  const { network } = subnetToRange(config.wireguard.serverSubnet);
  return intToIp(network + 1);
}

// =============================================================================
// Part 1 — NAS peer management on wg-vigabss
// =============================================================================

/**
 * Generate a WireGuard x25519 keypair.
 *
 * Returns raw 32-byte keys in WireGuard base64 format (44 chars) by slicing
 * the fixed-length DER headers from PKCS8 (private, 48 bytes, key at +16) and
 * SPKI (public, 44 bytes, key at +12).
 *
 * SECURITY: caller must not log the returned privateKey.
 *
 * @returns {{ privateKey: string, publicKey: string }}
 */
function generateKeypair() {
  const { privateKey: privDer, publicKey: pubDer } = crypto.generateKeyPairSync('x25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'der' },
    publicKeyEncoding:  { type: 'spki',  format: 'der' },
  });
  // PKCS8 DER for x25519 is always 48 bytes; the 32-byte raw key starts at byte 16.
  // SPKI DER for x25519 is always 44 bytes; the 32-byte raw key starts at byte 12.
  return {
    privateKey: privDer.slice(16).toString('base64'),
    publicKey:  pubDer.slice(12).toString('base64'),
  };
}

/**
 * The fixed 16-byte PKCS8 DER prefix that precedes the 32-byte raw key in an
 * x25519 private key (SEQUENCE → version 0 → AlgId OID 1.3.101.110 → OCTET STRING).
 * Prepending it to a raw private key lets crypto re-derive the public key.
 */
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

/**
 * Derive the WireGuard base64 public key from a base64 private key.
 *
 * Used to recover an interface's public key when its persisted `.pub` file is
 * missing but its `.key` file survives, without invoking `wg pubkey` (which
 * would require feeding the key on stdin).
 *
 * @param {string} privateKeyB64  44-char base64 x25519 private key
 * @returns {string} 44-char base64 public key
 */
function publicKeyFromPrivate(privateKeyB64) {
  const raw = Buffer.from(privateKeyB64, 'base64');
  const der = Buffer.concat([X25519_PKCS8_PREFIX, raw]);
  const keyObj = crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const pubDer = crypto.createPublicKey(keyObj).export({ type: 'spki', format: 'der' });
  return pubDer.slice(12).toString('base64');
}

/**
 * Allocate the lowest free host address in the NAS tunnel pool.
 *
 * Reads all currently-live `tunnel_address` values from `nas_wg_tunnels` and
 * returns the first address in WG_SERVER_SUBNET not already taken. The DB
 * unique constraint `uq_wg_tunnel_ip` enforces final uniqueness; call-site
 * should catch ER_DUP_ENTRY and retry.
 *
 * @returns {Promise<string>} dotted-quad IPv4 (no prefix length)
 * @throws {ValidationError} when the entire pool is exhausted
 */
async function allocateTunnelIp() {
  const { network, broadcast } = subnetToRange(config.wireguard.serverSubnet);
  // The record collector's place on the hub is an address in the same pool.
  const [rows] = await db.query(
    `SELECT tunnel_address FROM nas_wg_tunnels WHERE deleted_at IS NULL
     UNION ALL
     SELECT setting_value FROM settings WHERE setting_key = 'flow_collector_link_address'`,
  );
  const used = new Set(rows.map((r) => r.tunnel_address));
  // Skip network (.0), the reserved server-interface address (network+1, e.g.
  // 10.255.0.1 — the host's own wg-vigabss IP), and broadcast. Peers start at
  // network+2 so the allocator never hands a NAS the server's own address.
  for (let n = network + 2; n < broadcast; n++) {
    const ip = intToIp(n);
    if (!used.has(ip)) return ip;
  }
  throw new ValidationError(
    `WireGuard NAS tunnel address pool exhausted (subnet: ${config.wireguard.serverSubnet})`,
  );
}

/**
 * Add or update a NAS peer on the wg-vigabss interface.
 *
 * Idempotent — `wg set` replaces any existing peer entry for `publicKey`.
 * After updating the peer, installs host and subnet routes via `ip route replace`.
 *
 * @param {object} opts
 * @param {string} opts.publicKey   WireGuard base64 public key of the NAS
 * @param {string} opts.tunnelIp    The NAS's /32 tunnel address (no prefix)
 * @param {string[]} [opts.subnets] Additional CIDRs routed via this NAS
 * @returns {Promise<{applied:boolean}>}
 */
async function syncPeer({ publicKey, tunnelIp, subnets = [] }) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) return callHelper('syncPeer', { publicKey, tunnelIp, subnets });

  const iface = config.wireguard.serverInterface;
  // allowed-ips: the NAS tunnel /32 plus any confirmed routed subnets
  const allowedIps = [`${tunnelIp}/32`, ...subnets].join(',');

  logger.info({ iface, tunnelIp, subnetCount: subnets.length }, 'wg syncPeer');
  await execFileAsync('wg', ['set', iface, 'peer', publicKey, 'allowed-ips', allowedIps]);

  // Install kernel routes so the host knows to forward traffic via the tunnel
  await execFileAsync('ip', ['route', 'replace', `${tunnelIp}/32`, 'dev', iface]);
  for (const subnet of subnets) {
    await execFileAsync('ip', ['route', 'replace', subnet, 'dev', iface]);
  }

  return { applied: true };
}

/**
 * Remove a NAS peer from wg-vigabss and clean up its kernel routes.
 *
 * Route cleanup is best-effort — errors are logged but not re-thrown.
 *
 * @param {object} opts
 * @param {string} opts.publicKey  WireGuard base64 public key of the NAS
 * @param {string[]} [opts.subnets] All CIDRs (including tunnelIp/32) to remove
 * @returns {Promise<{applied:boolean}>}
 */
async function removePeer({ publicKey, subnets = [] }) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) return callHelper('removePeer', { publicKey, subnets });

  const iface = config.wireguard.serverInterface;

  logger.info({ iface, subnetCount: subnets.length }, 'wg removePeer');
  await execFileAsync('wg', ['set', iface, 'peer', publicKey, 'remove']);

  for (const subnet of subnets) {
    try {
      await execFileAsync('ip', ['route', 'del', subnet, 'dev', iface]);
    } catch (err) {
      logger.warn({ subnet, iface, err: err.message }, 'wg removePeer: route del failed (non-fatal)');
    }
  }

  return { applied: true };
}

// =============================================================================
// Part 2 — User peer management on wg-clients
// =============================================================================

/**
 * The first four groups of WG_CLIENT_SUBNET_V6 (a /64 written as
 * "fdxx:…::/64"), or null when IPv6 is off or the value is not such a prefix.
 * A bad value turns IPv6 off instead of handing out unusable addresses.
 */
function clientPrefixV6() {
  if (!config.wireguard.ipv6Enabled) return null;
  const m = /^([0-9a-f:]+)::\/64$/i.exec(String(config.wireguard.clientSubnetV6 || '').trim());
  if (!m) return null;
  const groups = m[1].split(':');
  if (groups.length > 4 || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  while (groups.length < 4) groups.push('0');
  return groups.join(':').toLowerCase();
}

/**
 * The IPv6 address that goes with a user tunnel's IPv4 address, or null when
 * IPv6 is off. It is the IPv6 prefix followed by the IPv4 address as two hex
 * groups (10.99.0.2 -> <prefix>::a63:2), so it needs no column and no
 * allocation of its own: unique IPv4 addresses give unique IPv6 ones.
 *
 * @param {string} tunnelIp dotted-quad IPv4
 * @returns {string|null}
 */
function userTunnelIp6(tunnelIp) {
  const prefix = clientPrefixV6();
  if (!prefix || net.isIP(String(tunnelIp)) !== 4) return null;
  const n = ipToInt(tunnelIp);
  return `${prefix}::${((n >>> 16) & 0xffff).toString(16)}:${(n & 0xffff).toString(16)}`;
}

/** The IPv6 pool as a CIDR for firewall rules, or null when IPv6 is off. */
function clientSubnetV6() {
  const prefix = clientPrefixV6();
  return prefix ? `${prefix}::/64` : null;
}

/**
 * Allocate the lowest free host address in the user client tunnel pool.
 *
 * Reads all currently-live `tunnel_address` values from `wg_user_peers` and
 * returns the first address in WG_CLIENT_SUBNET not already taken. The DB
 * unique constraint `uq_wg_user_ip` enforces final uniqueness; call-site
 * should catch ER_DUP_ENTRY and retry.
 *
 * @returns {Promise<string>} dotted-quad IPv4 (no prefix length)
 * @throws {ValidationError} when the entire pool is exhausted
 */
async function allocateUserTunnelIp() {
  const { network, broadcast } = subnetToRange(config.wireguard.clientSubnet);
  const [rows] = await db.query(
    'SELECT tunnel_address FROM wg_user_peers WHERE deleted_at IS NULL',
  );
  const used = new Set(rows.map((r) => r.tunnel_address));
  // Reserve network+1 (e.g. 10.99.0.1) for the host's own wg-clients interface;
  // user peers start at network+2.
  for (let n = network + 2; n < broadcast; n++) {
    const ip = intToIp(n);
    if (!used.has(ip)) return ip;
  }
  throw new ValidationError(
    `WireGuard user tunnel address pool exhausted (subnet: ${config.wireguard.clientSubnet})`,
  );
}

/**
 * Add or update a user client peer on wg-clients.
 *
 * The server-side allowed-ips is ONLY the user's /32 (anti-spoof + return
 * path). Destination scope is enforced by the nftables FORWARD chain (see
 * setUserForwardScope), NOT by WireGuard allowed-ips.
 *
 * PSK is written to a 0600 temp file and passed as `preshared-key <file>` —
 * it NEVER appears in argv.
 *
 * @param {object} opts
 * @param {string} opts.publicKey      WireGuard base64 public key (client-side)
 * @param {string} opts.tunnelIp       The user's /32 tunnel address (no prefix)
 * @param {string|null} [opts.presharedKey]  Optional PSK (plaintext; handled via tmpfile)
 * @returns {Promise<{applied:boolean}>}
 */
async function syncUserPeer({ publicKey, tunnelIp, presharedKey = null }) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) return callHelper('syncUserPeer', { publicKey, tunnelIp, presharedKey });

  const iface = config.wireguard.clientInterface;
  logger.info({ iface, tunnelIp }, 'wg syncUserPeer');
  // With IPv6 on, the peer may also send from its one IPv6 address (/128).
  const ip6 = userTunnelIp6(tunnelIp);
  const allowedIps = ip6 ? `${tunnelIp}/32,${ip6}/128` : `${tunnelIp}/32`;

  let pskFile = null;
  try {
    if (presharedKey) {
      // Write PSK to a 0600 temp file — never include it in argv
      pskFile = writeTmpFile(presharedKey);
      await execFileAsync('wg', [
        'set', iface, 'peer', publicKey,
        'preshared-key', pskFile,
        'allowed-ips', allowedIps,
      ]);
    } else {
      await execFileAsync('wg', [
        'set', iface, 'peer', publicKey,
        'allowed-ips', allowedIps,
      ]);
    }
  } finally {
    if (pskFile) unlinkSafe(pskFile);
  }

  return { applied: true };
}

/**
 * Read live handshake + traffic stats for all peers on an interface.
 *
 * Runs `wg show <iface> dump` and parses tab-separated output. The first line
 * is interface info (contains the private key — we skip it immediately without
 * logging stdout).
 *
 * @param {string} iface  Interface name, e.g. 'wg-vigabss' or 'wg-clients'
 * @returns {Promise<Record<string, {lastHandshakeUnix:number, rxBytes:number, txBytes:number, endpoint:string|null}>>}
 *   Map keyed by peer public key. Returns {} when serverEnabled is false or on
 *   read failure (graceful degradation — the caller should surface this state).
 */
async function readPeerHandshakes(iface) {
  if (!config.wireguard.serverEnabled) return {};
  if (proxyToHelper) return callHelper('readPeerHandshakes', { iface });

  let stdout;
  try {
    ({ stdout } = await execFileAsync('wg', ['show', iface, 'dump']));
  } catch (err) {
    logger.warn({ iface, err: err.message }, 'wg readPeerHandshakes: wg show dump failed');
    return {};
  }

  const result = {};
  const lines = stdout.trim().split('\n').filter(Boolean);
  // Line 0 is the interface line (private-key, public-key, listen-port, fwmark).
  // Do NOT log it. Skip and process peer lines (index 1+).
  for (let i = 1; i < lines.length; i++) {
    // Peer line columns (tab-separated):
    // 0: public-key  1: preshared-key  2: endpoint  3: allowed-ips
    // 4: latest-handshake (unix sec, 0 = never)  5: rx-bytes  6: tx-bytes  7: keepalive
    const parts = lines[i].split('\t');
    if (parts.length < 8) continue;
    const pubKey = parts[0];
    const endpoint = parts[2];
    const lastHandshakeUnix = parseInt(parts[4], 10) || 0;
    const rxBytes = parseInt(parts[5], 10) || 0;
    const txBytes = parseInt(parts[6], 10) || 0;
    result[pubKey] = {
      lastHandshakeUnix,
      rxBytes,
      txBytes,
      endpoint: endpoint === '(none)' ? null : endpoint,
    };
  }
  return result;
}

/**
 * When a router's tunnel last connected: the hub's live figure, kept in
 * nas_wg_tunnels.last_handshake_at so it survives a restart of the hub (which
 * starts counting from nothing). Returns the newer of the two, or null.
 *
 * @param {{id: number, organization_id: number, nas_public_key: string, last_handshake_at: Date|string|null}} tunnel
 * @returns {Promise<Date|null>}
 */
async function lastNasHandshake(tunnel) {
  const stored = tunnel.last_handshake_at ? new Date(tunnel.last_handshake_at) : null;
  const peers = await readPeerHandshakes(config.wireguard.serverInterface).catch(() => ({}));
  const unix = Number(peers?.[tunnel.nas_public_key]?.lastHandshakeUnix || 0);
  if (!(unix > 0) || (stored && stored.getTime() >= unix * 1000)) return stored;
  const live = new Date(unix * 1000);
  await db.query('UPDATE nas_wg_tunnels SET last_handshake_at = ? WHERE id = ? AND organization_id = ?', [live, tunnel.id, tunnel.organization_id])
    .catch((err) => logger.warn({ err: err.message, tunnelId: tunnel.id }, 'last handshake could not be stored'));
  return live;
}

// =============================================================================
// Part 2 — nftables firewall (base + per-user scope)
// =============================================================================

/**
 * Install the base nftables ruleset for the WireGuard hub (idempotent).
 *
 * Created once. Subsequent calls detect the existing table and return without
 * making changes. Per-user sets and accept rules are added by setUserForwardScope.
 *
 * Base structure:
 *   table inet vigabss_wg {
 *     chain forward  — hook forward, priority filter, policy DROP
 *       1. anything → wg-clients, established/related: accept   (device and internet replies)
 *       2. wg-clients→wg-clients: drop                             (no lateral movement)
 *       3. wg-clients→wg-vigabss: jump wg_user_fwd                (per-user ACL)
 *       4. wg-clients→wg-vigabss: drop                            (default-deny terminal)
 *       5. wg-clients→private/link-local/CGNAT/loopback: drop     (the app's Docker networks)
 *       6. wg-clients→anything else: accept                       (full-tunnel internet)
 *       everything else, e.g. a NAS peer routing onward: dropped by the policy
 *     chain input  — hook input: a tunnel may reach this host only for
 *       RADIUS auth/acct and SNMP traps (NAS side) and ICMP; nothing else,
 *       in particular not the app's HTTP port
 *     chain wg_user_fwd  — per-user accept rules (managed by setUserForwardScope)
 *     chain postrouting  — hook postrouting, priority srcnat
 *       MASQUERADE clientSubnet→wg-vigabss so device replies route back
 *   }
 *
 * The hub shares the app container's network namespace (network_mode:
 * service:app) with ip_forward on. The forward chain used to accept by
 * default and there was no input chain, so a technician or a compromised NAS
 * peer could route into the backend network (MySQL, Redis, ChromaDB) and
 * reach the app's HTTP port directly with a forged X-Forwarded-For, around
 * nginx and the admin IP allowlist (OPS-10).
 *
 * Why MASQUERADE: the NAS peer's allowed-address is serverSubnet only (Part 1
 * §4); device replies to 10.99.x would be dropped by cryptokey routing without
 * SNAT. Source-visibility mode (adding clientSubnet to NAS allowed-address) is
 * a FOLLOW-UP.
 *
 * @returns {Promise<{applied:boolean, reason?:string}>}
 */
const PRIVATE_V4 = '{ 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10, 169.254.0.0/16, 127.0.0.0/8 }';
const PRIVATE_V6 = '{ fc00::/7, fe80::/10, ::1/128 }';

// The port in the hub's network namespace where the app's own forwarder
// (vpnPortalForwarder) takes a tunnel client's HTTPS connection to this
// install's public address. See "VPN clients keep their own address" in
// ARCHITECTURE.md.
const PORTAL_FORWARD_PORT = 8443;
const PORTAL_MAX_ADDRESSES = 16;

function snmpTrapPort() {
  const port = Number.parseInt(String(process.env.SNMP_TRAP_PORT || '1620').trim(), 10);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : 1620;
}

/** Rule bodies (without the chain header) for the forward and input chains. */
function hubFilterRules(clientIface, serverIface, trapPort) {
  const udpPorts = [...new Set([config.radiusServer?.authPort || 1812, config.radiusServer?.acctPort || 1813, trapPort])].join(', ');
  return {
    forward: [
      '# Replies to a tunnel client, from a NAS or from the internet (full tunnel)',
      `oifname "${clientIface}" ct state established,related accept`,
      '# Kill technician-to-technician lateral movement',
      `iifname "${clientIface}" oifname "${clientIface}" drop`,
      '# Per-user accept rules managed by setUserForwardScope',
      `iifname "${clientIface}" oifname "${serverIface}" jump wg_user_fwd`,
      '# Default-deny terminal: all remaining wg-clients→wg-vigabss traffic is dropped',
      `iifname "${clientIface}" oifname "${serverIface}" drop`,
      '# Never into the private ranges behind this namespace (the Docker networks)',
      `iifname "${clientIface}" ip daddr ${PRIVATE_V4} drop`,
      `iifname "${clientIface}" ip6 daddr ${PRIVATE_V6} drop`,
      '# Full-tunnel clients reach the internet',
      `iifname "${clientIface}" accept`,
    ],
    input: [
      `iifname { "${clientIface}", "${serverIface}" } ct state established,related accept`,
      // ICMP (1) and ICMPv6 (58) by number: a protocol name is looked up in
      // /etc/protocols, which the slim image does not ship, and one failed
      // lookup rejects the whole ruleset (no forwarding, no NAT).
      `iifname { "${clientIface}", "${serverIface}" } meta l4proto { 1, 58 } accept`,
      '# NAS peers send RADIUS and SNMP traps to the hub address',
      `iifname "${serverIface}" udp dport { ${udpPorts} } accept`,
      '# The portal forwarder: a client opening this install\'s own site (see prerouting)',
      `iifname "${clientIface}" tcp dport ${PORTAL_FORWARD_PORT} accept`,
      '# Nothing else on this host is for tunnel peers, in particular not the app HTTP port',
      `iifname { "${clientIface}", "${serverIface}" } drop`,
    ],
  };
}

/**
 * @param {{trapPort?: number}} [opts] The port the app listens on for SNMP
 *   traps. The helper is a separate container that does not know the app's
 *   setting, so the app sends it along.
 */
async function ensureBaseFirewall({ trapPort = snmpTrapPort() } = {}) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) return callHelper('ensureBaseFirewall', { trapPort });

  const clientIface  = config.wireguard.clientInterface;
  const serverIface  = config.wireguard.serverInterface;
  const clientSubnet = config.wireguard.clientSubnet;

  // Check whether our table already exists (nft exits non-zero if not found)
  let tableExists = false;
  try {
    await execFileAsync('nft', ['list', 'table', 'inet', 'vigabss_wg']);
    tableExists = true;
  } catch (_) {
    // Table not found — proceed with fresh installation
  }
  const rules = hubFilterRules(clientIface, serverIface, trapPort);

  // The table is created once per hub network namespace, atomically, by the
  // script below, so an existing table already has this ruleset.
  if (tableExists) {
    return { applied: false, reason: 'vigabss_wg table already installed' };
  }

  const nftConfig = [
    'table inet vigabss_wg {',
    '  chain forward {',
    '    type filter hook forward priority filter; policy drop;',
    ...rules.forward.map((r) => `    ${r}`),
    '  }',
    '  chain input {',
    '    type filter hook input priority filter; policy accept;',
    ...rules.input.map((r) => `    ${r}`),
    '  }',
    '  # This install\'s public addresses, filled by setPortalAddresses(). Empty',
    '  # means nothing is redirected and a client reaches the site as before.',
    '  set portal4 {',
    '    type ipv4_addr;',
    '  }',
    '  set portal6 {',
    '    type ipv6_addr;',
    '  }',
    '  chain prerouting {',
    '    type nat hook prerouting priority dstnat;',
    '    # A tunnel client opening this install\'s own site is handed to the app\'s',
    '    # forwarder, which passes the client\'s tunnel address on to the web server.',
    `    iifname "${clientIface}" ip daddr @portal4 tcp dport 443 redirect to :${PORTAL_FORWARD_PORT}`,
    ...(clientSubnetV6()
      ? [`    iifname "${clientIface}" ip6 daddr @portal6 tcp dport 443 redirect to :${PORTAL_FORWARD_PORT}`]
      : []),
    '  }',
    '  chain wg_user_fwd {',
    '    # Populated by wireguardServerService.setUserForwardScope()',
    '  }',
    '  chain postrouting {',
    '    type nat hook postrouting priority srcnat;',
    `    # MASQUERADE user client traffic so NAS peer replies route back via ${serverIface}`,
    `    ip saddr ${clientSubnet} oifname "${serverIface}" masquerade`,
    '    # MASQUERADE full-tunnel clients internet traffic out the WAN',
    `    ip saddr ${clientSubnet} oifname != { "${clientIface}", "${serverIface}" } masquerade`,
    // IPv6 (WG_IPV6): the clients use private addresses, so they leave through
    // the hub's own IPv6 address like IPv4 does. Never towards a NAS.
    ...(clientSubnetV6()
      ? [`    ip6 saddr ${clientSubnetV6()} oifname != { "${clientIface}", "${serverIface}" } masquerade`]
      : []),
    '  }',
    '}',
  ].join('\n');

  const tmpFile = writeTmpFile(nftConfig);
  try {
    await execFileAsync('nft', ['-f', tmpFile]);
  } finally {
    unlinkSafe(tmpFile);
  }

  logger.info(
    { clientIface, serverIface, clientSubnet },
    'wireguardServerService: base nftables firewall installed',
  );
  return { applied: true };
}

/**
 * Replace the addresses whose HTTPS traffic from tunnel clients is handed to
 * the portal forwarder. Empty lists switch the redirect off. Only literal IP
 * addresses reach nft; the caller resolves the public host name.
 *
 * @param {{v4?: string[], v6?: string[]}} addresses
 */
async function setPortalAddresses({ v4 = [], v6 = [] } = {}) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  const ok = (list, family) => Array.isArray(list) && list.length <= PORTAL_MAX_ADDRESSES
    && list.every((ip) => typeof ip === 'string' && net.isIP(ip) === family);
  if (!ok(v4, 4) || !ok(v6, 6)) throw new ValidationError('Portal addresses must be IP address literals');
  if (proxyToHelper) return callHelper('setPortalAddresses', { v4, v6 });

  const script = [
    'flush set inet vigabss_wg portal4',
    'flush set inet vigabss_wg portal6',
    ...(v4.length ? [`add element inet vigabss_wg portal4 { ${v4.join(', ')} }`] : []),
    ...(v6.length ? [`add element inet vigabss_wg portal6 { ${v6.join(', ')} }`] : []),
  ].join('\n');
  const tmpFile = writeTmpFile(`${script}\n`);
  try {
    await execFileAsync('nft', ['-f', tmpFile]);
  } finally {
    unlinkSafe(tmpFile);
  }
  return { applied: true, v4: v4.length, v6: v6.length };
}

/**
 * Atomically set the forward scope for a single user peer.
 *
 * Creates (or updates) a named set `u<peerId>_dst` containing the CIDRs the
 * user is allowed to reach through wg-vigabss, then ensures a matching accept
 * rule exists in the `wg_user_fwd` chain. Rule addition is idempotent — the
 * existing ruleset is inspected before adding to avoid duplicates.
 *
 * Called on peer create and on every scope change (assignment update, role
 * change, NAS route change). The set element swap (flush → add) is atomic
 * within a single `nft -f` script invocation. An empty subnets array is valid
 * and results in an empty set: the user's tunnel stays up but no forwarding
 * is permitted until an admin assigns subnets.
 *
 * @param {object} opts
 * @param {number} opts.peerId    DB id of the wg_user_peers row (set name key)
 * @param {string} opts.tunnelIp  User's /32 tunnel address — source in accept rule
 * @param {string[]} opts.subnets Allowed destination CIDRs (may be empty)
 * @returns {Promise<{applied:boolean, reason?:string}>}
 */
async function setUserForwardScope({ peerId, tunnelIp, subnets = [] }) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) return callHelper('setUserForwardScope', { peerId, tunnelIp, subnets });

  const setName   = `u${peerId}_dst`;
  const outIface  = config.wireguard.serverInterface;

  // ── Step 1: ensure the named set exists ────────────────────────────────────
  // `nft list set` exits non-zero when the set is absent; we create it via
  // an nft -f file only when needed to avoid a spurious "already exists" error.
  let setExists = false;
  try {
    await execFileAsync('nft', ['list', 'set', 'inet', 'vigabss_wg', setName]);
    setExists = true;
  } catch (_) {
    // Set does not yet exist
  }

  if (!setExists) {
    const createFile = writeTmpFile(
      `add set inet vigabss_wg ${setName} { type ipv4_addr; flags interval; }`,
    );
    try {
      await execFileAsync('nft', ['-f', createFile]);
    } finally {
      unlinkSafe(createFile);
    }
  }

  // ── Step 2: atomic set element swap (flush old, add new) ───────────────────
  const atomicLines = [`flush set inet vigabss_wg ${setName}`];
  if (subnets.length > 0) {
    atomicLines.push(
      `add element inet vigabss_wg ${setName} { ${subnets.join(', ')} }`,
    );
  }
  const atomicFile = writeTmpFile(atomicLines.join('\n'));
  try {
    await execFileAsync('nft', ['-f', atomicFile]);
  } finally {
    unlinkSafe(atomicFile);
  }

  // ── Step 3: ensure the accept rule exists in wg_user_fwd ──────────────────
  // Inspect the chain before adding to avoid accumulating duplicate rules.
  let chainDump;
  try {
    ({ stdout: chainDump } = await execFileAsync('nft', [
      'list', 'chain', 'inet', 'vigabss_wg', 'wg_user_fwd',
    ]));
  } catch (err) {
    // Chain not found — base firewall has not been applied yet
    logger.warn(
      { peerId, err: err.message },
      'setUserForwardScope: wg_user_fwd chain not found; call ensureBaseFirewall() first',
    );
    return { applied: false, reason: 'wg_user_fwd chain not found; ensureBaseFirewall() required' };
  }

  if (!chainDump.includes(`@${setName}`)) {
    const ruleFile = writeTmpFile(
      `add rule inet vigabss_wg wg_user_fwd ip saddr ${tunnelIp} ip daddr @${setName} oifname "${outIface}" accept`,
    );
    try {
      await execFileAsync('nft', ['-f', ruleFile]);
    } finally {
      unlinkSafe(ruleFile);
    }
    logger.info({ peerId, tunnelIp, subnets }, 'setUserForwardScope: accept rule added');
  } else {
    logger.debug({ peerId, tunnelIp }, 'setUserForwardScope: accept rule already present, set updated');
  }

  return { applied: true };
}

/**
 * Remove a user peer from wg-clients and tear down its nftables state.
 *
 * Sequence:
 *   1. `wg set wg-clients peer <pub> remove` — kernel stops decrypting/forwarding
 *      the peer's traffic on the next packet (WireGuard is connectionless).
 *   2. Find and delete the accept rule that references `u<peerId>_dst` from the
 *      `wg_user_fwd` chain (via nft JSON output).
 *   3. Delete the named set `u<peerId>_dst`.
 *
 * All nft operations are best-effort (logged on failure, never re-thrown) so
 * that stale DB state can be cleaned up even when the firewall is partially
 * inconsistent.
 *
 * @param {object} opts
 * @param {string} opts.publicKey  WireGuard base64 public key (client-side)
 * @param {number} opts.peerId     DB id of the wg_user_peers row
 * @returns {Promise<{applied:boolean}>}
 */
async function removeUserPeer({ publicKey, peerId }) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) return callHelper('removeUserPeer', { publicKey, peerId });

  const iface   = config.wireguard.clientInterface;
  const setName = `u${peerId}_dst`;

  logger.info({ iface, peerId }, 'wg removeUserPeer');

  // ── Step 1: remove the WireGuard kernel peer ──────────────────────────────
  try {
    await execFileAsync('wg', ['set', iface, 'peer', publicKey, 'remove']);
  } catch (err) {
    logger.warn({ peerId, err: err.message }, 'removeUserPeer: wg peer remove failed (non-fatal)');
  }

  // ── Step 2: delete the accept rule referencing u<peerId>_dst ─────────────
  try {
    const { stdout: jsonOut } = await execFileAsync('nft', [
      '-j', 'list', 'chain', 'inet', 'vigabss_wg', 'wg_user_fwd',
    ]);
    const parsed = JSON.parse(jsonOut);
    const ruleEntries = (parsed.nftables || []).filter((e) => e.rule);
    for (const entry of ruleEntries) {
      const rule = entry.rule;
      // Identify the rule for this peer by scanning its serialised expression
      // for the set name reference (robust against nft JSON schema variations)
      if (JSON.stringify(rule.expr || []).includes(setName)) {
        await execFileAsync('nft', [
          'delete', 'rule', 'inet', 'vigabss_wg', 'wg_user_fwd',
          'handle', String(rule.handle),
        ]);
        logger.debug({ peerId, handle: rule.handle }, 'removeUserPeer: nft accept rule deleted');
        break;
      }
    }
  } catch (err) {
    logger.warn({ peerId, err: err.message }, 'removeUserPeer: nft rule delete failed (non-fatal)');
  }

  // ── Step 3: delete the named set (rule must be gone first) ────────────────
  try {
    const delFile = writeTmpFile(`delete set inet vigabss_wg ${setName}`);
    try {
      await execFileAsync('nft', ['-f', delFile]);
    } finally {
      unlinkSafe(delFile);
    }
    logger.debug({ peerId, setName }, 'removeUserPeer: nft set deleted');
  } catch (err) {
    logger.warn({ peerId, setName, err: err.message }, 'removeUserPeer: nft set delete failed (non-fatal)');
  }

  return { applied: true };
}

// =============================================================================
// Host bootstrap — idempotent interface + key provisioning
// =============================================================================

/**
 * Run a side-effecting shell-out best-effort: log and swallow any failure.
 * Used for interface/address creation that is expected to already exist on a
 * redeploy (the kernel returns "File exists" / "RTNETLINK ... File exists").
 *
 * @param {string} cmd
 * @param {string[]} args
 * @param {string} label  short description for the warning log
 */
async function runBestEffort(cmd, args, label) {
  try {
    await execFileAsync(cmd, args);
  } catch (err) {
    logger.warn({ label, err: err.message }, `wireguardServerService: ${label} failed (non-fatal)`);
  }
}

/**
 * Adopt the public key actually bound to an interface into request-time config.
 * The on-disk/interface key is authoritative: if an operator pinned a different
 * WG_*_PUBLIC_KEY, warn (issued .conf/QR would otherwise advertise a key the
 * server does not hold → silent handshake failure). No-op when the interface
 * bring-up failed (actual undefined): the existing pinned/empty value is kept.
 *
 * @param {string} field    config.wireguard field to set
 * @param {string} envName  the env var name (for the warning)
 * @param {string|undefined} actual  the interface's real public key
 * @param {string} iface
 */
function reconcilePublicKey(field, envName, actual, iface) {
  if (!actual) return;
  if (config.wireguard[field] && config.wireguard[field] !== actual) {
    logger.warn(
      { iface, envName },
      `wireguardServerService: pinned ${envName} does not match the key bound to ${iface}; advertising the on-disk key`,
    );
  }
  config.wireguard[field] = actual;
}

/**
 * Ensure one WireGuard hub interface exists, is keyed, addressed, and up.
 *
 * Idempotent and safe to run on every boot:
 *   - generates the interface keypair ONLY when its private key file is absent,
 *     persisting both files to config.wireguard.keyDir (0600 key, 0644 pub) —
 *     keys never enter git, the image, or the DB;
 *   - (re)creates the interface, binds the private key (via file path, never
 *     argv) + listen port, assigns the host's `.1` address, and brings it up;
 *   - interface/address creation is best-effort so a redeploy against a host
 *     that already has the interface re-converges instead of throwing.
 *
 * @param {object} opts
 * @param {string} opts.iface       interface name, e.g. 'wg-vigabss'
 * @param {string} opts.subnet      CIDR pool; the host interface takes network+1
 * @param {number} opts.listenPort  UDP listen port for inbound peers
 * @returns {Promise<string>} the interface's base64 public key
 */
async function ensureInterface({ iface, subnet, listenPort }) {
  const keyDir  = config.wireguard.keyDir;
  const keyFile = path.posix.join(keyDir, `${iface}.key`);
  const pubFile = path.posix.join(keyDir, `${iface}.pub`);

  // ── Keys: generate once, then reuse the persisted pair forever ─────────────
  let publicKey;
  if (!fs.existsSync(keyFile)) {
    const pair = generateKeypair();
    fs.writeFileSync(keyFile, pair.privateKey, { mode: 0o600 });
    fs.writeFileSync(pubFile, pair.publicKey,  { mode: 0o644 });
    publicKey = pair.publicKey;
    logger.info({ iface, keyFile }, 'wireguardServerService: generated server keypair');
  } else if (fs.existsSync(pubFile)) {
    publicKey = fs.readFileSync(pubFile, 'utf8').trim();
  } else {
    // Private key survived but the .pub was lost — recompute and rewrite it.
    publicKey = publicKeyFromPrivate(fs.readFileSync(keyFile, 'utf8').trim());
    fs.writeFileSync(pubFile, publicKey, { mode: 0o644 });
    logger.warn({ iface, pubFile }, 'wireguardServerService: recovered missing public key from private key');
  }

  // ── Interface: create if absent, key it, address it, bring it up ───────────
  const { network } = subnetToRange(subnet);
  const hostIp = intToIp(network + 1);          // e.g. 10.255.0.1
  const prefix = subnet.split('/')[1];

  try {
    await execFileAsync('ip', ['link', 'show', iface]);
  } catch (_) {
    // Interface absent — create it.
    try {
      await execFileAsync('ip', ['link', 'add', 'dev', iface, 'type', 'wireguard']);
    } catch (err) {
      if (/file exists/i.test(err.message)) {
        // Concurrent/previous create won the race — the interface exists. Fine.
      } else {
        // Surface an ACTIONABLE hint for the two real-world blockers (this exact
        // EPERM cost a long debug once): the host wireguard module not loaded, or
        // the helper not receiving NET_ADMIN. Then rethrow so bootstrapHost logs the
        // per-interface failure and skips the doomed key/addr/up cascade.
        if (/operation not permitted/i.test(err.message)) {
          logger.error(
            { iface, err: err.message },
            `wireguardServerService: cannot create ${iface} (Operation not permitted) — load the wireguard `
            + 'kernel module on the host (`sudo modprobe wireguard`; on Ubuntu also `apt install '
            + 'linux-modules-extra-$(uname -r)`) AND verify the wireguard-helper has NET_ADMIN. '
            + 'See docs/wireguard-setup.md.',
          );
        }
        throw err;
      }
    }
  }

  // Bind the private key by FILE PATH (never argv) + listen port. Idempotent.
  await execFileAsync('wg', ['set', iface, 'private-key', keyFile, 'listen-port', String(listenPort)]);

  // Assign the host's .1 address (tolerate "File exists" on redeploy).
  await runBestEffort('ip', ['address', 'add', `${hostIp}/${prefix}`, 'dev', iface], `address ${iface}`);

  // Bring the interface up.
  await execFileAsync('ip', ['link', 'set', 'up', 'dev', iface]);

  return publicKey;
}

/**
 * Idempotently provision the WireGuard hub on the local host (the container's
 * shared network namespace under the helper's CAP_NET_ADMIN. No-op unless the
 * installation-wide WireGuard setting is enabled.
 *
 * On every boot this brings the hub from "nothing" to "ready to accept peers":
 *   1. ensures both interfaces exist + are keyed/addressed/up (ensureInterface);
 *   2. populates config.wireguard.{server,client}PublicKey from the generated or
 *      persisted keys (unless an operator pinned them) so request-time config/QR
 *      issuance advertises the correct server public key;
 *   3. enables IPv4 forwarding so wg-clients traffic can route out via wg-vigabss;
 *   4. installs the base nftables ruleset (ensureBaseFirewall).
 *
 * Each interface is provisioned independently and idempotently; a failure on one
 * (or on ip_forward / the firewall) is logged and does NOT abort the rest, and
 * the caller (server.js) also wraps this in try/catch — so a host that lacks
 * helper/NET_ADMIN failure logs a warning and the API stays available.
 *
 * @returns {Promise<{applied:boolean, reason?:string}>}
 */
async function bootstrapHost({ trapPort = snmpTrapPort() } = {}) {
  if (!config.wireguard.serverEnabled) return { ...NOOP_RESULT };
  if (proxyToHelper) {
    const result = await callHelper('bootstrapHost', { trapPort });
    if (result.serverPublicKey) config.wireguard.serverPublicKey = result.serverPublicKey;
    if (result.clientPublicKey) config.wireguard.clientPublicKey = result.clientPublicKey;
    return result;
  }

  const keyDir = config.wireguard.keyDir;
  try {
    fs.mkdirSync(keyDir, { recursive: true, mode: 0o700 });
  } catch (err) {
    logger.warn({ keyDir, err: err.message }, 'wireguardServerService: mkdir keyDir failed (non-fatal)');
  }

  // Provision each interface independently — a hard failure on one is logged and
  // must not abort the other interface, ip_forward, or the firewall.
  let serverPub;
  try {
    serverPub = await ensureInterface({
      iface:      config.wireguard.serverInterface,
      subnet:     config.wireguard.serverSubnet,
      listenPort: config.wireguard.serverListenPort,
    });
  } catch (err) {
    logger.warn({ iface: config.wireguard.serverInterface, err: err.message }, 'wireguardServerService: server interface bring-up failed (non-fatal)');
  }
  let clientPub;
  try {
    clientPub = await ensureInterface({
      iface:      config.wireguard.clientInterface,
      subnet:     config.wireguard.clientSubnet,
      listenPort: config.wireguard.clientListenPort,
    });
  } catch (err) {
    logger.warn({ iface: config.wireguard.clientInterface, err: err.message }, 'wireguardServerService: client interface bring-up failed (non-fatal)');
  }

  // Adopt the key each interface is actually bound to (warns on a pin mismatch).
  reconcilePublicKey('serverPublicKey', 'WG_SERVER_PUBLIC_KEY', serverPub, config.wireguard.serverInterface);
  reconcilePublicKey('clientPublicKey', 'WG_CLIENT_SERVER_PUBLIC_KEY', clientPub, config.wireguard.clientInterface);

  // Enable IPv4 forwarding so wg-clients → wg-vigabss routing works. Write /proc
  // directly (there's no `sysctl` binary in the slim image). A locked-down host
  // may refuse the write; that is logged without taking down the public API.
  try {
    fs.writeFileSync('/proc/sys/net/ipv4/ip_forward', '1');
  } catch (err) {
    logger.warn({ err: err.message }, 'wireguardServerService: enable ip_forward failed (non-fatal)');
  }

  // IPv6 for full-tunnel clients (WG_IPV6): the hub takes the pool's first
  // address, the one that goes with its IPv4 address. This fails when the
  // container has no IPv6 (its Docker network was created without it), which
  // only means IPv6 traffic from clients goes nowhere; IPv4 is unaffected.
  const hubIp6 = clientPub ? userTunnelIp6(intToIp(subnetToRange(config.wireguard.clientSubnet).network + 1)) : null;
  if (hubIp6) {
    await runBestEffort('ip', ['-6', 'address', 'add', `${hubIp6}/64`, 'dev', config.wireguard.clientInterface], 'IPv6 address wg-clients');
    try {
      fs.writeFileSync('/proc/sys/net/ipv6/conf/all/forwarding', '1');
    } catch (err) {
      // Normal in the container: /proc/sys is read-only there and the compose
      // file sets the sysctl instead.
      logger.debug({ err: err.message }, 'wireguardServerService: enable IPv6 forwarding by /proc failed');
    }
  }

  // Install the base nftables ruleset (idempotent; no-op when already present).
  try {
    await ensureBaseFirewall({ trapPort });
  } catch (err) {
    logger.warn({ err: err.message }, 'wireguardServerService: ensureBaseFirewall failed (non-fatal)');
  }

  logger.info(
    {
      serverInterface: config.wireguard.serverInterface,
      clientInterface: config.wireguard.clientInterface,
    },
    'wireguardServerService: host bootstrap complete',
  );
  return {
    applied: Boolean(serverPub && clientPub),
    serverPublicKey: config.wireguard.serverPublicKey,
    clientPublicKey: config.wireguard.clientPublicKey,
  };
}

/** Remove the runtime interfaces and VigaBSS-owned nftables table. Keys persist. */
async function shutdownHost() {
  if (proxyToHelper) return callHelper('shutdownHost');

  for (const iface of [config.wireguard.clientInterface, config.wireguard.serverInterface]) {
    try {
      await execFileAsync('ip', ['link', 'delete', 'dev', iface]);
    } catch (err) {
      if (!/cannot find device|does not exist/i.test(err.message)) {
        logger.warn({ iface, err: err.message }, 'WireGuard interface teardown failed (non-fatal)');
      }
    }
  }
  try {
    await execFileAsync('nft', ['delete', 'table', 'inet', 'vigabss_wg']);
  } catch (err) {
    if (!/no such file|not found/i.test(err.message)) {
      logger.warn({ err: err.message }, 'WireGuard firewall teardown failed (non-fatal)');
    }
  }
  return { applied: true };
}

// =============================================================================
// Handing the hub keys to a standby server (wireguardKeyTransfer.js)
// =============================================================================
// Only the helper can read or write the key files, so these exist only where
// there is one; elsewhere they answer null and the standby keeps no hub keys.

/** The local helper's receiving key, or null without a helper. */
async function keyTransferReceiver() {
  if (!proxyToHelper) return null;
  return (await callHelper('keyTransferReceiver')).recipient;
}

/** This server's hub keys sealed to a standby's receiving key. */
async function exportHubKeys(recipient) {
  if (!proxyToHelper) return { sealed: null, interfaces: [] };
  return callHelper('exportHubKeys', { recipient });
}

/** Write the sealed hub keys of the main server into the local helper. */
async function importHubKeys(sealed) {
  if (!proxyToHelper) return null;
  return callHelper('importHubKeys', { sealed });
}

// =============================================================================
// Exports
// =============================================================================

module.exports = {
  // Part 1 — NAS tunnels (wg-vigabss)
  generateKeypair,
  allocateTunnelIp,
  syncPeer,
  removePeer,

  // Part 2 — user access tunnels (wg-clients)
  allocateUserTunnelIp,
  syncUserPeer,
  readPeerHandshakes,
  lastNasHandshake,
  ensureBaseFirewall,
  setUserForwardScope,
  removeUserPeer,
  setPortalAddresses,
  PORTAL_FORWARD_PORT,

  // Host bootstrap (startup)
  bootstrapHost,
  shutdownHost,

  // Standby servers
  keyTransferReceiver,
  exportHubKeys,
  importHubKeys,

  // Derived addressing
  serverTunnelIp,
  userTunnelIp6,
  clientSubnetV6,
};
