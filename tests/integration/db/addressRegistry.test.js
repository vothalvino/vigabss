'use strict';
// =============================================================================
// An address belongs to one organization — real database, real routes
// =============================================================================
// Runs only in CI's db-integration job (DB_INTEGRATION=1).
// =============================================================================

const { describeDb, relaxLimits, createOrgAdmin, teardown } = require('./realDb');

const NORTH = 9941;
const SOUTH = 9942;
const OWN_DATABASE = 9943;
const ALL = [NORTH, SOUTH, OWN_DATABASE];

describeDb('an address belongs to one organization', () => {
  let db;
  let app;
  let request;
  let registry;
  const admin = {};

  const call = (org, method, path, body) => {
    const req = request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${admin[org].token}`);
    return body === undefined ? req : req.send(body);
  };
  const pool = (org, network, mask = '255.255.0.0') => call(org, 'post', '/ip-pools', { name: `Pool ${network}`, network, subnet_mask: mask });
  const device = (org, ip, extra = {}) => call(org, 'post', '/devices', { name: `Router ${ip}`, type: 'router', ip_address: ip, ...extra });
  const claims = async (org) => {
    const [rows] = await db.query('SELECT cidr, source, status FROM address_claims WHERE organization_id = ? ORDER BY first_ip, last_ip DESC', [org]);
    return rows.map(row => `${row.source} ${row.cidr} ${row.status}`);
  };
  const refused = (res, cidr) => {
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain(`${cidr} is already in use`);
    // Nothing about whose it is. The request id is random and may hold any digits.
    const { requestId: _requestId, ...error } = res.body.error;
    expect(JSON.stringify({ ...res.body, error })).not.toMatch(/ADDR99|Pool |994\d/);
  };

  beforeAll(async () => {
    relaxLimits();
    db = require('../../../src/config/database');
    for (const org of ALL) {
      admin[org] = await createOrgAdmin(db, org, `ADDR${org}`);
      await db.query('UPDATE users SET is_install_operator = ? WHERE id = ?', [org === SOUTH ? 1 : 0, admin[org].userId]);
    }
    app = require('../../../src/app');
    request = require('supertest');
    registry = require('../../../src/services/addressRegistryService');
  }, 120000);

  beforeEach(async () => {
    for (const table of ['address_claims', 'devices', 'ip_pools', 'nas', 'contracts']) {
      await db.query(`DELETE FROM ${table} WHERE organization_id IN (?, ?, ?)`, ALL);
    }
  });
  afterAll(teardown);

  test('a pool is refused when another organization has any of its addresses', async () => {
    expect((await pool(NORTH, '10.140.0.0')).status).toBe(201);
    refused(await pool(SOUTH, '10.140.0.0'), '10.140.0.0/16');
    refused(await pool(SOUTH, '10.140.7.0', '255.255.255.0'), '10.140.7.0/24');
    refused(await pool(SOUTH, '10.0.0.0', '255.0.0.0'), '10.0.0.0/8');
    expect((await pool(SOUTH, '10.141.0.0')).status).toBe(201);
    expect(await claims(SOUTH)).toEqual(['pool 10.141.0.0/16 held']);
  });

  test('devices, routers and registered networks follow the same rule, and an organization may nest its own', async () => {
    expect((await call(NORTH, 'post', '/ip-networks', { cidr: '10.142.0.0/16', name: 'Towers' })).status).toBe(201);
    expect((await device(NORTH, '10.142.0.9')).status).toBe(201);
    refused(await device(SOUTH, '10.142.0.10'), '10.142.0.10/32');
    refused(await call(SOUTH, 'post', '/nas', { name: 'Core', ip_address: '10.142.0.11', secret: 'integration-only', type: 'mikrotik' }), '10.142.0.11/32');
    refused(await call(SOUTH, 'post', '/ip-networks', { cidr: '10.142.8.0/24' }), '10.142.8.0/24');
    // 192.168.88.x is a range like any other.
    expect((await device(NORTH, '192.168.88.1')).status).toBe(201);
    refused(await device(SOUTH, '192.168.88.1'), '192.168.88.1/32');
  });

  test('moving a device is checked, and other edits are not', async () => {
    await device(NORTH, '10.143.0.1');
    const { body } = await device(SOUTH, '10.143.0.2');
    const { id } = body.data;
    refused(await call(SOUTH, 'put', `/devices/${id}`, { name: 'Router', type: 'router', ip_address: '10.143.0.1' }), '10.143.0.1/32');
    expect((await call(SOUTH, 'put', `/devices/${id}`, { name: 'Renamed', type: 'router', ip_address: '10.143.0.3' })).status).toBe(200);
    expect(await claims(SOUTH)).toEqual(['device 10.143.0.3/32 held']);
  });

  test('deleting a record frees its addresses; restoring it is refused once they are taken', async () => {
    const { body } = await device(NORTH, '10.144.0.1');
    expect((await call(NORTH, 'delete', `/devices/${body.data.id}`)).status).toBe(204);
    expect((await device(SOUTH, '10.144.0.1')).status).toBe(201);
    refused(await call(NORTH, 'post', `/devices/${body.data.id}/restore`), '10.144.0.1/32');
  });

  test('customers\' own equipment may repeat, and a customer\'s fixed address is respected', async () => {
    const customer = {};
    for (const org of [NORTH, SOUTH]) {
      const [row] = await db.query("INSERT INTO clients (organization_id, name, locale) VALUES (?, 'Customer', 'global')", [org]);
      customer[org] = row.insertId;
      expect((await device(org, '192.168.1.1', { client_id: row.insertId })).status).toBe(201);
    }
    expect(await claims(NORTH)).toEqual([]);

    const provisioning = require('../../../src/services/subscriberProvisioningService');
    await pool(NORTH, '10.145.0.0');
    await expect(provisioning.assertIpAvailable(db, { ip: '10.145.0.20', organizationId: SOUTH }))
      .rejects.toMatchObject({ statusCode: 409, message: '10.145.0.20 is already in use' });
    await provisioning.assertIpAvailable(db, { ip: '10.145.0.20', organizationId: NORTH });
  });

  test('two organizations registering at the same moment: exactly one gets it', async () => {
    const answers = await Promise.all([pool(NORTH, '10.146.0.0'), pool(SOUTH, '10.146.0.0'), device(SOUTH, '10.146.0.1'), device(NORTH, '10.146.0.1')]);
    const held = [...new Set((await Promise.all([claims(NORTH), claims(SOUTH)])).map((rows, i) => (rows.length ? i : null)).filter(i => i !== null))];
    expect(held).toHaveLength(1);
    expect(answers.filter(res => res.status === 201)).toHaveLength(2);
    expect(answers.filter(res => res.status === 409)).toHaveLength(2);
  });

  test('duplicates from before the upgrade: the older has it, nothing is removed, and the operator releases it', async () => {
    const insert = (org, at) => db.query(
      "INSERT INTO ip_pools (organization_id, name, network, subnet_mask, created_at) VALUES (?, 'Old', '10.147.0.0', '255.255.0.0', ?)", [org, at],
    );
    await insert(SOUTH, '2026-03-01 00:00:00');
    await insert(NORTH, '2026-02-01 00:00:00');
    await registry.reconcile();
    expect(await claims(NORTH)).toEqual(['pool 10.147.0.0/16 held']);
    expect(await claims(SOUTH)).toEqual(['pool 10.147.0.0/16 duplicate']);
    // The same answer the second time.
    expect(await registry.reconcile()).toMatchObject({ added: 0, removed: 0 });

    const own = await call(SOUTH, 'get', '/ip-networks');
    expect(own.body.data.conflicts).toEqual([expect.objectContaining({ cidr: '10.147.0.0/16', status: 'duplicate' })]);
    const [[old]] = await db.query('SELECT id FROM ip_pools WHERE organization_id = ?', [SOUTH]);
    expect((await call(SOUTH, 'put', `/ip-pools/${old.id}`, { name: 'Still editable' })).status).toBe(200);

    expect((await call(NORTH, 'get', '/ip-networks/all')).status).toBe(403);
    const all = await call(SOUTH, 'get', '/ip-networks/all?search=10.147.3.4');
    expect(all.status).toBe(200);
    expect(all.body.data.ranges).toEqual([expect.objectContaining({ cidr: '10.147.0.0/16', organization_id: NORTH })]);
    expect(all.body.data.duplicates).toEqual([expect.objectContaining({ organization_id: SOUTH, held_by: `ADDR${NORTH} ISP` })]);

    const { id } = all.body.data.ranges[0];
    expect((await call(NORTH, 'post', `/ip-networks/${id}/release`)).status).toBe(403);
    expect((await call(SOUTH, 'post', `/ip-networks/${id}/release`)).status).toBe(200);
    // The one that was waiting has it; the other keeps its pool without it.
    expect(await claims(SOUTH)).toEqual(['pool 10.147.0.0/16 held']);
    expect(await claims(NORTH)).toEqual(['pool 10.147.0.0/16 released']);
    await registry.reconcile();
    expect(await claims(NORTH)).toEqual(['pool 10.147.0.0/16 released']);
    const [[kept]] = await db.query('SELECT COUNT(*) AS n FROM ip_pools WHERE organization_id = ? AND deleted_at IS NULL', [NORTH]);
    expect(Number(kept.n)).toBe(1);
  });

  test('releasing a network takes everything of that organization inside it, and only from the outside in', async () => {
    const { body } = await call(NORTH, 'post', '/ip-networks', { cidr: '10.148.0.0/16' });
    await device(NORTH, '10.148.0.1');
    const [[inner]] = await db.query("SELECT id FROM address_claims WHERE organization_id = ? AND source = 'device'", [NORTH]);
    expect((await call(SOUTH, 'post', `/ip-networks/${inner.id}/release`)).status).toBe(409);
    expect((await call(SOUTH, 'post', `/ip-networks/${body.data.id}/release`)).status).toBe(200);
    expect(await claims(NORTH)).toEqual(['device 10.148.0.1/32 released']);
    expect((await pool(SOUTH, '10.148.0.0')).status).toBe(201);
  });

  test('an organization with its own database is held to the same rule', async () => {
    const { encrypt } = require('../../../src/utils/encryption');
    const base = db.baseConnectionConfig;
    await db.query(
      `INSERT INTO organization_database_configs (organization_id, isolation_mode, db_host, db_port, db_name, db_user, db_password_encrypted)
       VALUES (?, 'isolated', ?, ?, ?, ?, ?)`,
      [OWN_DATABASE, base.host, base.port, base.database, base.user, encrypt(base.password)],
    );
    db.invalidateTenantDbConfig(OWN_DATABASE);
    try {
      expect((await pool(OWN_DATABASE, '10.149.0.0')).status).toBe(201);
      expect(await claims(OWN_DATABASE)).toEqual(['pool 10.149.0.0/16 held']);
      refused(await pool(NORTH, '10.149.0.0'), '10.149.0.0/16');
      expect((await pool(NORTH, '10.150.0.0')).status).toBe(201);
      refused(await pool(OWN_DATABASE, '10.150.0.0'), '10.150.0.0/16');
    } finally {
      await db.query('DELETE FROM organization_database_configs WHERE organization_id = ?', [OWN_DATABASE]);
      db.invalidateTenantDbConfig(OWN_DATABASE);
    }
  });

  test('IPv6, and what cannot be registered', async () => {
    expect((await call(NORTH, 'post', '/ip-networks', { cidr: '2001:db8:4000::/36' })).status).toBe(201);
    refused(await call(SOUTH, 'post', '/ip-pools', { name: 'Six', ip_version: '6', network: '2001:db8:4100::/40' }), '2001:db8:4100::/40');
    for (const cidr of ['nonsense', '10.0.0.0/33', '0.0.0.0/0', '127.0.0.0/8', '10.151.0.1/16', 'fe80::/16']) {
      expect((await call(NORTH, 'post', '/ip-networks', { cidr })).status).toBe(422);
    }
    const [own] = (await call(NORTH, 'get', '/ip-networks')).body.data.networks;
    expect((await call(SOUTH, 'delete', `/ip-networks/${own.id}`)).status).toBe(404);
    expect((await call(NORTH, 'delete', `/ip-networks/${own.id}`)).status).toBe(204);
  });
});
