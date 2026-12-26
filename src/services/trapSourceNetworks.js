// =============================================================================
// VigaBSS — which organization a trap's source network belongs to
// =============================================================================
// The install operator's list (snmp_trap_source_networks). It is needed only
// when devices of two organizations share an address AND a trap credential:
// otherwise tenantDeviceResolverService tells them apart on its own. list()
// also returns those cases (`clashes`), whose traps are being dropped.
// =============================================================================

const db = require('../config/database');
const { AppError, ConflictError, NotFoundError, ValidationError } = require('../utils/errors');
const { normalizeRoutedSubnets } = require('./wgProvisioningService');
const { invalidateDeviceRoutingCache } = require('./tenantDeviceResolverService');
const { decrypt } = require('../utils/encryption');

const MAX_NETWORKS = 1000;
const MAX_CLASH_ROWS = 5000;
const MAX_CLASHES = 100;

const inPrimary = callback => (typeof db.withPrimaryContext === 'function' ? db.withPrimaryContext(callback) : callback());

/** @returns {{cidr: string, first: number, last: number, prefix: number}} */
function parseNetwork(value) {
  if (typeof value !== 'string' || !value.trim()) throw new ValidationError('A network is required, for example 10.20.0.0/16');
  const text = value.trim();
  const [cidr] = normalizeRoutedSubnets([text.includes('/') ? text : `${text}/32`]);
  const [base, bits] = cidr.split('/');
  const prefix = Number(bits);
  const first = base.split('.').reduce((n, octet) => n * 256 + Number(octet), 0);
  return { cidr, first, last: first + 2 ** (32 - prefix) - 1, prefix };
}

/** What a trap from this device can carry: its community, its SNMPv3 user name. */
function trapCredentials(row) {
  const community = decrypt(row.snmp_trap_community) || decrypt(row.snmp_community);
  return [
    ...(community ? [`c:${community}`] : []),
    ...(row.snmp_v3_security_name && row.snmp_v3_auth_key_encrypted ? [`u:${row.snmp_v3_security_name}`] : []),
  ];
}

/** Addresses whose traps cannot be told apart, from rows of shared addresses. */
function findClashes(rows) {
  const byAddress = new Map();
  for (const row of rows) {
    if (!byAddress.has(row.ip_address)) byAddress.set(row.ip_address, []);
    byAddress.get(row.ip_address).push(row);
  }
  const clashes = [];
  for (const [address, own] of byAddress) {
    const holders = new Map(); // credential -> Map(organization id -> name)
    for (const row of own) {
      for (const credential of trapCredentials(row)) {
        if (!holders.has(credential)) holders.set(credential, new Map());
        holders.get(credential).set(Number(row.organization_id), row.organization_name);
      }
    }
    const organizations = new Map();
    for (const names of holders.values()) {
      if (names.size > 1) for (const [id, name] of names) organizations.set(id, name);
    }
    if (organizations.size) {
      clashes.push({ address, organizations: [...organizations].map(([id, name]) => ({ id, name })) });
    }
  }
  return clashes.slice(0, MAX_CLASHES);
}

function list() {
  return inPrimary(async () => {
    const [networks] = await db.query(
      `SELECT n.id, n.cidr, n.organization_id, o.name AS organization_name, n.created_at
         FROM snmp_trap_source_networks n
         JOIN organizations o ON o.id = n.organization_id AND o.deleted_at IS NULL
        ORDER BY n.first_ip, n.prefix_length`,
    );
    const [organizations] = await db.query(
      `SELECT o.id, o.name
         FROM organizations o
        WHERE o.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM organization_database_configs odc
                           WHERE odc.organization_id = o.id AND odc.isolation_mode = 'isolated')
        ORDER BY o.name, o.id`,
    );
    const [shared] = await db.query(
      `SELECT d.ip_address, d.organization_id, o.name AS organization_name,
              d.snmp_community, d.snmp_trap_community,
              d.snmp_v3_security_name, d.snmp_v3_auth_key_encrypted
         FROM devices d
         JOIN organizations o ON o.id = d.organization_id AND o.status = 'active' AND o.deleted_at IS NULL
        WHERE d.deleted_at IS NULL AND d.ip_address_bin IS NOT NULL
          AND EXISTS (SELECT 1 FROM devices other
                        JOIN organizations oo ON oo.id = other.organization_id
                         AND oo.status = 'active' AND oo.deleted_at IS NULL
                       WHERE other.ip_address_bin = d.ip_address_bin
                         AND other.organization_id <> d.organization_id AND other.deleted_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM organization_database_configs odc
                           WHERE odc.organization_id = d.organization_id AND odc.isolation_mode = 'isolated')
          AND NOT EXISTS (SELECT 1 FROM snmp_trap_source_networks n
                            JOIN organizations no ON no.id = n.organization_id AND no.deleted_at IS NULL
                           WHERE INET_ATON(d.ip_address) BETWEEN n.first_ip AND n.last_ip)
        ORDER BY d.ip_address_bin, d.id
        LIMIT ${MAX_CLASH_ROWS}`,
    );
    return { networks, organizations, clashes: findClashes(shared) };
  });
}

function create({ cidr, organizationId, userId = null }) {
  const network = parseNetwork(cidr);
  const orgId = Number(organizationId);
  if (!Number.isSafeInteger(orgId) || orgId <= 0) throw new ValidationError('An organization is required');
  return inPrimary(async () => {
    const [[organization]] = await db.query(
      `SELECT o.id, o.name, odc.isolation_mode
         FROM organizations o
         LEFT JOIN organization_database_configs odc ON odc.organization_id = o.id
        WHERE o.id = ? AND o.deleted_at IS NULL`,
      [orgId],
    );
    if (!organization) throw new NotFoundError('Organization');
    if (organization.isolation_mode === 'isolated') {
      throw new AppError('Traps are not available for an organization with its own database.', 422, 'ISOLATED_ORGANIZATION');
    }
    const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM snmp_trap_source_networks');
    if (Number(total) >= MAX_NETWORKS) throw new ConflictError(`At most ${MAX_NETWORKS} networks can be listed`);
    // A list entry left by a deleted organization no longer counts; replace it.
    await db.query(
      `DELETE n FROM snmp_trap_source_networks n
         JOIN organizations o ON o.id = n.organization_id
        WHERE n.cidr = ? AND o.deleted_at IS NOT NULL`,
      [network.cidr],
    );
    let id;
    try {
      const [result] = await db.query(
        `INSERT INTO snmp_trap_source_networks (organization_id, cidr, first_ip, last_ip, prefix_length, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [orgId, network.cidr, network.first, network.last, network.prefix, userId],
      );
      id = result.insertId;
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') throw new ConflictError(`${network.cidr} is already in the list`);
      throw err;
    }
    invalidateDeviceRoutingCache();
    return { id, cidr: network.cidr, organization_id: orgId, organization_name: organization.name };
  });
}

function remove(id) {
  return inPrimary(async () => {
    const [[row]] = await db.query('SELECT id, cidr, organization_id FROM snmp_trap_source_networks WHERE id = ?', [id]);
    if (!row) throw new NotFoundError('Network');
    await db.query('DELETE /* org-scoped by: install operator only, any organization */ FROM snmp_trap_source_networks WHERE id = ?', [id]);
    invalidateDeviceRoutingCache();
    return row;
  });
}

module.exports = { list, create, remove, parseNetwork, findClashes };
