// =============================================================================
// VigaBSS 5.0 — connection to the VigaFLOW record collector
// =============================================================================
// VigaFLOW is a separate server that receives the NAT records routers send
// (IPFIX) and stores them. It holds addresses and ports only. VigaBSS keeps
// the connection to it, sets which routers it accepts, and asks it which
// private address held a public address and port at an instant.
//
// - Install-wide, in the `settings` table: one collector serves the install.
// - The API key is encrypted at rest and never returned.
// - Nothing here runs unless the address and key are both set.
//
// The router commands are for MikroTik RouterOS 7: a WireGuard tunnel to the
// collector, and the export of NAT events through it.
// =============================================================================

const crypto = require('crypto');
const net = require('net');
const { URL, URLSearchParams } = require('url');
const config = require('../config');
const db = require('../config/database');
const { encrypt, decrypt } = require('../utils/encryption');

const TIMEOUT_MS = 8000;
const DEFAULT_IPFIX_PORT = 4739;
const ROUTER_TAG = 'vigaflow';
/** What a new collector is set up with, unless the operator chose otherwise. */
const DEFAULT_TUNNEL_ADDRESS = '10.254.0.1';
const COLLECTOR_API_PORT = 8480;
const COLLECTOR_LISTEN_PORT = 51820;

const FIELDS = {
  url: { key: 'flow_collector_url', secret: false },
  api_key: { key: 'flow_collector_api_key', secret: true },
  router_endpoint: { key: 'flow_collector_router_endpoint', secret: false },
  tunnel_address: { key: 'flow_collector_tunnel_address', secret: false },
  ipfix_port: { key: 'flow_collector_ipfix_port', secret: false },
  // The collector's peer on the WireGuard hub. Set by createSetupCode only.
  link_public_key: { key: 'flow_collector_link_public_key', secret: false, managed: true },
  link_address: { key: 'flow_collector_link_address', secret: false, managed: true },
};
const FIELD_NAMES = Object.keys(FIELDS);
const SOURCE_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const WG_KEY = /^[A-Za-z0-9+/]{43}=$/;
const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

function invalid(message, code = 'INVALID_FLOW_COLLECTOR_SETTING') {
  return Object.assign(new Error(message), { statusCode: 422, code });
}

function validationProblem(field, value) {
  if (typeof value !== 'string') return 'must be text';
  if (value.length > 300 || /[\r\n]/.test(value)) return 'must be one short line';
  if (field === 'url') {
    let url;
    try { url = new URL(value); } catch { return 'must be an address such as http://10.254.0.1:8480'; }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return 'must be an http or https address with no user, query or fragment';
  }
  if (field === 'api_key' && value.length < 32) return 'must be at least 32 characters';
  if (field === 'router_endpoint' && !net.isIP(value) && !HOSTNAME.test(value)) return 'must be a host name or an IP address';
  if (field === 'tunnel_address' && !net.isIPv4(value)) return 'must be an IPv4 address';
  if (field === 'ipfix_port' && !(/^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535)) return 'must be a port between 1 and 65535';
  return null;
}

async function readStored() {
  const keys = FIELD_NAMES.map(f => `'${FIELDS[f].key}'`).join(', '); // code constants
  const [rows] = await db.withPrimaryContext(() => db.query(
    `SELECT setting_key, setting_value FROM settings WHERE setting_key IN (${keys})`,
  ));
  const out = {};
  for (const row of rows || []) {
    const field = FIELD_NAMES.find(f => FIELDS[f].key === row.setting_key);
    const raw = row.setting_value;
    if (!field || raw === null || raw === undefined || raw === '') continue;
    const value = FIELDS[field].secret ? decrypt(raw) : raw;
    if (value) out[field] = String(value);
  }
  return out;
}

function viewOf(stored) {
  return {
    url: stored.url || '',
    has_api_key: Boolean(stored.api_key),
    router_endpoint: stored.router_endpoint || '',
    tunnel_address: stored.tunnel_address || '',
    ipfix_port: Number(stored.ipfix_port) || DEFAULT_IPFIX_PORT,
    configured: Boolean(stored.url && stored.api_key),
    // Reached through this install's WireGuard hub, after a setup code.
    linked: Boolean(stored.link_public_key && stored.link_address),
  };
}

/** What the settings screen shows. The key never leaves the server. */
async function getView() {
  return viewOf(await readStored());
}

/**
 * Save a partial update. Per field: omitted = unchanged, '' or null = remove,
 * a value = replace.
 * @returns {Promise<{ changed: string[] }>}
 */
