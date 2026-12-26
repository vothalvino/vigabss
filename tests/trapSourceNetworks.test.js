'use strict';
// The install operator's trap networks: reading a network, and finding the
// addresses that need one. The SQL runs in
// tests/integration/db/trapsManyOrganizations.test.js.

const request = require('supertest');
const jwt = require('./helpers/staffJwt');

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));

const config = require('../src/config');
const db = require('../src/config/database');
const app = require('../src/app');
const { parseNetwork, findClashes } = require('../src/services/trapSourceNetworks');

describe('parseNetwork', () => {
  test('gives the bounds of a network; a bare address is a /32', () => {
    expect(parseNetwork(' 10.20.0.0/16 ')).toEqual({ cidr: '10.20.0.0/16', first: 169082880, last: 169148415, prefix: 16 });
    expect(parseNetwork('192.168.1.5')).toEqual({ cidr: '192.168.1.5/32', first: 3232235781, last: 3232235781, prefix: 32 });
  });

  test.each(['', null, 'nonsense', '10.0.0.0/33', '0.0.0.0/0', '127.0.0.0/8', '2001:db8::/32'])('refuses %s', (value) => {
    expect(() => parseNetwork(value)).toThrow(expect.objectContaining({ statusCode: 422 }));
  });
});

describe('findClashes', () => {
  const row = (organization_id, fields) => ({
    organization_id, organization_name: `Org ${organization_id}`, ip_address: '10.0.0.1',
    snmp_community: null, snmp_trap_community: null, snmp_v3_security_name: null, snmp_v3_auth_key_encrypted: null, ...fields,
  });

  test('a shared address needs an entry only when a credential is shared too', () => {
    expect(findClashes([row(1, { snmp_community: 'a' }), row(2, { snmp_community: 'b' })])).toEqual([]);
    expect(findClashes([row(1, { snmp_community: 'a' }), row(2, { snmp_community: 'a' }), row(3, { snmp_community: 'c' })])).toEqual([
      { address: '10.0.0.1', organizations: [{ id: 1, name: 'Org 1' }, { id: 2, name: 'Org 2' }] },
    ]);
  });

  test('the trap community replaces the polling one, and an SNMPv3 user counts by name', () => {
    expect(findClashes([row(1, { snmp_community: 'a' }), row(2, { snmp_community: 'a', snmp_trap_community: 'own' })])).toEqual([]);
    const v3 = key => ({ snmp_v3_security_name: 'traps', snmp_v3_auth_key_encrypted: key });
    expect(findClashes([row(1, v3('one')), row(2, v3('two'))])).toHaveLength(1);
  });

  test('two devices of one organization are not a clash between organizations', () => {
    expect(findClashes([row(1, { snmp_community: 'a' }), row(1, { snmp_community: 'a' })])).toEqual([]);
  });
});

test('an administrator who is not the install operator is refused', async () => {
  jest.replaceProperty(config, 'installOperatorUserIds', []);
  const user = { id: 4, email: 'admin@example.com', role: 'admin', status: 'active', organization_id: 1 };
  db.query.mockImplementation(async (sql) => {
    if (/SELECT is_install_operator FROM users/.test(sql)) return [[{ is_install_operator: 0 }]];
    return sql.includes('`users`') ? [[user]] : [[]];
  });
  const token = jwt.sign({ sub: 4, email: user.email, role: 'admin', orgId: 1 }, config.jwt.secret, { expiresIn: '1h' });
  const res = await request(app).get('/api/v1/trap-source-networks').set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(403);
  expect(res.body.error.code).toBe('INSTALL_OPERATOR_ONLY');
});
