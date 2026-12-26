// =============================================================================
// VigaBSS privileged WireGuard helper
// =============================================================================
// Runs as the only production process with CAP_NET_ADMIN. It has no database,
// Redis, JWT, or encryption environment and is reachable only through a Unix
// socket shared with the non-root app container. The API is semantic and
// allowlisted: callers cannot submit a command, argv, shell text, or file path.
// =============================================================================

'use strict';

const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

// Ensure direct execution even if somebody accidentally supplies the client
// socket variable to this container.
process.env.WG_PRIVILEGED_HELPER = 'true';
process.env.WG_SERVER_ENABLED = 'true';

const wireguard = require('../services/wireguardServerService');
const keyTransfer = require('../services/wireguardKeyTransfer');
const config = require('../config');
const logger = require('../utils/logger').child({ service: 'wireguardHelper' });

const SOCKET_PATH = process.env.WG_HELPER_SOCKET || '/run/vigabss-wireguard/helper.sock';
const KEY_RE = /^[A-Za-z0-9+/]{43}=$/;

// Handing the hub keys to a standby server (services/wireguardKeyTransfer.js).
// The receiving key is new on every start and never leaves this process.
const keyReceiver = keyTransfer.createReceiver();
const hubInterfaces = () => [config.wireguard.serverInterface, config.wireguard.clientInterface];

function validCidr(value) {
  if (typeof value !== 'string') return false;
  const [address, prefix, extra] = value.split('/');
  return extra === undefined && net.isIP(address) === 4
    && /^\d{1,2}$/.test(prefix || '') && Number(prefix) >= 0 && Number(prefix) <= 32;
}

function validIp(value) {
  return typeof value === 'string' && net.isIP(value) === 4;
}

function assert(condition, message) {
  if (!condition) {
    const err = new Error(message);
    err.statusCode = 422;
    throw err;
  }
}

function assertObject(value) {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'params must be an object');
  return value;
}

function assertPeerParams(params, { user = false } = {}) {
  const p = assertObject(params);
  assert(KEY_RE.test(p.publicKey || ''), 'publicKey must be a WireGuard public key');
  assert(validIp(p.tunnelIp), 'tunnelIp must be IPv4');
  if (user) {
    assert(p.presharedKey === null || p.presharedKey === undefined || KEY_RE.test(p.presharedKey), 'presharedKey must be a WireGuard key');
  } else {
    assert(Array.isArray(p.subnets) && p.subnets.length <= 256 && p.subnets.every(validCidr), 'subnets must be IPv4 CIDRs');
  }
  return p;
}

/** bootstrapHost and ensureBaseFirewall take the app's SNMP trap port, or nothing. */
function firewallParams(params, operation) {
  const p = assertObject(params);
  assert(Object.keys(p).every((k) => k === 'trapPort'), `${operation} takes trapPort only`);
  if (p.trapPort === undefined) return {};
  assert(Number.isInteger(p.trapPort) && p.trapPort > 0 && p.trapPort < 65536, 'trapPort must be a port number');
  return { trapPort: p.trapPort };
}

