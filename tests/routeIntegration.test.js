// =============================================================================
// VigaBSS 5.0 — HTTP Endpoint Integration Tests
// =============================================================================
// Tests Express routes end-to-end with mocked database and models.
// =============================================================================

// Mock the database module before requiring anything else
// Producers queue through the outbox (ASY-33); hand each message to the mocked transports.
// The client list reads each row's labels; this suite's sequenced mocks are not about them.
jest.mock('../src/services/clientLabelService', () => ({ forClients: async () => new Map(), list: async () => [], setForClient: async () => [] }));
jest.mock('../src/services/promotionService', () => require('./helpers/noPromotions'));
jest.mock('../src/services/messageOutbox', () => require('./helpers/outboxPassThrough'));
jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  queryReplica: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

jest.mock('../src/models/User');

// register() and POST /auth/password-reset/request now send real transactional
// email (§382 Tier 2) — mock the transport so these tests never attempt a real
// SMTP connection and can assert on the send call directly.
jest.mock('../src/services/emailTransport', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true, messageId: 'test-message-id' }),
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const db = require('../src/config/database');
const User = require('../src/models/User');
const emailTransport = require('../src/services/emailTransport');
jest.mock('../src/middleware/adminIpAllowlist', () => ({
  enforceAdminIpAllowlist: (_req, _res, next) => next(),
}));

const app = require('../src/app');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const testHash = bcrypt.hashSync('password123', 10);

function makeToken(payload = {}) {
  return jwt.sign(
    {
      sub: 1,
      email: 'test@example.com',
      role: 'admin',
      orgId: 1,
      ...payload,
    },
    config.jwt.secret,
    { expiresIn: '1h' },
  );
}

const authToken = makeToken();

function mockAuthUser() {
  User.findById.mockResolvedValue({
    id: 1,
    email: 'test@example.com',
    status: 'active',
    role: 'admin',
    organization_id: 1,
  });
}

