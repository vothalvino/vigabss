'use strict';
// =============================================================================
// VigaBSS — an address belongs to one organization
// =============================================================================
// address_claims says which organization has each address range. The first to
// register a range holds it; anyone else is refused, and is told only that
// the range is in use. Within one organization nothing changes: its ranges may
// contain each other (a router inside its own pool).
//
// What registers a range: a pool, a device that is not a customer's, a router
// saved with its own address, the networks routed through a router's tunnel,
// and a network the organization registers by hand. The models call guard()
// around the write, so every route that saves one is covered.
//
// What does not: customer equipment (a device with a client or contract).
// Thousands of customers have 192.168.88.1 behind their router. A customer's
// fixed address is checked (assertFree) and is respected, but it is not a claim.
//
// The register is in the primary database for everyone, so organizations with
// their own database follow the same rule. reconcile() rebuilds what is
// missing (an upgrade, a restored backup, a direct insert) and drops claims
// whose record is gone. Existing records are never changed or removed: when two
// organizations already had the same range, the older record holds it and the
// other claim is marked 'duplicate'.
// =============================================================================

const net = require('net');
const db = require('../config/database');
const { ConflictError, NotFoundError, ValidationError } = require('../utils/errors');
const { LOCK_PREFIX } = require('../utils/advisoryLock');
const { normalizeIpAddress } = require('../utils/ipAddress');
const { parseIpv4Pool, parseIpv6Pool, ipv6ToBigInt, bigIntToIpv6 } = require('./poolAssignmentService');
const logger = require('../utils/logger').child({ service: 'addressRegistry' });

const LOCK_NAME = `${LOCK_PREFIX}address-registry`;
const LOCK_WAIT_SECONDS = 20;
const MAPPED = 0xffffn << 32n;
const MAX_NETWORKS_PER_ORGANIZATION = 500;
const MAX_LISTED = 200;

/** False for the plain { query } adapters of unit tests and scripts. */
const enabled = () => typeof db.withPrimaryContext === 'function' && typeof db.getLockConnection === 'function';
const inPrimary = callback => db.withPrimaryContext(callback);

class AddressInUseError extends ConflictError {
  constructor(cidr) {
    super(`${cidr} is already in use`);
    this.code = 'ADDRESS_IN_USE';
  }
}

// ---- Ranges -----------------------------------------------------------------

const toBuffer = n => Buffer.from(n.toString(16).padStart(32, '0'), 'hex');
const toBigInt = buffer => BigInt(`0x${Buffer.from(buffer).toString('hex')}`);
const ipv4Number = ip => ip.split('.').reduce((n, octet) => (n << 8n) | BigInt(octet), 0n);

/** { cidr, first, last } of an address with a prefix length, or null. */
function range(address, prefix = null) {
  const ip = normalizeIpAddress(address);
  const version = net.isIP(ip || '');
  if (!version) return null;
  const width = version === 4 ? 32 : 128;
  const length = prefix === null ? width : Number(prefix);
  if (!Number.isInteger(length) || length < 0 || length > width) return null;
  const host = (1n << BigInt(width - length)) - 1n;
  const value = version === 4 ? ipv4Number(ip) : ipv6ToBigInt(ip);
  const first = value & ~host;
  const text = version === 4
    ? [24n, 16n, 8n, 0n].map(shift => (first >> shift) & 255n).join('.')
    : normalizeIpAddress(bigIntToIpv6(first));
  const base = version === 4 ? MAPPED : 0n;
  return { cidr: `${text}/${length}`, first: base + first, last: base + (first | host) };
}

function rangeOfCidr(cidr) {
  const [address, prefix] = String(cidr).trim().split('/');
  return range(address, prefix ?? null);
}

function poolRange(pool) {
  const v6 = String(pool.ip_version) === '6';
  const parsed = v6 ? parseIpv6Pool(pool) : parseIpv4Pool(pool);
  return parsed && range(String(pool.network).split('/')[0], parsed.prefixLen);
}

function tunnelNetworks(value) {
  if (Array.isArray(value)) return value;
  try { return JSON.parse(value || '[]') || []; } catch (_) { return []; }
}

