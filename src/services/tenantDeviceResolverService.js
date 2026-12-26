// Which device, of which organization, sent a trap.
//
// Organizations edit their own device records and may use the same private
// addresses, so an address alone never settles whose trap it is. In order:
//
//   1. The install operator's list (snmp_trap_source_networks). A source in a
//      listed network belongs to that organization and to no other.
//   2. Otherwise the credential. When devices of several organizations have
//      the address, the trap goes to the one whose community or SNMPv3 user it
//      carries (`accepts`). If two of them accept it, nothing is stored.
//
// So registering another organization's address neither receives its traps nor
// stops them, unless the credential is copied too; the operator's list settles
// that case. Within one organization an address must identify one live device.
//
// An organization with its own database takes no part: its devices are in that
// database, traps are stored in the primary, and the rows left in the primary
// are stale. It does not affect the other organizations.
//
// The device's SNMP trap credentials come back with it (sealed) so the trap
// receiver can check them before attribution (NET-24); it strips them before
// the device reaches events or forwarding. Unknown or ambiguous attribution is
// dropped before persistence.

'use strict';

const db = require('../config/database');
const logger = require('../utils/logger').child({ service: 'tenantDeviceResolver' });
const { normalizeIpAddress } = require('../utils/ipAddress');

const ISOLATED_UNSUPPORTED_REASON = 'isolated_tenant_attribution_unsupported';

/** Those of `organizationIds` that keep their data in their own database. */
async function isolatedAmong(organizationIds, exec = db.query, { lock = false } = {}) {
  const ids = [...new Set(organizationIds.map(Number))].filter(Number.isSafeInteger);
  if (ids.length === 0) return new Set();
  const [rows] = await exec(
    `SELECT odc.organization_id
       FROM organization_database_configs odc
      WHERE odc.isolation_mode = 'isolated'
        AND odc.organization_id IN (${ids.map(() => '?').join(', ')})
      ORDER BY odc.organization_id${lock ? ' FOR UPDATE' : ''}`,
    ids,
  );
  return new Set(rows.map(row => Number(row.organization_id)));
}

/** The organization the install operator gave this address's network to, or null. */
async function assignedOrganization(ipAddress, exec = db.query, { lock = false } = {}) {
  const [rows] = await exec(
    `SELECT n.organization_id
       FROM snmp_trap_source_networks n
       JOIN organizations o ON o.id = n.organization_id AND o.deleted_at IS NULL
      WHERE INET_ATON(?) BETWEEN n.first_ip AND n.last_ip
      ORDER BY n.prefix_length DESC
      LIMIT 1${lock ? ' FOR SHARE' : ''}`,
    [ipAddress],
  );
  return rows[0] ? Number(rows[0].organization_id) : null;
}

async function sharedMatches(ipAddress, exec = db.query, { lock = false } = {}) {
  const queryColumn = async (column) => {
    const [rows] = await exec(
      `SELECT d.id, d.organization_id, d.name, d.ip_address, d.ipv6_address,
              d.snmp_version, d.snmp_community, d.snmp_trap_community,
              d.snmp_v3_security_name, d.snmp_v3_auth_key_encrypted,
              d.deleted_at AS device_deleted_at,
            o.status AS organization_status,
            o.deleted_at AS organization_deleted_at
       FROM devices d
       LEFT JOIN organizations o ON o.id = d.organization_id
      WHERE d.${column} = INET6_ATON(?)
      ORDER BY d.id ASC${lock ? ' FOR UPDATE' : ''}`,
      [ipAddress],
    );
    return rows;
  };
  // Keep the two equality ranges separate so each generated-column index can
  // provide an exact next-key lock. OR/index-merge is not a reliable lock
  // boundary for concurrent duplicate inserts.
  const primaryRows = await queryColumn('ip_address_bin');
  const ipv6Rows = await queryColumn('ipv6_address_bin');
  const byId = new Map();
  for (const row of [...primaryRows, ...ipv6Rows]) byId.set(Number(row.id), row);
  return [...byId.values()];
}

function unresolved(reason, matches, flags = {}) {
  return { device: null, matches, ambiguous: false, incomplete: false, reason, ...flags };
}

const isLive = row => !row.device_deleted_at;
const ownerIsActive = row => (row.organization_status === undefined || row.organization_status === 'active')
  && !row.organization_deleted_at;

function resolved(row, matches) {
  const {
    organization_status: _organizationStatus,
    organization_deleted_at: _organizationDeletedAt,
    device_deleted_at: _deviceDeletedAt,
    ipv6_address: _ipv6Address,
    ...device
  } = row;
  device.ip_address = normalizeIpAddress(device.ip_address);
  device.database_scope = 'primary';
  return { device, matches, ambiguous: false, incomplete: false, reason: null };
}