function mockConnection() {
  const conn = {
    execute: jest.fn().mockResolvedValue([{ insertId: 1, affectedRows: 1 }]),
    // nextInvoiceNumber() reads back LAST_INSERT_ID() via conn.query() (not
    // conn.execute) — default fallback of 1, overridden per-test as needed.
    query: jest.fn().mockResolvedValue([[{ id: 1 }]]),
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
  db.getConnection.mockResolvedValue(conn);
  return conn;
}

// ---------------------------------------------------------------------------
// Setup / Teardown
// ---------------------------------------------------------------------------
beforeEach(() => {
  jest.clearAllMocks();
});

// =============================================================================
// AUTH ROUTES — /api/v1/auth
// =============================================================================
describe('Auth Routes — /api/v1/auth', () => {

  // SEC-12: there is no public self-registration; staff are created via POST /users.
  describe('POST /api/v1/auth/register', () => {
    test('is not a route and creates no user', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register')
        .send({ firstName: 'Jane', lastName: 'Doe', email: 'jane@example.com', password: 'securepass1' });

      expect(res.status).toBe(404);
      expect(User.create).not.toHaveBeenCalled();
      expect(emailTransport.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/auth/login', () => {
    test('success — returns accessToken, refreshToken and user', async () => {
      User.findByEmail.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        password_hash: testHash,
        status: 'active',
        role: 'admin',
        organization_id: 1,
      });
      User.getOrganizations.mockResolvedValue([
        { id: 1, name: 'Org One', membership_role: 'admin' },
      ]);
      // update last_login + insert session
      db.query.mockResolvedValue([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'test@example.com', password: 'password123' });

      expect(res.status).toBe(200);
      expect(res.body.data.accessToken).toBeDefined();
      expect(res.body.data.refreshToken).toBeDefined();
      expect(res.body.data.expiresIn).toBe(3600); // 60-minute access token
      expect(res.body.data.user.email).toBe('test@example.com');
      expect(res.body.data.organizations).toHaveLength(1);
    });
  });

  describe('POST /api/v1/auth/logout', () => {
    test('success — logs out with valid token', async () => {
      mockAuthUser();
      db.query.mockResolvedValue([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/auth/logout')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Logged out');
    });
  });

  describe('GET /api/v1/auth/me', () => {
    test('success — returns current user + organizations', async () => {
      mockAuthUser();
      User.findById.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        first_name: 'Test',
        last_name: 'User',
        status: 'active',
        role: 'admin',
        organization_id: 1,
        password_hash: 'hashed',
        email_verified_at: '2026-01-01T00:00:00.000Z',
      });
      User.getOrganizations.mockResolvedValue([
        { id: 1, name: 'Org One', membership_role: 'admin' },
      ]);

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.email).toBe('test@example.com');
      expect(res.body.data.organizations).toHaveLength(1);
      // password_hash must be stripped
      expect(res.body.data.password_hash).toBeUndefined();
      // email_verified_at is NOT sensitive — the frontend's EmailVerificationBanner
      // depends on it passing through unfiltered. Guards against a future
      // accidental addition to userSanitize.js's SENSITIVE_USER_FIELDS.
      expect(res.body.data.email_verified_at).toBe('2026-01-01T00:00:00.000Z');
    });

    test('unverified user — email_verified_at is null, not stripped or omitted', async () => {
      mockAuthUser();
      User.findById.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        first_name: 'Test',
        last_name: 'User',
        status: 'active',
        role: 'admin',
        organization_id: 1,
        password_hash: 'hashed',
        email_verified_at: null,
      });
      User.getOrganizations.mockResolvedValue([
        { id: 1, name: 'Org One', membership_role: 'admin' },
      ]);

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveProperty('email_verified_at', null);
    });
  });

  describe('POST /api/v1/auth/password-reset/request', () => {
    test('success — returns message and emails the reset link', async () => {
      User.findByEmail.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        first_name: 'Test',
        last_name: 'User',
      });
      db.query.mockResolvedValue([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/auth/password-reset/request')
        .send({ email: 'test@example.com' });

      expect(res.status).toBe(200);
      expect(res.body.message).toBeDefined();
      expect(emailTransport.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'test@example.com', subject: 'Password Reset Request' }),
      );
    });

    test('unknown email — returns the same generic message and sends NO email (anti-enumeration)', async () => {
      User.findByEmail.mockResolvedValue(null);

      const res = await request(app)
        .post('/api/v1/auth/password-reset/request')
        .send({ email: 'nobody@example.com' });

      expect(res.status).toBe(200);
      expect(res.body.message).toContain('If that email exists');
      expect(emailTransport.sendEmail).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/v1/auth/verify-email/resend', () => {
    test('no-op fast path when already verified — does not send an email', async () => {
      mockAuthUser();
      User.findById.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        status: 'active',
        role: 'admin',
        organization_id: 1,
        email_verified_at: '2026-01-01 00:00:00',
      });

      const res = await request(app)
        .post('/api/v1/auth/verify-email/resend')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.alreadyVerified).toBe(true);
      expect(emailTransport.sendEmail).not.toHaveBeenCalled();
    });

    test('sends a fresh verification email when not yet verified', async () => {
      mockAuthUser();
      User.findById.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        first_name: 'Test',
        last_name: 'User',
        status: 'active',
        role: 'admin',
        organization_id: 1,
        email_verified_at: null,
      });
      db.query.mockResolvedValue([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/auth/verify-email/resend')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(emailTransport.sendEmail).toHaveBeenCalledWith(
        expect.objectContaining({ to: 'test@example.com', subject: 'Verify Your Email Address' }),
      );
    });
  });

  describe('POST /api/v1/auth/change-password', () => {
    test('success — changes password for authenticated user', async () => {
      mockAuthUser();
      // Second call inside authService.changePassword
      User.findById.mockResolvedValue({
        id: 1,
        email: 'test@example.com',
        status: 'active',
        role: 'admin',
        organization_id: 1,
        password_hash: testHash,
      });
      db.query.mockResolvedValue([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/auth/change-password')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ currentPassword: 'password123', newPassword: 'newSecure99' });

      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/changed/i);
    });
  });
});