// Each kind of record: where it is, and the ranges a row of it uses.
const SOURCES = {
  pool: {
    sql: `SELECT id, created_at, ip_version, network, subnet_mask FROM ip_pools
           WHERE organization_id = ? AND deleted_at IS NULL`,
    fields: ['ip_version', 'network', 'subnet_mask'],
    ranges: row => [poolRange(row)],
  },
  device: {
    sql: `SELECT id, created_at, ip_address, ipv6_address, client_id, contract_id FROM devices
           WHERE organization_id = ? AND deleted_at IS NULL AND client_id IS NULL AND contract_id IS NULL
             AND (ip_address IS NOT NULL OR ipv6_address IS NOT NULL)`,
    fields: ['ip_address', 'ipv6_address', 'client_id', 'contract_id'],
    ranges: row => (row.client_id || row.contract_id ? [] : [range(row.ip_address), range(row.ipv6_address)]),
  },
  nas: {
    // Behind NAT the address is the one the tunnel hub gave it.
    sql: `SELECT id, created_at, ip_address, ipv6_address, access_mode FROM nas
           WHERE organization_id = ? AND deleted_at IS NULL AND access_mode <> 'nated'`,
    fields: ['ip_address', 'ipv6_address', 'access_mode'],
    ranges: row => (row.access_mode === 'nated' ? [] : [range(row.ip_address), range(row.ipv6_address)]),
  },
  tunnel: {
    sql: `SELECT t.id, t.created_at, t.routed_subnets FROM nas_wg_tunnels t
            JOIN nas n ON n.id = t.nas_id AND n.deleted_at IS NULL
           WHERE n.organization_id = ? AND t.deleted_at IS NULL AND t.routed_subnets IS NOT NULL`,
    fields: ['routed_subnets'],
    ranges: row => tunnelNetworks(row.routed_subnets).map(rangeOfCidr),
  },
};

/** The ranges a row uses, without addresses that are nobody's (0.0.0.0, loopback). */
function rangesOf(source, row) {
  const seen = new Map();
  for (const item of SOURCES[source].ranges(row)) {
    if (!item || item.cidr === '0.0.0.0/32' || item.cidr === '::/128' || item.cidr === '::1/128' || item.cidr.startsWith('127.')) continue;
    seen.set(item.cidr, item);
  }
  return [...seen.values()];
}

/** Could these changes move the record to other addresses? */
const touchesAddresses = (source, data) => enabled() && SOURCES[source].fields.some(field => data?.[field] !== undefined);

const sameRanges = (a, b) => a.length === b.length && a.every(x => b.some(y => y.cidr === x.cidr));

// ---- The lock ---------------------------------------------------------------
// Checking and saving happen under one lock, or two organizations could
// register a range at the same moment. Work in this process queues first, so
// it never holds more than one lock connection.

let queue = Promise.resolve();

function withLock(work) {
  const run = queue.then(async () => {
    const connection = await inPrimary(() => db.getLockConnection());
    let acquired = false;
    try {
      const [[row]] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [LOCK_NAME, LOCK_WAIT_SECONDS]);
      acquired = Number(row?.acquired) === 1;
      if (!acquired) throw new ConflictError('Another address change is in progress. Try again in a moment');
      return await work();
    } finally {
      if (acquired) await connection.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]).catch(() => connection.destroy?.());
      connection.release();
    }
  });
  queue = run.catch(() => {});
  return run;
}

// ---- Reading the register ---------------------------------------------------

const LIVE_OWNER = 'JOIN organizations o ON o.id = c.organization_id AND o.deleted_at IS NULL';

/** Another organization's held claims that touch this range. */
async function othersOver(organizationId, item) {
  const [rows] = await db.query(
    `SELECT c.id, c.organization_id, c.source, c.source_id, c.cidr
       FROM address_claims c ${LIVE_OWNER}
      WHERE c.status = 'held' AND c.organization_id <> ? AND c.first_ip <= ? AND c.last_ip >= ?`,
    [organizationId, toBuffer(item.last), toBuffer(item.first)],
  );
  return rows;
}

