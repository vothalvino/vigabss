// =============================================================================
// /billing-adjustments — the record an adjustment is about must be the
// client's own, and the list names the client, the record and the approver.
// =============================================================================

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

const TOKEN = jwt.sign({ sub: 1, email: 'admin@example.com', role: 'admin', orgId: 42 }, config.jwt.secret, { expiresIn: '1h' });
const USER_ROW = [[{ id: 1, email: 'admin@example.com', role: 'admin', status: 'active', organization_id: 42 }]];
const BODY = { client_id: 5, entity_type: 'invoice', entity_id: 20, adjustment_type: 'discount', amount_delta: 50, reason: 'Goodwill' };

const post = (body) => request(app).post('/api/v1/billing-adjustments').set('Authorization', `Bearer ${TOKEN}`).send(body);
const sqlOf = (re) => db.query.mock.calls.filter(([sql]) => typeof sql === 'string' && re.test(sql));

/** `found`: which lookups find a row. */
function mockDb({ client = true, record = true } = {}) {
  db.query.mockImplementation((sql) => {
    if (/FROM clients c WHERE c\.id = \?/.test(sql)) return Promise.resolve([client ? [{ id: 5 }] : []]);
    if (/FROM (invoices i|payments p|credit_notes cn) WHERE \w+\.id = \?/.test(sql)) return Promise.resolve([record ? [{ id: 20 }] : []]);
    if (/INSERT INTO `?billing_adjustments/.test(sql)) return Promise.resolve([{ insertId: 9 }]);
    if (/FROM `?billing_adjustments/.test(sql)) return Promise.resolve([[{ id: 9, ...BODY }]]);
    return Promise.resolve(USER_ROW);
  });
}
const inserted = () => sqlOf(/INSERT INTO `?billing_adjustments/);

beforeEach(() => { jest.clearAllMocks(); });

describe('POST /billing-adjustments', () => {
  test('records an adjustment about the client\'s own invoice', async () => {
    mockDb();
    const res = await post(BODY);
    expect(res.status).toBe(201);
    const [sql, params] = sqlOf(/FROM invoices i WHERE/)[0];
    expect(sql).toMatch(/i\.organization_id <=> \? AND i\.client_id = \? AND i\.deleted_at IS NULL/);
    expect(params).toEqual([20, 42, 5]);
    expect(inserted()).toHaveLength(1);
  });

  test.each([
    ['payment', /FROM payments p WHERE/],
    ['credit_note', /FROM credit_notes cn WHERE/],
  ])('checks a %s against the client and the organization', async (entityType, re) => {
    mockDb();
    await post({ ...BODY, entity_type: entityType });
    expect(sqlOf(re)[0][1]).toEqual([20, 42, 5]);
  });

  test('refuses a record that is not this client\'s', async () => {
    mockDb({ record: false });
    const res = await post(BODY);
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toMatch(/does not belong to this client/);
    expect(inserted()).toHaveLength(0);
  });

  test('refuses a client outside the organization', async () => {
    mockDb({ client: false });
    const res = await post(BODY);
    expect(res.status).toBe(422);
    expect(inserted()).toHaveLength(0);
  });

  test('an adjustment on the account needs no record and stores the client', async () => {
    mockDb();
    const res = await post({ client_id: 5, entity_type: 'balance', adjustment_type: 'correction', amount_delta: -10, reason: 'Fix' });
    expect(res.status).toBe(201);
    expect(sqlOf(/FROM (invoices i|payments p|credit_notes cn) WHERE/)).toHaveLength(0);
    expect(inserted()[0][1]).toEqual(expect.arrayContaining(['balance', 5]));
  });

  test('anything but the account needs a record', async () => {
    mockDb();
    const res = await post({ ...BODY, entity_id: undefined });
    expect(res.status).toBe(422);
    expect(inserted()).toHaveLength(0);
  });
});

describe('GET /billing-adjustments', () => {
  test('names the client, the record and the approver', async () => {
    db.query.mockImplementation((sql) => {
      if (/COUNT\(\*\)/.test(sql)) return Promise.resolve([[{ total: 2 }]]);
      if (/FROM `?billing_adjustments/.test(sql)) {
        return Promise.resolve([[
          { id: 1, client_id: 5, entity_type: 'invoice', entity_id: 20, approved_by: 1 },
          { id: 2, client_id: 5, entity_type: 'balance', entity_id: 5, approved_by: null },
        ]]);
      }
      if (/c\.name AS label FROM clients c/.test(sql)) return Promise.resolve([[{ id: 5, label: 'Ana Ruiz' }]]);
      if (/i\.invoice_number AS label/.test(sql)) return Promise.resolve([[{ id: 20, label: 'INV-0020' }]]);
      if (/AS label FROM users u/.test(sql)) return Promise.resolve([[{ id: 1, label: 'Sam Admin' }]]);
      return Promise.resolve(USER_ROW);
    });
    const res = await request(app).get('/api/v1/billing-adjustments').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ client_name: 'Ana Ruiz', entity_label: 'INV-0020', approved_by_name: 'Sam Admin' });
    expect(res.body.data[1]).toMatchObject({ client_name: 'Ana Ruiz', entity_label: null, approved_by_name: null });
    const [sql, params] = sqlOf(/i\.invoice_number AS label/)[0];
    expect(sql).toMatch(/i\.organization_id <=> \? AND i\.id IN \(\?\)/);
    expect(params).toEqual([42, 20]);
    // Nothing is looked up for a kind of record no row has.
    expect(sqlOf(/FROM payments p WHERE/)).toHaveLength(0);
  });
});