// =============================================================================
// CLIENT ROUTES — /api/v1/clients
// =============================================================================
describe('Client Routes — /api/v1/clients', () => {

  describe('GET /api/v1/clients', () => {
    test('authenticated list returns data + meta', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, name: 'Client A' }]])          // findAll
        .mockResolvedValueOnce([[{ total: 1 }]]);                         // count

      const res = await request(app)
        .get('/api/v1/clients')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toBeDefined();
      expect(res.body.meta).toBeDefined();
    });
  });

  describe('POST /api/v1/clients', () => {
    test('create with valid body returns 201', async () => {
      mockAuthUser();
      // Model.create: first query = INSERT, second = findById
      db.query
        // quotaCheck: SELECT * FROM organization_quotas → no row → unlimited
        .mockResolvedValueOnce([[]])
        // the organization's locale, the default for the client's
        .mockResolvedValueOnce([[{ locale: 'global' }]])
        .mockResolvedValueOnce([{ insertId: 5, affectedRows: 1 }])
        .mockResolvedValueOnce([[{ id: 5, name: 'New Client', organization_id: 1, status: 'active' }]])
        // auditLog.log
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/clients')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'New Client' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(5);
    });

    test.each([
      ['MX', {}, 'MX'],
      ['global', {}, 'global'],
      ['MX', { locale: 'global' }, 'global'],
    ])('an org with locale %s and body %o creates a %s client', async (orgLocale, extra, expected) => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]); // quotaCheck: no row -> unlimited
      // Only asked when the body names no locale.
      if (!('locale' in extra)) db.query.mockResolvedValueOnce([[{ locale: orgLocale }]]);
      db.query
        .mockResolvedValueOnce([{ insertId: 7, affectedRows: 1 }]) // INSERT
        .mockResolvedValueOnce([[{ id: 7, name: 'Cliente', organization_id: 1, status: 'active' }]]) // findById
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // auditLog.log

      const res = await request(app)
        .post('/api/v1/clients')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'Cliente', ...extra });

      expect(res.status).toBe(201);
      const insert = db.query.mock.calls.find(([sql]) => /INSERT INTO\s+`?clients`?/i.test(sql));
      expect(insert[1]).toContain(expected);
      const asked = db.query.mock.calls.some(([sql]) => /SELECT locale FROM organizations/.test(sql));
      expect(asked).toBe(!('locale' in extra));
    });

    // Regression: the global sanitize.js middleware used to HTML-entity-encode
    // every request-body string before it reached the model, permanently
    // storing "O&#x27;Brien" for a client named "O'Brien". Now that the
    // middleware is removed (see src/app.js), the apostrophe must round-trip
    // through create -> stored value unchanged.
    test('a client name containing an apostrophe round-trips unchanged', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]]) // quotaCheck: no row -> unlimited
        .mockResolvedValueOnce([[{ locale: 'global' }]]) // the organization's locale
        .mockResolvedValueOnce([{ insertId: 6, affectedRows: 1 }]) // INSERT
        .mockResolvedValueOnce([[{ id: 6, name: "O'Brien & Sons", organization_id: 1, status: 'active' }]]) // findById
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // auditLog.log

      const res = await request(app)
        .post('/api/v1/clients')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: "O'Brien & Sons" });

      expect(res.status).toBe(201);
      expect(res.body.data.name).toBe("O'Brien & Sons");
      // The INSERT itself must have received the raw apostrophe/ampersand,
      // not HTML-entity-encoded text.
      const insertCall = db.query.mock.calls.find(([sql]) => /INSERT INTO `clients`/.test(sql));
      expect(insertCall[1]).toContain("O'Brien & Sons");
    });
  });

  describe('GET /api/v1/clients/:id', () => {
    test('returns client by id', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ id: 3, name: 'Client C', organization_id: 1 }]]);

      const res = await request(app)
        .get('/api/v1/clients/3')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(3);
    });
  });

  describe('PUT /api/v1/clients/:id', () => {
    test('update returns updated record', async () => {
      mockAuthUser();
      db.query
        // findByIdOrFail (old)
        .mockResolvedValueOnce([[{ id: 3, name: 'Old Name', organization_id: 1 }]])
        // update query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // findById (return updated)
        .mockResolvedValueOnce([[{ id: 3, name: 'Updated', organization_id: 1 }]])
        // auditLog
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .put('/api/v1/clients/3')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'Updated' });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('Updated');
    });
  });

  describe('DELETE /api/v1/clients/:id', () => {
    test('delete returns 204', async () => {
      mockAuthUser();
      db.query
        // findByIdOrFail (old)
        .mockResolvedValueOnce([[{ id: 3, name: 'To Delete', organization_id: 1 }]])
        // archive guard (DAL-03): no open contracts, invoices or autopay
        .mockResolvedValueOnce([[{ n: 0 }]])
        .mockResolvedValueOnce([[{ n: 0 }]])
        .mockResolvedValueOnce([[{ n: 0 }]])
        // delete query
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // auditLog
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/clients/3')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });
});

// =============================================================================
// BILLING ROUTES — /api/v1/billing
// =============================================================================
describe('Billing Routes — /api/v1/billing', () => {

  describe('POST /api/v1/billing/generate-period', () => {
    test('generates a billing period', async () => {
      mockAuthUser();
      db.query
        // fetch contract
        .mockResolvedValueOnce([[{ id: 1, plan_id: 1, client_id: 1, start_date: '2025-01-01', billing_day: 1 }]])
        // check existing pending period
        .mockResolvedValueOnce([[]])
        // find last invoiced period
        .mockResolvedValueOnce([[]])
        // insert billing_period
        .mockResolvedValueOnce([{ insertId: 100 }])
        // select new billing period
        .mockResolvedValueOnce([[{ id: 100, contract_id: 1, status: 'pending' }]]);

      const res = await request(app)
        .post('/api/v1/billing/generate-period')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ contract_id: 1 });

      expect(res.status).toBe(201);
      expect(res.body.data).toBeDefined();
    });
  });

  describe('POST /api/v1/billing/generate-invoice', () => {
    test('generates invoice for a contract', async () => {
      mockAuthUser();
      const conn = mockConnection();

      db.query
        // fetch contract
        .mockResolvedValueOnce([[{ id: 1, plan_id: 2, client_id: 1, start_date: '2025-01-01', billing_day: 1 }]])
        // fetch plan
        .mockResolvedValueOnce([[{ id: 2, name: '50 Mbps', price: 499.00, currency: 'MXN' }]])
        // billingService.generateBillingPeriod: check existing pending
        .mockResolvedValueOnce([[]])
        // find last invoiced
        .mockResolvedValueOnce([[]])
        // insert billing_period
        .mockResolvedValueOnce([{ insertId: 101 }])
        // select new billing period
        .mockResolvedValueOnce([[{ id: 101, contract_id: 1, period_start: '2025-01-01', period_end: '2025-01-31', status: 'pending' }]]);

      // billingService.generateInvoice uses conn.execute many times
      conn.execute
        // FOR UPDATE lock on billing period
        .mockResolvedValueOnce([[{ id: 101, status: 'pending' }]])
        // resolveTaxContext: client exemption lookup
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])
        // tax_rates query — a 0% default rate (resolver finds it, so the
        // Organization.getLocale fallback is never reached)
        .mockResolvedValueOnce([[{ id: 1, rate: '0.0000', is_default: true }]])
        // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        // insert invoice
        .mockResolvedValueOnce([{ insertId: 200 }])
        // insert line item (plan)
        .mockResolvedValueOnce([{ insertId: 300 }])
        // contract addons
        .mockResolvedValueOnce([[]])
        // update billing period
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // insert ledger debit
        .mockResolvedValueOnce([{ affectedRows: 1 }]);
      conn.query.mockResolvedValueOnce([[{ id: 6 }]]); // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      // Invoice.findById after conn.commit (uses db.query)
      db.query.mockResolvedValueOnce([[{ id: 200, invoice_number: 'INV-000006', total: 499.00, status: 'issued' }]]);

      const res = await request(app)
        .post('/api/v1/billing/generate-invoice')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ contract_id: 1 });

      expect(res.status).toBe(201);
      expect(res.body.data).toBeDefined();
    });
  });

});