/** Does the claim's record still exist and still use that range? */
async function stillUsed(claim) {
  if (claim.source === 'network') return true;
  const { sql } = SOURCES[claim.source];
  const alias = claim.source === 'tunnel' ? 't.id' : 'id';
  const [rows] = await db.withTenantContext(claim.organization_id, () => db.query(
    `${sql} AND ${alias} = ?`, [claim.organization_id, claim.source_id],
  ));
  return rows.some(row => rangesOf(claim.source, row).some(item => item.cidr === claim.cidr));
}

/** A customer of another organization already has an address in this range. */
async function customerOfOther(organizationId, item) {
  const mapped = item.first >= MAPPED && item.last < MAPPED + (1n << 32n);
  const bound = n => (mapped ? toBuffer(n).subarray(12) : toBuffer(n));
  const family = mapped ? 'IS_IPV4' : 'IS_IPV6';
  for (const [table, extra] of [['contracts', ''], ['ip_assignments', "AND x.status <> 'expired'"]]) {
    const [rows] = await db.query(
      `SELECT x.id FROM ${table} x JOIN organizations o ON o.id = x.organization_id AND o.deleted_at IS NULL
        WHERE x.organization_id <> ? AND x.deleted_at IS NULL ${extra}
          AND ${family}(x.ip_address) AND INET6_ATON(x.ip_address) BETWEEN ? AND ? LIMIT 1`,
      [organizationId, bound(item.first), bound(item.last)],
    );
    if (rows.length) return true;
  }
  return false;
}

async function takenByOther(organizationId, item, { customers = true } = {}) {
  for (const claim of await othersOver(organizationId, item)) {
    if (await stillUsed(claim)) return true;
    await db.query('DELETE FROM address_claims WHERE id = ? AND organization_id = ?', [claim.id, claim.organization_id]);
  }
  return customers ? customerOfOther(organizationId, item) : false;
}

/** The organization that holds this address, or null. */
async function holderOf(address, exec = db.query, { lock = false } = {}) {
  const item = range(address);
  if (!item) return null;
  const [rows] = await exec(
    `SELECT c.organization_id FROM address_claims c ${LIVE_OWNER}
      WHERE c.status = 'held' AND c.first_ip <= ? AND c.last_ip >= ?
      LIMIT 1${lock ? ' FOR SHARE' : ''}`,
    [toBuffer(item.first), toBuffer(item.first)],
  );
  return rows[0] ? Number(rows[0].organization_id) : null;
}

/**
 * Every held range that is not inside a larger one, in address order. Ranges
 * of different organizations never overlap, so what is left is disjoint.
 */
async function outermostHeld() {
  const [rows] = await db.query(
    `SELECT c.id, c.cidr, c.source, c.name, c.organization_id, o.name AS organization_name,
            c.first_ip, c.last_ip, c.created_at
       FROM address_claims c ${LIVE_OWNER}
      WHERE c.status = 'held' ORDER BY c.first_ip, c.last_ip DESC, c.id`,
  );
  const spans = [];
  for (const { first_ip: firstIp, last_ip: lastIp, ...claim } of rows) {
    const first = toBigInt(firstIp);
    if (!spans.length || first > spans[spans.length - 1].last) {
      spans.push({ ...claim, organizationId: Number(claim.organization_id), first, last: toBigInt(lastIp) });
    }
  }
  return spans;
}

/** holderOf for many addresses: one read, then a search in memory. */
async function loadHolders() {
  const spans = await outermostHeld();
  return (address) => {
    const item = range(address);
    if (!item) return null;
    let low = 0;
    let high = spans.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      if (spans[middle].last < item.first) low = middle + 1;
      else if (spans[middle].first > item.first) high = middle - 1;
      else return spans[middle].organizationId;
    }
    return null;
  };
}

// ---- Registering ------------------------------------------------------------

