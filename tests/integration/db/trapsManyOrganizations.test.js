'use strict';
// =============================================================================
// SNMP traps with more than one organization — real UDP, real database
// =============================================================================
// The running receiver gives a trap to the organization that holds the address
// it came from. Customer equipment is not registered, so there the trap's own
// credential decides, and what it cannot tell apart is dropped.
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
  let receiver;
  let registry;
  let encrypt;
  const customers = {};
  let port;

  async function setDevice(org, fields) {
    const values = {
      snmp_community: null, snmp_v3_security_name: null, snmp_v3_auth_protocol: 'sha',
      snmp_v3_auth_key_encrypted: null, client_id: customers[org], ...fields,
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

  beforeAll(async () => {
    relaxLimits();
    port = await unusedUdpPort();
    Object.assign(process.env, {
      SNMP_TRAP_ENABLED: 'true', SNMP_TRAP_PORT: String(port), SNMP_TRAP_BIND_IP: '127.0.0.1',
      SNMP_TRAP_SOURCE_RATE_BURST: '1000', SNMP_TRAP_RATE_MINUTE_BURST: '1000',
    });
    db = require('../../../src/config/database');
    ({ encrypt } = require('../../../src/utils/encryption'));
    for (const org of [FIRST, SECOND, ISOLATED]) {
      await createOrgAdmin(db, org, `TRAP${org}`);
      const [client] = await db.query("INSERT INTO clients (organization_id, name, locale) VALUES (?, 'Customer', 'global')", [org]);
      customers[org] = client.insertId;
    }
    registry = require('../../../src/services/addressRegistryService');
    receiver = require('../../../src/services/snmpTrapReceiver');
    await receiver.start();
  }, 120000);

  afterAll(async () => {
    await receiver?.stop();
    await teardown();
  });

  beforeEach(async () => {
    await db.query('DELETE FROM snmp_traps WHERE organization_id IN (?, ?, ?)', [FIRST, SECOND, ISOLATED]);
    await db.query('DELETE FROM devices WHERE organization_id IN (?, ?, ?)', [FIRST, SECOND, ISOLATED]);
  });

  test('the receiver is ready beside other organizations', () => {
    expect(receiver.getStatus()).toMatchObject({ ready: true, attribution_ready: true, attribution_reason: null });
  });

  test('customer equipment on one address, two communities: each organization gets its own', async () => {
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

  test('customer equipment with one address and one community: dropped, never guessed', async () => {
    await setDevice(FIRST, { snmp_community: 'same-community' });
    await setDevice(SECOND, { snmp_community: 'same-community' });
    await receiver.refreshTrapCredentials();
    await sendCommunity('same-community');
    expect(await stored()).toEqual({});
  });

  test('an address one organization holds: its traps, whatever anyone else copied', async () => {
    // Loopback is nobody's in the product, and it is where this test sends from.
    await setDevice(FIRST, { snmp_community: 'same-community', client_id: null });
    await setDevice(SECOND, { snmp_community: 'same-community' });
    const bytes = Buffer.from('00000000000000000000ffff7f000001', 'hex');
    const [claim] = await db.query(
      "INSERT INTO address_claims (organization_id, cidr, first_ip, last_ip, source) VALUES (?, '127.0.0.1/32', ?, ?, 'network')",
      [FIRST, bytes, bytes],
    );
    try {
      expect(await registry.holderOf('127.0.0.1')).toBe(FIRST);
      await receiver.refreshTrapCredentials();
      await sendCommunity('same-community');
      expect(await stored()).toEqual({ [FIRST]: 1 });
    } finally {
      await db.query('DELETE FROM address_claims WHERE id = ?', [claim.insertId]);
    }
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
    await db.query(
      "INSERT INTO organization_database_configs (organization_id, isolation_mode) VALUES (?, 'isolated')", [ISOLATED],
    );
    try {
      await receiver.refreshTrapCredentials();
      await sendCommunity('same-community');
      expect(await stored()).toEqual({ [FIRST]: 1 });
    } finally {
      await db.query('DELETE FROM organization_database_configs WHERE organization_id = ?', [ISOLATED]);
    }
  });
});