// =============================================================================
// DASHBOARD ROUTES — /api/v1/dashboard
// =============================================================================
describe('Dashboard Routes — /api/v1/dashboard', () => {

  describe('GET /api/v1/dashboard/summary', () => {
    test('returns aggregated KPIs', async () => {
      mockAuthUser();
      db.queryReplica
        .mockResolvedValueOnce([[{ total: 100, active: 80 }]])     // clients
        .mockResolvedValueOnce([[{ total: 90, active: 70, suspended: 5 }]])  // contracts
        .mockResolvedValueOnce([[{ outstanding: 5000, collected: 20000, total_invoiced: 25000 }]]) // revenue
        .mockResolvedValueOnce([[{ total: 30, open_count: 10 }]])  // tickets
        .mockResolvedValueOnce([[{ total: 50, monitored: 40 }]]);  // devices

      const res = await request(app)
        .get('/api/v1/dashboard/summary')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.clients).toBeDefined();
      expect(res.body.data.contracts).toBeDefined();
      expect(res.body.data.revenue_30d).toBeDefined();
    });
  });

  describe('GET /api/v1/dashboard/revenue', () => {
    test('returns monthly revenue', async () => {
      mockAuthUser();
      db.queryReplica.mockResolvedValueOnce([[
        { month: '2025-06', currency: 'MXN', invoiced: 50000, collected: 40000, invoice_count: 100 },
      ]]);

      const res = await request(app)
        .get('/api/v1/dashboard/revenue')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].month).toBe('2025-06');
    });
  });

  describe('GET /api/v1/dashboard/mrr', () => {
    test('returns MRR data', async () => {
      mockAuthUser();
      db.queryReplica.mockResolvedValueOnce([[
        { currency: 'MXN', active_contracts: 70, mrr: 34930, arpu: 499 },
      ]]);

      const res = await request(app)
        .get('/api/v1/dashboard/mrr')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].mrr).toBe(34930);
    });
  });
});