const operations = Object.freeze({
  bootstrapHost: async (params) => wireguard.bootstrapHost(firewallParams(params, 'bootstrapHost')),
  shutdownHost: async (params) => {
    assert(Object.keys(assertObject(params)).length === 0, 'shutdownHost takes no parameters');
    return wireguard.shutdownHost();
  },
  syncPeer: async (params) => wireguard.syncPeer(assertPeerParams(params)),
  removePeer: async (params) => {
    const p = assertObject(params);
    assert(KEY_RE.test(p.publicKey || ''), 'publicKey must be a WireGuard public key');
    assert(Array.isArray(p.subnets) && p.subnets.length <= 256 && p.subnets.every(validCidr), 'subnets must be IPv4 CIDRs');
    return wireguard.removePeer(p);
  },
  syncUserPeer: async (params) => wireguard.syncUserPeer(assertPeerParams(params, { user: true })),
  readPeerHandshakes: async (params) => {
    const p = assertObject(params);
    assert(
      [config.wireguard.serverInterface, config.wireguard.clientInterface].includes(p.iface),
      'iface is not a configured WireGuard interface',
    );
    return wireguard.readPeerHandshakes(p.iface);
  },
  ensureBaseFirewall: async (params) => wireguard.ensureBaseFirewall(firewallParams(params, 'ensureBaseFirewall')),
  setPortalAddresses: async (params) => {
    const p = assertObject(params);
    const list = (value, family) => Array.isArray(value) && value.length <= 16
      && value.every((ip) => typeof ip === 'string' && net.isIP(ip) === family);
    assert(Object.keys(p).every((k) => k === 'v4' || k === 'v6'), 'setPortalAddresses takes v4 and v6');
    assert(list(p.v4 ?? [], 4), 'v4 must be IPv4 addresses');
    assert(list(p.v6 ?? [], 6), 'v6 must be IPv6 addresses');
    return wireguard.setPortalAddresses({ v4: p.v4 ?? [], v6: p.v6 ?? [] });
  },
  setUserForwardScope: async (params) => {
    const p = assertObject(params);
    assert(Number.isSafeInteger(p.peerId) && p.peerId > 0, 'peerId must be a positive integer');
    assert(validIp(p.tunnelIp), 'tunnelIp must be IPv4');
    assert(Array.isArray(p.subnets) && p.subnets.length <= 256 && p.subnets.every(validCidr), 'subnets must be IPv4 CIDRs');
    return wireguard.setUserForwardScope(p);
  },
  // The three below move the hub's own keys to a standby server. What crosses
  // the socket is sealed to the other helper's receiving key: the caller
  // carries it but cannot read it.
  keyTransferReceiver: async (params) => {
    assert(Object.keys(assertObject(params)).length === 0, 'keyTransferReceiver takes no parameters');
    return { recipient: keyReceiver.publicKey };
  },
  exportHubKeys: async (params) => {
    const p = assertObject(params);
    assert(Object.keys(p).every((k) => k === 'recipient') && KEY_RE.test(p.recipient || ''), 'exportHubKeys takes a recipient');
    return keyTransfer.exportKeys({ keyDir: config.wireguard.keyDir, interfaces: hubInterfaces(), recipient: p.recipient });
  },
  importHubKeys: async (params) => {
    const p = assertObject(params);
    assert(Object.keys(p).every((k) => k === 'sealed'), 'importHubKeys takes the sealed keys');
    assert(typeof p.sealed === 'string' && p.sealed.length <= 4096 && /^[A-Za-z0-9+/]+={0,2}$/.test(p.sealed), 'sealed must be base64');
    const result = keyTransfer.importKeys({ keyDir: config.wireguard.keyDir, interfaces: hubInterfaces(), sealed: p.sealed, receiver: keyReceiver });
    if (result.changed > 0) logger.info({ interfaces: result.interfaces }, 'WireGuard hub keys received from the main server');
    return result;
  },
  removeUserPeer: async (params) => {
    const p = assertObject(params);
    assert(KEY_RE.test(p.publicKey || ''), 'publicKey must be a WireGuard public key');
    assert(Number.isSafeInteger(p.peerId) && p.peerId > 0, 'peerId must be a positive integer');
    return wireguard.removeUserPeer(p);
  },
});

function createServer() {
  return http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/operation') {
      res.writeHead(404).end();
      return;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 64 * 1024) req.destroy();
    });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body);
        assert(typeof parsed.operation === 'string' && Object.hasOwn(operations, parsed.operation), 'operation is not allowed');
        const operation = operations[parsed.operation];
        const data = await operation(parsed.params || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data }));
      } catch (err) {
        const status = err.statusCode || 500;
        if (status === 500) logger.error({ err, operation: (() => { try { return JSON.parse(body).operation; } catch (_) { return null; } })() }, 'WireGuard helper operation failed');
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: status === 500 ? 'WireGuard helper operation failed' : err.message }));
      }
    });
  });
}

function start() {
  fs.mkdirSync(path.dirname(SOCKET_PATH), { recursive: true, mode: 0o755 });
  try { fs.unlinkSync(SOCKET_PATH); } catch (err) { if (err.code !== 'ENOENT') throw err; }
  const server = createServer();
  server.listen(SOCKET_PATH, () => {
    fs.chmodSync(SOCKET_PATH, 0o666);
    logger.info({ socket: SOCKET_PATH }, 'WireGuard helper ready');
  });
  const stop = () => server.close(() => {
    try { fs.unlinkSync(SOCKET_PATH); } catch (_) { /* already gone */ }
    process.exit(0);
  });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  return server;
}

if (require.main === module) start();

module.exports = { createServer, operations, validCidr };
