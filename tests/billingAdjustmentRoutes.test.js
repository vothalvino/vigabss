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

jest.mock('../src/services/billingAdjustmentService', () => ({
  apply: jest.fn(),
  preview: jest.fn(),
  record: jest.fn(),
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const billingAdjustmentService = require('../src/services/billingAdjustmentService');
const User = require('../src/models/User');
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
    return Promise.resolve(USER_ROW);
  });
}
const applied = () => billingAdjustmentService.apply.mock.calls;

beforeEach(() => {
  jest.clearAllMocks();
  billingAdjustmentService.apply.mockResolvedValue({
    adjustment: { id: 9, ...BODY },
    credit_note: { id: 31, credit_note_number: 'NC-000031' },
    invoice: null,
    cfdi: { state: 'stamped', error: null },
  });
});

describe('POST /billing-adjustments', () => {
  test('a credit on the client\'s own invoice is applied and reports what it issued', async () => {
    mockDb();
    const res = await post(BODY);
    expect(res.status).toBe(201);
    const [sql, params] = sqlOf(/FROM invoices i WHERE/)[0];
    expect(sql).toMatch(/i\.organization_id <=> \? AND i\.client_id = \? AND i\.deleted_at IS NULL/);
    expect(params).toEqual([20, 42, 5]);
    expect(applied()[0][0]).toEqual({
      orgId: 42, clientId: 5, invoiceId: 20, adjustmentType: 'discount', amountDelta: 50, reason: 'Goodwill', userId: 1,
    });
    expect(res.body.data).toMatchObject({ id: 9, credit_note: { credit_note_number: 'NC-000031' }, cfdi: { state: 'stamped' } });
  });

  test.each(['payment', 'credit_note'])('refuses an adjustment about a %s', async (entityType) => {
    mockDb();
    const res = await post({ ...BODY, entity_type: entityType });
    expect(res.status).toBe(422);
    expect(applied()).toHaveLength(0);
  });

  test('refuses a record that is not this client\'s', async () => {
    mockDb({ record: false });
    const res = await post(BODY);
    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toMatch(/does not belong to this client/);
    expect(applied()).toHaveLength(0);
  });

  test('refuses a client outside the organization', async () => {
    mockDb({ client: false });
    const res = await post(BODY);
    expect(res.status).toBe(422);
    expect(applied()).toHaveLength(0);
  });

  test('an adjustment on the account needs no record', async () => {
    mockDb();
    const res = await post({ client_id: 5, entity_type: 'balance', adjustment_type: 'correction', amount_delta: -10, reason: 'Fix' });
    expect(res.status).toBe(201);
    expect(sqlOf(/FROM invoices i WHERE/)).toHaveLength(0);
    expect(applied()[0][0]).toMatchObject({ invoiceId: null, amountDelta: -10 });
  });

  test('an adjustment about an invoice needs the invoice', async () => {
    mockDb();
    const res = await post({ ...BODY, entity_id: undefined });
    expect(res.status).toBe(422);
    expect(applied()).toHaveLength(0);
  });
});

describe('POST /billing-adjustments — the document\'s own permission', () => {
  const STAFF = jwt.sign({ sub: 2, email: 'staff@example.com', role: 'staff', orgId: 42 }, config.jwt.secret, { expiresIn: '1h' });
  const staffDb = (permissions) => {
    jest.spyOn(User, 'getPermissions').mockResolvedValue(permissions);
    db.query.mockImplementation((sql) => {
      if (/FROM clients c WHERE c\.id = \?/.test(sql)) return Promise.resolve([[{ id: 5 }]]);
      if (/FROM invoices i WHERE i\.id = \?/.test(sql)) return Promise.resolve([[{ id: 20 }]]);
      return Promise.resolve([[{ id: 2, email: 'staff@example.com', role: 'staff', status: 'active', organization_id: 42 }]]);
    });
  };
  afterEach(() => { jest.restoreAllMocks(); });
  const staffPost = (body) => request(app).post('/api/v1/billing-adjustments').set('Authorization', `Bearer ${STAFF}`).send(body);

  test('a credit goes through with both permissions', async () => {
    staffDb(['billing_adjustments.create', 'credit_notes.create']);
    const res = await staffPost(BODY);
    expect(res.status).toBe(201);
  });

  test('a credit is refused without credit_notes.create', async () => {
    staffDb(['billing_adjustments.create', 'invoices.create']);
    const res = await staffPost(BODY);
    expect(res.status).toBe(403);
    expect(applied()).toHaveLength(0);
  });

  test('a charge is refused without invoices.create', async () => {
    staffDb(['billing_adjustments.create', 'credit_notes.create']);
    const res = await staffPost({ ...BODY, amount_delta: -50, adjustment_type: 'correction' });
    expect(res.status).toBe(403);
    expect(applied()).toHaveLength(0);
  });
});