// =============================================================================
// EXPORT ROUTES — /api/v1/export
// =============================================================================
describe('Export Routes — /api/v1/export', () => {

  describe('GET /api/v1/export/clients', () => {
    test('returns CSV content', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ total: 1 }]])
        .mockResolvedValueOnce([{ insertId: 1 }])
        .mockResolvedValueOnce([[
        { id: 1, name: 'John Doe', email: 'john@test.com', phone: '555-1234', status: 'active', locale: 'global', country: 'US', city: 'Austin', state: 'TX', created_at: '2025-01-01' },
      ]]);

      const res = await request(app)
        .get('/api/v1/export/clients')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.text).toContain('name');
      expect(res.text).toContain('John Doe');
    });
  });

  describe('GET /api/v1/export/invoices', () => {
    test('returns CSV content', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ total: 1 }]])
        .mockResolvedValueOnce([{ insertId: 1 }])
        .mockResolvedValueOnce([[
        { id: 1, invoice_number: 'INV-000001', client_id: 1, name: 'John Doe', email: 'john@test.com', subtotal: 499, tax_amount: 79.84, total: 578.84, currency: 'MXN', status: 'issued', due_date: '2025-02-15', created_at: '2025-01-01' },
      ]]);

      const res = await request(app)
        .get('/api/v1/export/invoices')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/csv/);
      expect(res.text).toContain('invoice_number');
    });
  });
});

