// GET /devices?search=: the text search behind the device picker, which must
// reach every device of the organization and not just the first page.

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const app = require('../src/app');

const token = jwt.sign({ sub: 1, email: 'admin@example.com', role: 'admin', orgId: 42 }, config.jwt.secret, { expiresIn: '1h' });
const device = { id: 7, organization_id: 42, name: 'Core switch', ip_address: '10.0.0.2', snmp_community: 'secret-community' };

function searchCalls() {
  return db.query.mock.calls.filter(([sql]) => typeof sql === 'string' && sql.includes('FROM devices') && sql.includes('LIKE'));
}

beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockImplementation((sql) => {
    if (typeof sql !== 'string') return Promise.resolve([[]]);
    if (sql.includes('FROM devices') && sql.includes('LIKE')) {
      return Promise.resolve(sql.includes('COUNT(*)') ? [[{ total: 1 }]] : [[device]]);
    }
    if (sql.includes('WHERE id = ?')) return Promise.resolve([[{ id: 1, email: 'admin@example.com', role: 'admin', status: 'active', organization_id: 42 }]]);
    if (sql.includes('COUNT(*)')) return Promise.resolve([[{ total: 0 }]]);
    return Promise.resolve([[]]);
  });
});

describe('GET /devices?search=', () => {
  test('matches name, address, MAC, serial and model inside the caller\'s organization, by name', async () => {
    const res = await request(app).get('/api/v1/devices?search=core&limit=20').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.meta).toEqual({ total: 1, page: 1, limit: 20, totalPages: 1 });
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({ id: 7, name: 'Core switch' });

    const [sql, params] = searchCalls().find(([s]) => !s.includes('COUNT(*)'));
    expect(sql).toMatch(/organization_id <=> \?/);
    expect(sql).toMatch(/deleted_at IS NULL/);
    for (const column of ['name', 'ip_address', 'mac_address', 'serial_number', 'model']) expect(sql).toContain(`${column} LIKE ?`);
    expect(sql).toMatch(/ORDER BY name ASC, id ASC LIMIT 20 OFFSET 0/);
    expect(params).toEqual([42, '%core%', '%core%', '%core%', '%core%', '%core%']);
  });

  test('does not hand out the SNMP community', async () => {
    const res = await request(app).get('/api/v1/devices?search=core').set('Authorization', `Bearer ${token}`);
    expect(JSON.stringify(res.body)).not.toContain('secret-community');
  });

  test('treats % and _ in the text as those characters and caps the page size', async () => {
    await request(app).get('/api/v1/devices?search=50%25_a&limit=5000').set('Authorization', `Bearer ${token}`);
    const [sql, params] = searchCalls().find(([s]) => !s.includes('COUNT(*)'));
    expect(params[1]).toBe('%50\\%\\_a%');
    expect(sql).toMatch(/LIMIT 100 OFFSET 0/);
  });

  test('an empty search is the plain list', async () => {
    const res = await request(app).get('/api/v1/devices?search=%20').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(searchCalls()).toHaveLength(0);
  });
});