async function save(input = {}) {
  const updates = {};
  for (const field of FIELD_NAMES) {
    if (FIELDS[field].managed || !Object.prototype.hasOwnProperty.call(input, field)) continue;
    const value = input[field];
    if (value === null || value === '') { updates[field] = ''; continue; }
    const text = typeof value === 'number' ? String(value) : (typeof value === 'string' ? value.trim() : value);
    const problem = validationProblem(field, text);
    if (problem) throw invalid(`${field} ${problem}`);
    updates[field] = field === 'url' ? text.replace(/\/+$/, '') : text;
  }
  await store(updates);
  return { changed: Object.keys(updates) };
}

async function store(updates) {
  for (const [field, value] of Object.entries(updates)) {
    const toStore = value && FIELDS[field].secret ? encrypt(value) : value;
    await db.withPrimaryContext(() => db.query(
      `INSERT INTO settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [FIELDS[field].key, toStore],
    ));
  }
}

const slash16 = ip => String(ip).split('.').slice(0, 2).join('.');

/**
 * Set up a new collector: give it a place on this install's WireGuard hub, a
 * key pair and an API key, point the connection at it, and return the setup
 * code its installer asks for. The code holds the collector's private key and
 * the API key; it is returned once and never stored.
 *
 * A collector set up before is cut off: its hub peer is removed and its API
 * key replaced.
 *
 * @param {{ wg?: object, wireguard?: object }} [deps] for tests
 * @returns {Promise<{ code: string }>}
 * @throws 409 FLOW_COLLECTOR_HUB_OFF when the hub is off or has no address
 */
async function createSetupCode({ wg = require('./wireguardServerService'), wireguard = config.wireguard } = {}) {
  if (!wireguard.serverEnabled || !wireguard.serverEndpoint || !WG_KEY.test(String(wireguard.serverPublicKey || ''))) {
    throw Object.assign(new Error('Turn on the WireGuard hub first: the collector connects to this server through it'), { statusCode: 409, code: 'FLOW_COLLECTOR_HUB_OFF' });
  }
  const stored = await readStored();
  const hubAddress = wg.serverTunnelIp();
  const tunnelAddress = stored.tunnel_address || DEFAULT_TUNNEL_ADDRESS;
  if (slash16(tunnelAddress) === slash16(hubAddress)) {
    throw invalid(`The collector's address inside the routers' tunnel (${tunnelAddress}) is in the range of the WireGuard hub; choose another, for example ${DEFAULT_TUNNEL_ADDRESS}`);
  }
  if (stored.link_public_key && stored.link_address) {
    await wg.removePeer({ publicKey: stored.link_public_key, subnets: [`${stored.link_address}/32`] });
  }
  // The address is kept across a new code, so the connection's address stays.
  const linkAddress = stored.link_address && slash16(stored.link_address) === slash16(hubAddress)
    ? stored.link_address : await wg.allocateTunnelIp();
  const pair = wg.generateKeypair();
  const apiKey = crypto.randomBytes(36).toString('base64url');
  const ipfixPort = Number(stored.ipfix_port) || DEFAULT_IPFIX_PORT;

  await store({
    link_public_key: pair.publicKey, link_address: linkAddress,
    url: `http://${linkAddress}:${COLLECTOR_API_PORT}`, api_key: apiKey,
    tunnel_address: tunnelAddress,
  });
  await wg.syncPeer({ publicKey: pair.publicKey, tunnelIp: linkAddress });

  const code = Buffer.from(JSON.stringify({
    v: 1,
    api_key: apiKey,
    private_key: pair.privateKey,
    link_address: linkAddress,
    hub_address: hubAddress,
    hub_public_key: wireguard.serverPublicKey,
    hub_endpoint: wireguard.serverEndpoint,
    hub_port: Number(wireguard.serverListenPort),
    tunnel_address: tunnelAddress,
    listen_port: COLLECTOR_LISTEN_PORT,
    ipfix_port: ipfixPort,
    api_port: COLLECTOR_API_PORT,
  })).toString('base64url');
  return { code };
}

/** Put the collector's peer back on the hub after a restart. */
async function rehydrateLink({ wg = require('./wireguardServerService') } = {}) {
  const stored = await readStored();
  if (!stored.link_public_key || !stored.link_address) return { applied: false };
  await wg.syncPeer({ publicKey: stored.link_public_key, tunnelIp: stored.link_address });
  return { applied: true };
}

/**
 * One request to the collector.
 * @throws 409 when the connection is not set, 502 when the collector cannot
 *         be reached or refuses the key, 422 with the collector's own reason
 *         when it refuses the request.
 */
async function call(method, path, { body, fetchImpl = fetch } = {}) {
  const stored = await readStored();
  if (!stored.url || !stored.api_key) {
    throw Object.assign(new Error('Set the collector\'s address and key first'), { statusCode: 409, code: 'FLOW_COLLECTOR_NOT_SET' });
  }
  let response;
  try {
    response = await fetchImpl(`${stored.url}${path}`, {
      method,
      headers: { Authorization: `Bearer ${stored.api_key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: globalThis.AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    });
  } catch {
    throw Object.assign(new Error('The collector did not answer'), { statusCode: 502, code: 'FLOW_COLLECTOR_UNREACHABLE' });
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) throw Object.assign(new Error('The collector refused the key'), { statusCode: 502, code: 'FLOW_COLLECTOR_KEY_REFUSED' });
  if (response.status === 422) throw invalid(String(data?.error || 'The collector refused the request').slice(0, 300), 'FLOW_COLLECTOR_REFUSED');
  if (!response.ok || !data) throw Object.assign(new Error(`The collector answered HTTP ${response.status}`), { statusCode: 502, code: 'FLOW_COLLECTOR_ERROR' });
  return data;
}

/** The collector's state for the screen. Never throws: a failure is the answer. */
async function status(opts) {
  try {
    const [health, sources, wireguard] = await Promise.all([
      call('GET', '/v1/health', opts), call('GET', '/v1/sources', opts), call('GET', '/v1/wireguard', opts),
    ]);
    return {
      ok: true,
      version: String(health.version || ''),
      storage: Array.isArray(health.storage) ? health.storage : [],
      sources: Array.isArray(sources.sources) ? sources.sources : [],
      unknown: Array.isArray(sources.unknown) ? sources.unknown : [],
      wireguard: wireguard?.enabled ? { enabled: true, public_key: String(wireguard.public_key || ''), listen_port: Number(wireguard.listen_port) || null } : { enabled: false },
    };
  } catch (err) {
    return { ok: false, code: err.code || 'FLOW_COLLECTOR_ERROR', error: err.message };
  }
}

function cleanSources(list) {
  if (!Array.isArray(list)) throw invalid('Send the list of routers');
  return list.map((entry) => {
    const name = String(entry?.name ?? '').trim();
    const address = String(entry?.address ?? '').trim();
    const key = String(entry?.public_key ?? '').trim();
    if (!SOURCE_NAME.test(name)) throw invalid('A router name has letters, digits, - and _ only');
    if (!net.isIPv4(address)) throw invalid(`"${address.slice(0, 60)}" is not an IPv4 address`);
    if (key && !WG_KEY.test(key)) throw invalid('A WireGuard public key is 44 characters');
    return key ? { name, address, public_key: key } : { name, address };
  });
}

/** Replace the list of routers the collector accepts. */
async function setSources(list, opts) {
  return call('PUT', '/v1/sources', { ...opts, body: cleanSources(list) });
}

/** Which private address held a public address and port at an instant. */
async function lookup({ publicIp, port, at, protocol }, opts) {
  const params = new URLSearchParams({ public_ip: String(publicIp), port: String(port), at: new Date(at).toISOString() });
  if (protocol) params.set('protocol', String(protocol));
  return call('GET', `/v1/lookup?${params}`, opts);
}

/**
 * The RouterOS 7 commands for one router: the tunnel to the collector and the
 * export of NAT events through it. Running them again replaces what they made
 * before. The last line prints the router's public key, to enter here.
 *
 * @param {{ address: string }} router its address inside the tunnel
 * @param {{ view: object, wireguard: { public_key: string, listen_port: number } }} collector
 */
function routerOsScript({ address }, { view, wireguard }) {
  if (!net.isIPv4(String(address || ''))) throw invalid('Enter the router\'s address inside the tunnel, as IPv4');
  if (!view.router_endpoint || !view.tunnel_address) throw invalid('Set the address routers connect to and the collector\'s tunnel address first');
  if (!wireguard?.public_key || !WG_KEY.test(wireguard.public_key) || !wireguard.listen_port) throw invalid('The collector is not running the routers\' tunnel');
  if (address === view.tunnel_address) throw invalid('The router needs its own address, not the collector\'s');
  const tag = ROUTER_TAG;
  return `${[
    '# VigaFLOW: tunnel to the collector and export of NAT events (RouterOS 7)',
    '# Running it again replaces what it made before.',
    `:if ([:len [/interface wireguard find name="${tag}"]] = 0) do={ /interface wireguard add name=${tag} comment="${tag}" }`,
    `/interface wireguard peers remove [find comment="${tag}"]`,
    `/interface wireguard peers add interface=${tag} public-key="${wireguard.public_key}" endpoint-address=${view.router_endpoint} endpoint-port=${Number(wireguard.listen_port)} allowed-address=${view.tunnel_address}/32 persistent-keepalive=25s comment="${tag}"`,
    `/ip address remove [find comment="${tag}"]`,
    `/ip address add address=${address}/32 network=${view.tunnel_address} interface=${tag} comment="${tag}"`,
    '/ip traffic-flow set enabled=yes',
    '/ip traffic-flow ipfix set nat-events=yes',
    `/ip traffic-flow target remove [find dst-address=${view.tunnel_address}]`,
    `/ip traffic-flow target add dst-address=${view.tunnel_address} port=${Number(view.ipfix_port)} version=ipfix src-address=${address}`,
    '# The router\'s public key, to enter in VigaBSS:',
    `:put [/interface wireguard get ${tag} public-key]`,
  ].join('\n')}\n`;
}

/** The first free address for a router in the /16 around the collector's. */
function nextRouterAddress(collectorAddress, taken) {
  const prefix = slash16(collectorAddress);
  const used = new Set([collectorAddress, ...taken]);
  for (let third = 0; third <= 255; third += 1) {
    for (let fourth = 1; fourth <= 254; fourth += 1) {
      const candidate = `${prefix}.${third}.${fourth}`;
      if (!used.has(candidate)) return candidate;
    }
  }
  throw invalid('There is no free address left inside the routers\' tunnel');
}

/** A router's name here, from the name it has under Network: letters, digits, - and _. */
const sourceNameFrom = text => String(text ?? '').trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);

/** Routers this system manages through their API: the ones it can connect itself. */
async function manageableRouters() {
  const [rows] = await db.query(
    `SELECT id, name, ip_address FROM nas
      WHERE deleted_at IS NULL AND status = 'active'
        AND api_username IS NOT NULL AND api_username <> ''
      ORDER BY name LIMIT 500`,
  );
  return rows.map(row => ({ id: Number(row.id), name: String(row.name), ip_address: row.ip_address }));
}

/**
 * Connect a router to the collector without anything being typed on it: set
 * the tunnel and the export up through the router's API, read its public key
 * back and put it on the collector's list. For a router this system manages
 * through its API; the others use the downloaded commands.
 *
 * Running it again for the same router keeps its name and address.
 *
 * @param {object} nas the NAS row, with its API settings
 * @param {{ name?: string, address?: string }} wanted
 */
async function connectRouter(nas, wanted = {}, { push, opts } = {}) {
  if (!nas?.api_username) {
    throw invalid('This router is not managed through its API. Download the commands and run them on it instead', 'ROUTER_NOT_MANAGED');
  }
  const view = await getView();
  const state = await status(opts);
  if (!state.ok) throw Object.assign(new Error(state.error), { statusCode: 502, code: state.code });
  if (!view.router_endpoint || !view.tunnel_address) throw invalid('Set the address routers connect to and the collector\'s tunnel address first');
  if (!state.wireguard?.enabled || !WG_KEY.test(state.wireguard.public_key) || !state.wireguard.listen_port) {
    throw invalid('The collector is not running the routers\' tunnel');
  }
  const current = state.sources.map(s => ({ name: String(s.name), address: String(s.address), ...(s.public_key ? { public_key: String(s.public_key) } : {}) }));
  const name = String(wanted.name ?? '').trim() || sourceNameFrom(nas.name);
  if (!SOURCE_NAME.test(name)) throw invalid('A router name has letters, digits, - and _ only');
  const others = current.filter(s => s.name !== name);
  const address = String(wanted.address ?? '').trim()
    || current.find(s => s.name === name)?.address
    || nextRouterAddress(view.tunnel_address, others.map(s => s.address));
  if (!net.isIPv4(address)) throw invalid(`"${address.slice(0, 60)}" is not an IPv4 address`);
  if (address === view.tunnel_address) throw invalid('The router needs its own address, not the collector\'s');
  if (slash16(address) !== slash16(view.tunnel_address)) throw invalid('The router\'s address must be in the same range as the collector\'s address inside the tunnel');
  if (others.some(s => s.address === address)) throw invalid(`Another router already has the address ${address}`);

  const run = push || (settings => {
    const routeros = require('./routerosService');
    return routeros.flowExportUpsert(require('./routerProvisioningService').nasToConn(nas), settings);
  });
  const { publicKey } = await run({
    tag: ROUTER_TAG,
    collectorPublicKey: state.wireguard.public_key,
    endpointAddress: view.router_endpoint,
    endpointPort: Number(state.wireguard.listen_port),
    collectorAddress: view.tunnel_address,
    routerAddress: address,
    ipfixPort: Number(view.ipfix_port) || DEFAULT_IPFIX_PORT,
  });
  if (!WG_KEY.test(String(publicKey || ''))) {
    throw Object.assign(new Error('The router was set up but did not give its public key. Use RouterOS 7 or later'), { statusCode: 502, code: 'ROUTER_NO_PUBLIC_KEY' });
  }
  await setSources([...others, { name, address, public_key: publicKey }], opts);
  return { name, address };
}

module.exports = { getView, save, status, setSources, lookup, routerOsScript, connectRouter, manageableRouters, nextRouterAddress, call, createSetupCode, rehydrateLink, FIELDS, DEFAULT_IPFIX_PORT };