// =============================================================================
// IMPORT ROUTES — /api/v1/import
// =============================================================================
describe('Import Routes — /api/v1/import', () => {

  describe('POST /api/v1/import/clients', () => {
    // Imports run as background jobs (migration 522): the request queues the
    // CSV and answers 202; tests/importJobs.test.js covers the worker.
    test('queues an import of clients from a CSV string', async () => {
      mockAuthUser();
      db.query.mockImplementation(async (sql) => (/FROM import_jobs/.test(sql)
        ? [[{ id: 31, entity: 'clients', status: 'queued', row_errors: null }]]
        : [{ affectedRows: 1, insertId: 31 }]));

      const csvData = 'name,email,phone\nAlice Smith,alice@test.com,555-0001\nBob Jones,bob@test.com,555-0002';

      const res = await request(app)
        .post('/api/v1/import/clients')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ csv: csvData });

      expect(res.status).toBe(202);
      const insert = db.query.mock.calls.find(([sql]) => /INSERT INTO import_jobs/.test(sql));
      expect(insert[1].slice(1, 3)).toEqual(['clients', csvData]);
      expect(db.query.mock.calls.some(([sql]) => /INSERT INTO clients/.test(sql))).toBe(false);
    });
  });
});

// =============================================================================
// IFT STATISTICAL REPORTS — /api/v1/ift-statistical-reports
// =============================================================================
// Regression coverage for the sanitize.js removal (src/app.js). The old
// global middleware HTML-entity-encoded every request-body string —
// including JSON-stringified `subscribers_by_*`/`coverage_localities` fields
// — turning e.g. `{"100":5}` into `{&quot;100&quot;:5}`, which MySQL's JSON
// column validator then rejected with an unmapped ER_INVALID_JSON_TEXT / 500.
// This must now succeed end-to-end.
describe('IFT Statistical Reports — /api/v1/ift-statistical-reports', () => {
  describe('POST /api/v1/ift-statistical-reports', () => {
    test('a JSON-stringified subscribers_by_speed_tier field round-trips uncorrupted (no ER_INVALID_JSON_TEXT 500)', async () => {
      mockAuthUser();
      const jsonField = JSON.stringify({ '100mbps': 42, '200mbps': 17 });

      db.query
        .mockResolvedValueOnce([[{ locale: 'MX' }]]) // requireMxLocale: Organization.getLocale
        .mockResolvedValueOnce([{ insertId: 9, affectedRows: 1 }]) // INSERT
        .mockResolvedValueOnce([[{ // findByIdIncludingDeleted
          id: 9,
          organization_id: 1,
          report_period: '2026-Q1',
          period_start: '2026-01-01',
          period_end: '2026-03-31',
          subscribers_by_speed_tier: jsonField,
        }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // auditLog.log

      const res = await request(app)
        .post('/api/v1/ift-statistical-reports')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          report_period: '2026-Q1',
          period_start: '2026-01-01',
          period_end: '2026-03-31',
          subscribers_by_speed_tier: jsonField,
        });

      expect(res.status).toBe(201);
      expect(res.body.data.subscribers_by_speed_tier).toBe(jsonField);
      // The value passed to the INSERT must be valid, unencoded JSON text —
      // JSON.parse must not throw (it would if quotes had been entity-encoded).
      const insertCall = db.query.mock.calls.find(([sql]) => /INSERT INTO `ift_statistical_reports`/.test(sql));
      const insertedJsonField = insertCall[1].find((v) => typeof v === 'string' && v.includes('mbps'));
      expect(() => JSON.parse(insertedJsonField)).not.toThrow();
      expect(JSON.parse(insertedJsonField)).toEqual({ '100mbps': 42, '200mbps': 17 });
    });
  });
});

// =============================================================================
// VALIDATION TESTS
// =============================================================================
describe('Validation Tests', () => {

  test('POST /api/v1/auth/login with missing fields returns 422', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'only@email.com' });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toBeDefined();
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  test('POST /api/v1/billing/generate-period with invalid contract_id returns 422', async () => {
    mockAuthUser();

    const res = await request(app)
      .post('/api/v1/billing/generate-period')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ contract_id: 'not-a-number' });

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('POST /api/v1/import/clients without csv field returns 422', async () => {
    mockAuthUser();

    const res = await request(app)
      .post('/api/v1/import/clients')
      .set('Authorization', `Bearer ${authToken}`)
      .send({});

    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
