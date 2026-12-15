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


const token = jwt.sign({ sub: 1, email: 'test@example.com', role: 'admin', orgId: 1 }, config.jwt.secret, { expiresIn: '1h' });
const get = (path) => request(app).get(path).set('Authorization', `Bearer ${token}`).set('X-Org-Id', '1');

/** Answer each query by the table it reads. */
function mockTables(tables) {
  db.query.mockImplementation((sql) => {
    const text = String(sql);
    if (/COUNT\(\*\)/.test(text)) return Promise.resolve([[{ total: 1 }]]);
    for (const [pattern, rows] of tables) if (pattern.test(text)) return Promise.resolve([rows]);
    return Promise.resolve([[]]);
  });
}
const callFor = (pattern) => db.query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params })).find((c) => pattern.test(c.sql));

beforeEach(() => {
  jest.resetAllMocks();
  User.findById.mockResolvedValue({ id: 1, email: 'test@example.com', status: 'active', role: 'admin', organization_id: 1 });
});

describe('refund requests name the dispute or chargeback they settle', () => {
  const refund = (over) => ({ id: 5, organization_id: 1, client_id: 7, payment_id: 20, invoice_id: 30, amount: '50.00', status: 'requested', requested_by: null, ...over });

  test('a dispute about the same payment wins over one about the same invoice; another client\'s dispute is ignored', async () => {
    mockTables([
      [/FROM chargebacks/, [{ id: 3, linked_refund_request_id: 5 }]],
      [/FROM billing_disputes/, [
        { id: 11, client_id: 7, payment_id: null, invoice_id: 30 },
        { id: 12, client_id: 7, payment_id: 20, invoice_id: null },
        { id: 13, client_id: 8, payment_id: 20, invoice_id: null },
        { id: 14, client_id: 7, payment_id: null, invoice_id: 31 },
      ]],
      [/refund_requests/, [refund(), refund({ id: 6, payment_id: null, invoice_id: 31 }), refund({ id: 7, payment_id: null, invoice_id: null })]],
    ]);
    const res = await get('/api/v1/refund-requests');
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => [r.id, r.source_dispute_id, r.source_chargeback_id])).toEqual([[5, 12, 3], [6, 14, null], [7, null, null]]);
    const disputes = callFor(/FROM billing_disputes/);
    expect(disputes.sql).toMatch(/organization_id <=> \?/);
    expect(disputes.sql).toMatch(/deleted_at IS NULL/);
    expect(disputes.params).toEqual([1, 20, 30, 31]);
    const chargebacks = callFor(/FROM chargebacks/);
    expect(chargebacks.sql).toMatch(/organization_id <=> \?/);
    expect(chargebacks.params).toEqual([1, 5, 6, 7]);
  });

  test('the list still comes back when the lookup fails', async () => {
    db.query.mockImplementation((sql) => {
      const text = String(sql);
      if (/FROM chargebacks|FROM billing_disputes/.test(text)) return Promise.reject(new Error('down'));
      return Promise.resolve(/COUNT\(\*\)/.test(text) ? [[{ total: 1 }]] : [/refund_requests/.test(text) ? [refund()] : []]);
    });
    const res = await get('/api/v1/refund-requests');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
  });
});

describe('chargebacks and their case', () => {
  const chargeback = { id: 1, organization_id: 1, payment_id: 20, amount: '100.00', currency: 'MXN', status: 'received', linked_refund_request_id: null };

  test('the list names the newest dispute about the same payment', async () => {
    mockTables([
      [/FROM billing_disputes/, [{ id: 11, client_id: 7, payment_id: 20, invoice_id: null }, { id: 15, client_id: 7, payment_id: 20, invoice_id: null }]],
      [/FROM payments/, [{ id: 20, client_id: 7 }]],
      [/chargebacks/, [chargeback, { ...chargeback, id: 2, payment_id: null }]],
    ]);
    const res = await get('/api/v1/chargebacks');
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => [r.id, r.dispute_id, r.client_id])).toEqual([[1, 15, 7], [2, null, null]]);
  });

  const put = (body) => request(app).put('/api/v1/chargebacks/1').set('Authorization', `Bearer ${token}`).set('X-Org-Id', '1').send(body);

  test('refuses to tie a chargeback to a refund request of another organization', async () => {
    mockTables([[/FROM refund_requests/, []], [/chargebacks/, [chargeback]]]);
    const res = await put({ linked_refund_request_id: 99 });
    expect(res.status).toBe(422);
    expect(callFor(/FROM refund_requests/).params).toEqual([1, 99]);
    expect(callFor(/UPDATE/)).toBeUndefined();
  });

  test('ties it to one of its own, and unties it with null', async () => {
    mockTables([[/FROM refund_requests/, [{ id: 5 }]], [/chargebacks/, [chargeback]]]);
    expect((await put({ linked_refund_request_id: 5 })).status).toBe(200);
    expect(callFor(/UPDATE/).params).toContain(5);
    db.query.mockClear();
    expect((await put({ linked_refund_request_id: null })).status).toBe(200);
    expect(callFor(/FROM refund_requests/)).toBeUndefined();
    expect(callFor(/UPDATE/).params).toContain(null);
  });
});