async function insertClaim({ organizationId, source, sourceId = null, item, status = 'held', name = null, userId = null }) {
  const [result] = await db.query(
    `INSERT INTO address_claims (organization_id, cidr, first_ip, last_ip, source, source_id, name, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [organizationId, item.cidr, toBuffer(item.first), toBuffer(item.last), source, sourceId, name, status, userId],
  );
  return result.insertId;
}

const dropSource = (organizationId, source, sourceId) => db.query(
  'DELETE FROM address_claims WHERE organization_id = ? AND source = ? AND source_id = ?',
  [organizationId, source, sourceId],
);

function changed() {
  // The trap receiver works out whose devices may send from the holders.
  require('./tenantDeviceResolverService').invalidateDeviceRoutingCache();
}

/**
 * Save a record that uses addresses, or refuse with 409 ADDRESS_IN_USE.
 *
 * @param {object} options
 * @param {'pool'|'device'|'nas'|'tunnel'} options.source
 * @param {number|null} options.organizationId
 * @param {object} options.row       the record as it will be
 * @param {object|null} [options.old] as it is now; nothing is checked when its
 *        ranges do not change, so an old duplicate can still be edited
 * @param {() => Promise<any>} options.write saves it, in the caller's context
 * @param {(result: any) => number} [options.idOf]
 */
async function guard({ source, organizationId, row, old = null, write, idOf = result => result?.id }) {
  if (!enabled() || !organizationId) return write();
  const ranges = rangesOf(source, row);
  const before = old ? rangesOf(source, old) : [];
  if (sameRanges(ranges, before)) return write();
  await ready();
  return withLock(async () => {
    for (const item of ranges) {
      if (before.some(kept => kept.cidr === item.cidr)) continue;
      if (await inPrimary(() => takenByOther(organizationId, item))) throw new AddressInUseError(item.cidr);
    }
    const result = await write();
    const id = idOf(result);
    try {
      await inPrimary(async () => {
        const [kept] = await db.query(
          'SELECT cidr, status FROM address_claims WHERE organization_id = ? AND source = ? AND source_id = ?',
          [organizationId, source, id],
        );
        await dropSource(organizationId, source, id);
        for (const item of ranges) {
          const unchanged = before.some(b => b.cidr === item.cidr) && kept.find(claim => claim.cidr === item.cidr);
          await insertClaim({ organizationId, source, sourceId: id, item, status: unchanged ? unchanged.status : 'held' });
        }
      });
      changed();
    } catch (err) {
      // The record is saved; reconcile() registers it.
      logger.error({ err: err.message, source, id }, 'Address range could not be registered');
    }
    return result;
  });
}

/** After a record is deleted: its ranges are free again. */
async function forget({ source, organizationId, id }) {
  if (!enabled() || !organizationId) return;
  try {
    await inPrimary(() => dropSource(organizationId, source, id));
    changed();
  } catch (err) {
    logger.warn({ err: err.message, source, id }, 'Address range could not be freed; the next check does it');
  }
}

/** Refuse a customer's fixed address that another organization holds. */
async function assertFree({ organizationId, address }) {
  if (!enabled() || !organizationId) return;
  const item = rangeOfCidr(address);
  if (!item) return;
  await ready();
  if (await inPrimary(() => takenByOther(organizationId, item))) throw new AddressInUseError(item.cidr.replace(/\/(32|128)$/, ''));
}

// ---- Rebuilding -------------------------------------------------------------

const keyOf = (organizationId, source, id, cidr) => `${organizationId}|${source}|${id}|${cidr}`;

async function recordsInUse() {
  const [organizations] = await db.query('SELECT id FROM organizations WHERE deleted_at IS NULL ORDER BY id');
  const used = [];
  const unread = new Set();
  for (const { id } of organizations) {
    const organizationId = Number(id);
    try {
      for (const [source, { sql }] of Object.entries(SOURCES)) {
        const [rows] = await db.withTenantContext(organizationId, () => db.query(sql, [organizationId]));
        for (const row of rows) {
          for (const item of rangesOf(source, row)) {
            used.push({ organizationId, source, sourceId: Number(row.id), item, at: new Date(row.created_at).getTime() || 0 });
          }
        }
      }
    } catch (err) {
      // An unreachable database: keep what that organization holds.
      unread.add(organizationId);
      logger.warn({ err: err.message, organizationId }, 'Addresses of an organization could not be read');
    }
  }
  used.sort((a, b) => a.at - b.at || a.organizationId - b.organizationId || a.sourceId - b.sourceId);
  return { used, unread };
}

async function rebuild() {
  const { used, unread } = await recordsInUse();
  const [claims] = await db.query('SELECT id, organization_id, source, source_id, cidr, status FROM address_claims ORDER BY id');
  const wanted = new Set(used.map(u => keyOf(u.organizationId, u.source, u.sourceId, u.item.cidr)));
  const existing = new Map();
  let removed = 0;
  for (const claim of claims) {
    const key = keyOf(claim.organization_id, claim.source, claim.source_id, claim.cidr);
    if (claim.source !== 'network' && !unread.has(Number(claim.organization_id)) && !wanted.has(key)) {
      await db.query('DELETE FROM address_claims WHERE id = ? AND organization_id = ?', [claim.id, claim.organization_id]);
      removed += 1;
    } else existing.set(key, claim);
  }
  let added = 0;
  let duplicates = 0;
  for (const { organizationId, source, sourceId, item } of used) {
    const claim = existing.get(keyOf(organizationId, source, sourceId, item.cidr));
    if (claim && claim.status !== 'duplicate') continue;
    const free = !await takenByOther(organizationId, item, { customers: false });
    if (!free) duplicates += 1;
    if (!claim) {
      await insertClaim({ organizationId, source, sourceId, item, status: free ? 'held' : 'duplicate' });
      added += 1;
    } else if (free) {
      await db.query("UPDATE address_claims SET status = 'held' WHERE id = ? AND organization_id = ?", [claim.id, organizationId]);
      added += 1;
    }
  }
  if (added || removed) changed();
  if (duplicates) logger.warn({ duplicates }, 'Address ranges used by more than one organization; see IP addresses');
  return { added, removed, duplicates };
}

let firstRebuild = null;

/** Bring the register in line with the records. Safe to run at any time. */
function reconcile() {
  if (!enabled()) return Promise.resolve({ added: 0, removed: 0, duplicates: 0 });
  const run = withLock(() => inPrimary(rebuild));
  if (!firstRebuild) {
    firstRebuild = run;
    run.catch(() => { firstRebuild = null; });
  }
  return run;
}

/** The register is only an answer once this process has seen it complete. */
const ready = () => firstRebuild || reconcile();

// ---- The IP addresses page --------------------------------------------------

function parseNetwork(value) {
  const item = typeof value === 'string' ? rangeOfCidr(value) : null;
  if (!item) throw new ValidationError('Enter a network such as 10.20.0.0/16');
  const [address, prefix] = item.cidr.split('/');
  const v4 = net.isIPv4(address);
  if (Number(prefix) < (v4 ? 8 : 16)) throw new ValidationError(`The network must be /${v4 ? 8 : 16} or smaller`);
  if (v4 ? /^(0|127|22[4-9]|2[34]\d|25[0-5])\./.test(address) || address.startsWith('169.254.') : /^(::|fe[89ab]|ff)/.test(address)) {
    throw new ValidationError(`${item.cidr} is a reserved range`);
  }
  if (value.includes('/') && normalizeIpAddress(value.split('/')[0]) !== address) {
    throw new ValidationError(`${value.trim()} is not the start of a network; use ${item.cidr}`);
  }
  return item;
}

/** What one organization registered by hand, and what of its own is not its. */
function listOwn(organizationId) {
  return inPrimary(async () => {
    const [networks] = await db.query(
      `SELECT id, cidr, name, created_at FROM address_claims
        WHERE organization_id = ? AND source = 'network' ORDER BY first_ip, last_ip DESC`, [organizationId],
    );
    const [conflicts] = await db.query(
      `SELECT id, cidr, source, source_id, status FROM address_claims
        WHERE organization_id = ? AND status <> 'held' ORDER BY first_ip, id LIMIT 200`, [organizationId],
    );
    return { networks, conflicts };
  });
}

async function register({ organizationId, cidr, name = null, userId = null }) {
  const item = parseNetwork(cidr);
  await ready();
  return withLock(() => inPrimary(async () => {
    const [own] = await db.query(
      "SELECT cidr FROM address_claims WHERE organization_id = ? AND source = 'network'", [organizationId],
    );
    if (own.some(row => row.cidr === item.cidr)) throw new ConflictError(`${item.cidr} is already in your list`);
    if (own.length >= MAX_NETWORKS_PER_ORGANIZATION) throw new ConflictError(`At most ${MAX_NETWORKS_PER_ORGANIZATION} networks can be registered`);
    if (await takenByOther(organizationId, item)) throw new AddressInUseError(item.cidr);
    const id = await insertClaim({ organizationId, source: 'network', item, name, userId });
    changed();
    return { id, cidr: item.cidr, name };
  }));
}

async function unregister({ organizationId, id }) {
  const [result] = await inPrimary(() => db.query(
    "DELETE FROM address_claims WHERE id = ? AND organization_id = ? AND source = 'network'", [id, organizationId],
  ));
  if (!result.affectedRows) throw new NotFoundError('Network');
  changed();
}

/** Install operator: every range held, outermost ones only, and duplicates. */
async function listAll({ search = '' } = {}) {
  await reconcile();
  return inPrimary(async () => {
    const text = String(search).trim().toLowerCase();
    const point = range(text);
    const found = (await outermostHeld()).filter(span => !text
      || span.cidr.includes(text)
      || String(span.organization_name).toLowerCase().includes(text)
      || String(span.name || '').toLowerCase().includes(text)
      || (point && span.first <= point.first && span.last >= point.first));
    const ranges = found.slice(0, MAX_LISTED).map(({ first: _first, last: _last, organizationId: _id, ...claim }) => claim);
    const [duplicates] = await db.query(
      `SELECT c.id, c.cidr, c.source, c.organization_id, o.name AS organization_name,
              (SELECT ho.name FROM address_claims h JOIN organizations ho ON ho.id = h.organization_id AND ho.deleted_at IS NULL
                WHERE h.status = 'held' AND h.organization_id <> c.organization_id
                  AND h.first_ip <= c.last_ip AND h.last_ip >= c.first_ip LIMIT 1) AS held_by
         FROM address_claims c ${LIVE_OWNER}
        WHERE c.status = 'duplicate' ORDER BY c.first_ip, c.id LIMIT 200`,
    );
    return { ranges, total: found.length, duplicates };
  });
}

/**
 * Install operator: take a range back from the organization that holds it,
 * with everything of its own inside. Its pools and devices stay as they are;
 * they no longer hold the addresses. If another organization's records were
 * waiting for it, the oldest gets it now; otherwise the next to register does.
 */
async function release(id) {
  await ready();
  return withLock(() => inPrimary(async () => {
    const [[claim]] = await db.query(
      `/* org-scoped by: install operator only, any organization */
       SELECT id, organization_id, cidr, first_ip, last_ip FROM address_claims WHERE id = ? AND status = 'held'`, [id],
    );
    if (!claim) throw new NotFoundError('Address range');
    const own = [claim.organization_id, claim.first_ip, claim.last_ip];
    const [wider] = await db.query(
      `SELECT cidr FROM address_claims
        WHERE organization_id = ? AND status = 'held' AND first_ip <= ? AND last_ip >= ? AND (first_ip < ? OR last_ip > ?)
        ORDER BY first_ip LIMIT 1`,
      [...own, claim.first_ip, claim.last_ip],
    );
    if (wider.length) throw new ConflictError(`${claim.cidr} is part of ${wider[0].cidr}; release that one`);
    await db.query(
      "DELETE FROM address_claims WHERE organization_id = ? AND source = 'network' AND first_ip >= ? AND last_ip <= ?", own,
    );
    const [result] = await db.query(
      `UPDATE address_claims SET status = 'released'
        WHERE organization_id = ? AND first_ip >= ? AND last_ip <= ?`, own,
    );
    await rebuild();
    changed();
    return { cidr: claim.cidr, organization_id: Number(claim.organization_id), records: result.affectedRows };
  }));
}

module.exports = {
  AddressInUseError,
  guard,
  touchesAddresses,
  forget,
  assertFree,
  holderOf,
  loadHolders,
  reconcile,
  listOwn,
  listAll,
  register,
  unregister,
  release,
  range,
  rangesOf,
  parseNetwork,
};