/**
 * @param {string} value source address
 * @param {Function} exec
 * @param {object} [options]
 * @param {boolean} [options.lock]     lock what the answer rests on (transaction)
 * @param {(device: object) => boolean} [options.accepts] is the trap's
 *        credential this device's? Decides between organizations.
 * @param {{deviceId: number, organizationId: number}} [options.expected] an
 *        already authenticated trap: is it still that device's?
 */
async function resolveWithExecutor(value, exec, { lock = false, accepts = null, expected = null } = {}) {
  const ipAddress = normalizeIpAddress(value);
  const rows = await sharedMatches(ipAddress, exec, { lock });
  const total = rows.length;
  if (total === 0) return unresolved('source_ip_not_registered', 0);

  const assigned = await assignedOrganization(ipAddress, exec, { lock });
  const isolated = await isolatedAmong(
    [...rows.map(row => row.organization_id), ...(assigned === null ? [] : [assigned])], exec, { lock },
  );
  if (assigned !== null && isolated.has(assigned)) {
    return unresolved(ISOLATED_UNSUPPORTED_REASON, total, { incomplete: true });
  }
  const owned = rows.filter(row => row.organization_id !== null
    && !isolated.has(Number(row.organization_id))
    && (assigned === null || Number(row.organization_id) === assigned));
  const live = owned.filter(row => isLive(row) && ownerIsActive(row));

  if (live.length === 0) {
    if (owned.some(isLive)) return unresolved('source_owner_inactive', total);
    if (owned.length) return unresolved('source_device_archived', total);
    if (assigned !== null) return unresolved('source_network_of_other_organization', total);
    if (isolated.size) return unresolved(ISOLATED_UNSUPPORTED_REASON, total, { incomplete: true });
    return unresolved('source_ip_not_registered', total);
  }

  let candidates = live;
  if (expected) {
    candidates = live.filter(row => Number(row.id) === Number(expected.deviceId)
      && Number(row.organization_id) === Number(expected.organizationId));
  } else if (accepts && new Set(live.map(row => Number(row.organization_id))).size > 1) {
    candidates = live.filter(row => accepts(row));
  }
  const [chosen] = candidates;
  if (!chosen) return unresolved('source_credential_mismatch', total);
  const siblings = live.filter(row => Number(row.organization_id) === Number(chosen.organization_id));
  if (candidates.length > 1 || siblings.length > 1) {
    return unresolved('ambiguous_source_ip', total, { ambiguous: true });
  }
  return resolved(chosen, total);
}

async function resolveDeviceByIp(value, { accepts = null } = {}) {
  try {
    if (typeof db.withPrimaryContext === 'function') {
      return await db.withPrimaryContext(() => resolveWithExecutor(value, db.query, { accepts }));
    }
    return await resolveWithExecutor(value, db.query, { accepts });
  } catch (err) {
    logger.error({ err }, 'Authoritative device routing lookup failed; trap attribution will fail closed');
    return {
      device: null,
      matches: 0,
      ambiguous: false,
      incomplete: true,
      reason: 'source_attribution_unavailable',
    };
  }
}

/**
 * Recheck and lock source uniqueness inside the same primary transaction that
 * stores the trap and forwarding outbox. The caller supplies the active
 * primary transaction's execute function.
 */
async function lockSharedDeviceByIp(value, exec, { accepts = null, expected = null } = {}) {
  if (typeof exec !== 'function') throw new TypeError('A transaction executor is required');
  return resolveWithExecutor(value, exec, { lock: true, accepts, expected });
}

// Called by device CRUD and by the operator's network list. No positive routing result or isolated-tenant
// connection is cached by this service; listeners (the trap receiver's
// credential set, NET-24) reload what they derive from devices.
const routingChangeListeners = new Set();
function onDeviceRoutingChange(listener) {
  routingChangeListeners.add(listener);
  return () => routingChangeListeners.delete(listener);
}
function invalidateDeviceRoutingCache() {
  for (const listener of routingChangeListeners) {
    try { listener(); } catch (err) { logger.warn({ err: err.message }, 'Device routing change listener failed'); }
  }
}

module.exports = {
  ISOLATED_UNSUPPORTED_REASON,
  resolveDeviceByIp,
  lockSharedDeviceByIp,
  isolatedAmong,
  invalidateDeviceRoutingCache,
  onDeviceRoutingChange,
};