describe('GET /billing-adjustments/preview', () => {
  test('returns the preview for the organization\'s client', async () => {
    mockDb();
    billingAdjustmentService.preview.mockResolvedValue({ balance: 580, currency: 'MXN' });
    const res = await request(app).get('/api/v1/billing-adjustments/preview?client_id=5&invoice_id=20').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(billingAdjustmentService.preview).toHaveBeenCalledWith({ orgId: 42, clientId: 5, invoiceId: 20 });
    expect(res.body.data.balance).toBe(580);
  });

  test('refuses a client outside the organization', async () => {
    mockDb({ client: false });
    const res = await request(app).get('/api/v1/billing-adjustments/preview?client_id=5').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(422);
    expect(billingAdjustmentService.preview).not.toHaveBeenCalled();
  });
});

describe('GET /billing-adjustments', () => {
  test('names the client, the record and the approver', async () => {
    db.query.mockImplementation((sql) => {
      if (/COUNT\(\*\)/.test(sql)) return Promise.resolve([[{ total: 2 }]]);
      if (/FROM `?billing_adjustments/.test(sql)) {
        return Promise.resolve([[
          { id: 1, client_id: 5, entity_type: 'invoice', entity_id: 20, approved_by: 1, credit_note_id: 31, invoice_id: null },
          { id: 2, client_id: 5, entity_type: 'balance', entity_id: 5, approved_by: null, credit_note_id: null, invoice_id: 77 },
        ]]);
      }
      if (/c\.name AS label FROM clients c/.test(sql)) return Promise.resolve([[{ id: 5, label: 'Ana Ruiz' }]]);
      if (/FROM credit_notes cn WHERE cn\.organization_id <=> \? AND cn\.id IN/.test(sql)) {
        return Promise.resolve([[{ id: 31, credit_note_number: 'NC-000031', status: 'applied', deleted_at: null, cfdi_status: null, invoice_stamped: 1 }]]);
      }
      if (/i\.invoice_number AS label/.test(sql)) return Promise.resolve([[{ id: 20, label: 'INV-0020' }, { id: 77, label: 'INV-0077' }]]);
      if (/AS label FROM users u/.test(sql)) return Promise.resolve([[{ id: 1, label: 'Sam Admin' }]]);
      return Promise.resolve(USER_ROW);
    });
    const res = await request(app).get('/api/v1/billing-adjustments').set('Authorization', `Bearer ${TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ client_name: 'Ana Ruiz', entity_label: 'INV-0020', approved_by_name: 'Sam Admin' });
    expect(res.body.data[1]).toMatchObject({ client_name: 'Ana Ruiz', entity_label: null, approved_by_name: null });
    // The document each one issued; the first has a stamped invoice and no egreso yet.
    expect(res.body.data[0]).toMatchObject({ credit_note_number: 'NC-000031', credit_note_status: 'applied', cfdi_status: null, invoice_stamped: true });
    expect(res.body.data[1]).toMatchObject({ credit_note_number: null, invoice_number: 'INV-0077' });
    const [sql, params] = sqlOf(/i\.invoice_number AS label/)[0];
    expect(sql).toMatch(/i\.organization_id <=> \? AND i\.id IN \(\?\)/);
    expect(params).toEqual([42, 20]);
    expect(sqlOf(/FROM credit_notes cn WHERE cn\.organization_id <=> \? AND cn\.id IN/)[0][1]).toEqual([42, 31]);
    // Nothing is looked up for a kind of record no row has.
    expect(sqlOf(/FROM payments p WHERE/)).toHaveLength(0);
  });
});
