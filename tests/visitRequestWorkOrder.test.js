// =============================================================================
// VigaBSS 5.0 — Chargeback Routes Integration Tests
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

jest.mock('../src/models/User');

jest.mock('../src/utils/logger', () => {
  const mock = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    child: jest.fn(() => mock),
  };
  return mock;
});

jest.mock('../src/services/auditLog', () => ({
  log: jest.fn().mockResolvedValue(undefined),
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const User = require('../src/models/User');
const app = require('../src/app');


const tokenFor = (role, sub) => jwt.sign({ sub, email: 'test@example.com', role, orgId: 1 }, config.jwt.secret, { expiresIn: '1h' });
const post = (body, token) => request(app).post('/api/v1/work-orders').set('Authorization', `Bearer ${token}`).set('X-Org-Id', '1').send(body);
const body = { title: 'Visit requested from the portal', client_id: 7, portal_service_request_id: 9 };
const visit = { client_id: 7, request_type: 'visit_schedule', status: 'approved', work_order_id: null };

/** The request the lookup finds (or none), with every other read answered. */
function mockDb(found) {
  db.query.mockImplementation((sql) => {
    const text = String(sql);
    if (/FROM portal_service_requests/.test(text)) return Promise.resolve([found ? [found] : []]);
    if (/INSERT INTO work_orders/.test(text)) return Promise.resolve([{ insertId: 55 }]);
    if (/SELECT \* FROM work_orders WHERE id/.test(text)) return Promise.resolve([[{ id: 55, organization_id: 1, client_id: 7, assigned_to: null }]]);
    if (/^\s*UPDATE/.test(text)) return Promise.resolve([{ affectedRows: 1 }]);
    return Promise.resolve([[{ id: 7, organization_id: 1 }]]);
  });
}
const callFor = (pattern) => db.query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params })).find((c) => pattern.test(c.sql));

beforeEach(() => {
  jest.resetAllMocks();
  User.findById.mockResolvedValue({ id: 1, email: 'test@example.com', status: 'active', role: 'admin', organization_id: 1 });
});

describe('a work order created for a portal visit request', () => {
  test('is recorded on the request, inside the organization', async () => {
    mockDb(visit);
    const res = await post(body, tokenFor('admin', 1));
    expect(res.status).toBe(201);
    expect(callFor(/FROM portal_service_requests/).params).toEqual([9, 1]);
    const link = callFor(/UPDATE portal_service_requests SET work_order_id/);
    expect(link.sql).toMatch(/organization_id <=> \?/);
    expect(link.sql).toMatch(/work_order_id IS NULL/);
    expect(link.params).toEqual([55, 9, 1]);
  });

  test.each([
    ['a request that does not exist here', null],
    ['a request that is not a visit', { ...visit, request_type: 'static_ip_request' }],
    ['a visit not approved yet', { ...visit, status: 'pending' }],
    ['a visit that already has one', { ...visit, work_order_id: 40 }],
    ['another client\'s visit', { ...visit, client_id: 8 }],
  ])('is refused for %s, and nothing is created', async (_name, found) => {
    mockDb(found);
    const res = await post(body, tokenFor('admin', 1));
    expect(res.status).toBe(422);
    expect(callFor(/INSERT INTO work_orders/)).toBeUndefined();
  });

  test('needs the right to update portal requests', async () => {
    User.findById.mockResolvedValue({ id: 4, email: 'test@example.com', status: 'active', role: 'technician', organization_id: 1 });
    User.getPermissions.mockResolvedValue(['work_orders.create', 'work_orders.view']);
    mockDb(visit);
    const res = await post(body, tokenFor('technician', 4));
    expect(res.status).toBe(403);
    expect(callFor(/INSERT INTO work_orders/)).toBeUndefined();
  });

  test('an ordinary work order touches no request', async () => {
    mockDb(visit);
    const res = await post({ title: 'Check tower', client_id: 7 }, tokenFor('admin', 1));
    expect(res.status).toBe(201);
    expect(callFor(/portal_service_requests/)).toBeUndefined();
  });
});
