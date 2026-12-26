'use strict';
// =============================================================================
// SNMP traps with more than one organization — real UDP, real database
// =============================================================================
// Two organizations have a device at the same address. The running receiver
// must give each trap to the organization whose credential it carries, drop
// what it cannot tell apart, and follow the install operator's network list.
//
// Runs only in CI's db-integration job (DB_INTEGRATION=1).
// =============================================================================

const dgram = require('node:dgram');
const { once } = require('node:events');
const { describeDb, relaxLimits, createOrgAdmin, teardown } = require('./realDb');

const FIRST = 9931;
const SECOND = 9932;
const ISOLATED = 9933;
const LINK_DOWN = '1.3.6.1.6.3.1.1.5.3';

async function unusedUdpPort() {
  const socket = dgram.createSocket('udp4');
  socket.bind(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

describeDb('SNMP traps with more than one organization', () => {
  const snmp = require('net-snmp');
  let db;
  let app;
  let request;
  let receiver;
  let encrypt;
  let operator;
  let first;
  let port;

  async function setDevice(org, fields) {
    const values = {
      snmp_community: null, snmp_v3_security_name: null, snmp_v3_auth_protocol: 'sha',
      snmp_v3_auth_key_encrypted: null, ...fields,
    };
    for (const key of ['snmp_community', 'snmp_v3_auth_key_encrypted']) {
      if (values[key]) values[key] = encrypt(values[key]);
    }
    await db.query('DELETE FROM devices WHERE organization_id = ?', [org]);
    const row = { organization_id: org, name: `Router ${org}`, type: 'router', ip_address: '127.0.0.1', ...values };
    await db.query(
      `INSERT INTO devices (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
      Object.values(row),
    );
  }

  const stored = async () => {
    const [rows] = await db.query(
      'SELECT organization_id, COUNT(*) AS n FROM snmp_traps WHERE organization_id IN (?, ?, ?) GROUP BY organization_id',
      [FIRST, SECOND, ISOLATED],
    );
    return Object.fromEntries(rows.map(row => [row.organization_id, Number(row.n)]));
  };

  // Send, then wait until the receiver has dealt with it.
  async function send(session) {
    await new Promise((resolve, reject) => {
      session.trap(LINK_DOWN, error => { session.close(); return error ? reject(error) : resolve(); });
    });
    do {
      await new Promise(resolve => { setTimeout(resolve, 150); });
    } while (receiver.getStatus().in_flight);
  }
  const sendCommunity = community => send(snmp.createSession('127.0.0.1', community, {
    version: snmp.Version2c, trapPort: port, sourceAddress: '127.0.0.1', retries: 0, timeout: 1000,
  }));
  const sendUser = (name, authKey) => send(snmp.createV3Session('127.0.0.1', {
    name, level: snmp.SecurityLevel.authNoPriv, authProtocol: snmp.AuthProtocols.sha, authKey,
  }, { trapPort: port, retries: 0, timeout: 1000 }));

  const networks = (method, path = '', token = operator.token) => request(app)[method](`/api/v1/trap-source-networks${path}`)
    .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    relaxLimits();
    port = await unusedUdpPort();
    Object.assign(process.env, {
      SNMP_TRAP_ENABLED: 'true', SNMP_TRAP_PORT: String(port), SNMP_TRAP_BIND_IP: '127.0.0.1',
      SNMP_TRAP_SOURCE_RATE_BURST: '1000', SNMP_TRAP_RATE_MINUTE_BURST: '1000',
    });
    db = require('../../../src/config/database');
    ({ encrypt } = require('../../../src/utils/encryption'));
    first = await createOrgAdmin(db, FIRST, 'TRAPONE');
    operator = await createOrgAdmin(db, SECOND, 'TRAPTWO');
    await createOrgAdmin(db, ISOLATED, 'TRAPISO');
    await db.query('UPDATE users SET is_install_operator = 1 WHERE id = ?', [operator.userId]);
    await db.query('UPDATE users SET is_install_operator = 0 WHERE id = ?', [first.userId]);
    app = require('../../../src/app');
    request = require('supertest');
    receiver = require('../../../src/services/snmpTrapReceiver');
    await receiver.start();
  }, 120000);

  afterAll(async () => {
    await receiver?.stop();
    await teardown();
  });

  beforeEach(async () => {
    await db.query('DELETE FROM snmp_traps WHERE organization_id IN (?, ?, ?)', [FIRST, SECOND, ISOLATED]);
    await db.query('DELETE FROM snmp_trap_source_networks');
  });

  test('the receiver is ready beside other organizations', () => {
    expect(receiver.getStatus()).toMatchObject({ ready: true, attribution_ready: true, attribution_reason: null });
  });

  test('one address, two communities: each organization gets its own', async () => {
    await setDevice(FIRST, { snmp_community: 'alpha-community' });
    await setDevice(SECOND, { snmp_community: 'beta-community' });
    await receiver.refreshTrapCredentials();
    await sendCommunity('alpha-community');
    expect(await stored()).toEqual({ [FIRST]: 1 });
    await sendCommunity('beta-community');
    await sendCommunity('beta-community');
    await sendCommunity('neither-community');
    expect(await stored()).toEqual({ [FIRST]: 1, [SECOND]: 2 });
  });

  test('one address and one community: dropped, shown to the operator, settled by the list', async () => {
    await setDevice(FIRST, { snmp_community: 'same-community' });
    await setDevice(SECOND, { snmp_community: 'same-community' });
    await receiver.refreshTrapCredentials();
    await sendCommunity('same-community');
    expect(await stored()).toEqual({});

    const listed = await networks('get');
    expect(listed.status).toBe(200);
    expect(listed.body.data.clashes).toEqual([{
      address: '127.0.0.1',
      organizations: expect.arrayContaining([
        expect.objectContaining({ id: FIRST }), expect.objectContaining({ id: SECOND }),
      ]),
    }]);

    // The product refuses to list loopback, which is where this test sends from.
    expect((await networks('post').send({ cidr: '127.0.0.0/8', organization_id: FIRST })).status).toBe(422);
    const [row] = await db.query(
      `INSERT INTO snmp_trap_source_networks (organization_id, cidr, first_ip, last_ip, prefix_length)
       VALUES (?, '127.0.0.0/8', INET_ATON('127.0.0.0'), INET_ATON('127.255.255.255'), 8)`, [FIRST],
    );
    require('../../../src/services/tenantDeviceResolverService').invalidateDeviceRoutingCache();
    await receiver.refreshTrapCredentials();
    await sendCommunity('same-community');
    expect(await stored()).toEqual({ [FIRST]: 1 });
    expect((await networks('get')).body.data.clashes).toEqual([]);

    // A narrower network of the other organization wins.
    await db.query(
      `INSERT INTO snmp_trap_source_networks (organization_id, cidr, first_ip, last_ip, prefix_length)
       VALUES (?, '127.0.0.1/32', INET_ATON('127.0.0.1'), INET_ATON('127.0.0.1'), 32)`, [SECOND],
    );
    await receiver.refreshTrapCredentials();
    await sendCommunity('same-community');
    expect(await stored()).toEqual({ [FIRST]: 1, [SECOND]: 1 });
    expect((await networks('delete', `/${row.insertId}`)).status).toBe(204);
  });

  test('an SNMPv3 user of another address does not disturb the same name here', async () => {
    await setDevice(FIRST, { snmp_v3_security_name: 'traps', snmp_v3_auth_key_encrypted: 'first-passphrase' });
    await setDevice(SECOND, { ip_address: '10.99.0.1', snmp_v3_security_name: 'traps', snmp_v3_auth_key_encrypted: 'second-passphrase' });
    await receiver.refreshTrapCredentials();
    await sendUser('traps', 'first-passphrase');
    expect(await stored()).toEqual({ [FIRST]: 1 });
    await sendUser('traps', 'second-passphrase');
    expect(await stored()).toEqual({ [FIRST]: 1 });
  });

  test('an organization with its own database neither receives nor blocks', async () => {
    await setDevice(FIRST, { snmp_community: 'same-community' });
    await setDevice(ISOLATED, { snmp_community: 'same-community' });
    await db.query('DELETE FROM devices WHERE organization_id = ?', [SECOND]);
    await db.query(
      "INSERT INTO organization_database_configs (organization_id, isolation_mode) VALUES (?, 'isolated')", [ISOLATED],
    );
    try {
      await receiver.refreshTrapCredentials();
      await sendCommunity('same-community');
      expect(await stored()).toEqual({ [FIRST]: 1 });
      const refused = await networks('post').send({ cidr: '10.50.0.0/16', organization_id: ISOLATED });
      expect(refused.status).toBe(422);
      expect(refused.body.error.code).toBe('ISOLATED_ORGANIZATION');
    } finally {
      await db.query('DELETE FROM organization_database_configs WHERE organization_id = ?', [ISOLATED]);
    }
  });

  test('only the install operator manages the list', async () => {
    expect((await networks('get', '', first.token)).status).toBe(403);
    expect((await networks('post', '', first.token).send({ cidr: '10.60.0.0/16', organization_id: FIRST })).status).toBe(403);

    const added = await networks('post').send({ cidr: '10.60.0.0/16', organization_id: FIRST });
    expect(added.status).toBe(201);
    expect(added.body.data).toMatchObject({ cidr: '10.60.0.0/16', organization_id: FIRST });
    expect((await networks('post').send({ cidr: '10.60.0.0/16', organization_id: SECOND })).status).toBe(409);
    expect((await networks('post').send({ cidr: 'nonsense', organization_id: FIRST })).status).toBe(422);
    expect((await networks('post').send({ cidr: '10.61.0.0/16', organization_id: 1 })).status).toBeGreaterThanOrEqual(400);
    expect((await networks('delete', `/${added.body.data.id}`)).status).toBe(204);
    expect((await networks('get')).body.data.networks).toEqual([]);
  });
});
