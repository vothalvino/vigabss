'use strict';

// =============================================================================
// VigaBSS 5.0 — the three IPv6 pools of a site
// =============================================================================
// docs/ipv6-addressing-plan.md gives each site one /44 and cuts it the same
// way everywhere: slices 2-3 for businesses, 4-7 for homes on wireless, 8-f
// for homes on fibre, each client taking a /56. This service works those three
// blocks out from the site's /44 and creates the pools, so nobody types them.
// Slice 0 (site equipment and WAN links) and slice 1 (reserve) get no pool.
// =============================================================================

const net = require('net');
const db = require('../config/database');
const IpPool = require('../models/IpPool');
const poolAssignmentService = require('./poolAssignmentService');

const SITE_PREFIX_LEN = 44;
const CLIENT_PREFIX_LEN = 56;

/** Where each pool starts (in /48 slices) and how large it is. */
const LAYOUT = [
  { key: 'business', slice: 2n, prefixLen: 47, service_type: 'business', access_technology: 'both', label: 'Business' },
  { key: 'home_wisp', slice: 4n, prefixLen: 46, service_type: 'residential', access_technology: 'wisp', label: 'Home wireless' },
  { key: 'home_ftth', slice: 8n, prefixLen: 45, service_type: 'residential', access_technology: 'ftth', label: 'Home fibre' },
];

function invalid(message) {
  return Object.assign(new Error(message), { status: 422 });
}

/** A BigInt as a compressed IPv6 address. */
function compress(big) {
  const full = poolAssignmentService.bigIntToIpv6(big);
  // Node normalises the text form; the URL parser gives the shortest one.
  return new URL(`http://[${full}]`).hostname.slice(1, -1);
}

/**
 * The three pools of a site, worked out from its /44.
 * @param {string} network e.g. "2001:db8:1000::/44"
 * @returns {Array<{key, network, service_type, access_technology, default_prefix_len, clients, label}>}
 */
function planSitePools(network) {
  const [addr, len, ...rest] = String(network || '').trim().split('/');
  if (rest.length || !net.isIPv6(addr) || Number(len) !== SITE_PREFIX_LEN) {
    throw invalid(`The site block must be an IPv6 /${SITE_PREFIX_LEN}, for example 2001:db8:1000::/44`);
  }
  const big = poolAssignmentService.ipv6ToBigInt(addr);
  const hostBits = BigInt(128 - SITE_PREFIX_LEN);
  if (big & ((1n << hostBits) - 1n)) {
    throw invalid(`${addr} is not the start of a /${SITE_PREFIX_LEN}; did you mean ${compress((big >> hostBits) << hostBits)}/${SITE_PREFIX_LEN}?`);
  }
  return LAYOUT.map((part) => ({
    key: part.key,
    label: part.label,
    network: `${compress(big + (part.slice << 80n))}/${part.prefixLen}`,
    service_type: part.service_type,
    access_technology: part.access_technology,
    default_prefix_len: CLIENT_PREFIX_LEN,
    clients: 2 ** (CLIENT_PREFIX_LEN - part.prefixLen),
  }));
}

/**
 * Create the three pools for a site. All three are checked against the
 * existing pools first, so either all are created or none.
 * @returns {Promise<object[]>} the created ip_pools rows
 */
async function createSitePools({ orgId, siteId, network }) {
  const plan = planSitePools(network);
  const [sites] = await db.query(
    'SELECT id, name FROM sites WHERE id = ? AND organization_id = ? AND deleted_at IS NULL LIMIT 1',
    [siteId, orgId],
  );
  if (!sites[0]) throw Object.assign(new Error('Site not found'), { status: 404 });

  const rows = plan.map((part) => ({
    organization_id: orgId,
    name: `${sites[0].name} — ${part.label} IPv6`.slice(0, 255),
    ip_version: '6',
    network: part.network,
    site_id: sites[0].id,
    service_type: part.service_type,
    access_technology: part.access_technology,
    default_prefix_len: part.default_prefix_len,
    status: 'active',
  }));
  for (const row of rows) await poolAssignmentService.assertNoOverlap(row);

  const created = [];
  try {
    for (const row of rows) created.push(await IpPool.create(row));
  } catch (err) {
    // Take back the ones already made, so a half-built site is never left.
    for (const pool of created) await IpPool.delete(pool.id, orgId).catch(() => {});
    throw err;
  }
  return created;
}

module.exports = { planSitePools, createSitePools, SITE_PREFIX_LEN };
