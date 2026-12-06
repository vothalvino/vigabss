// =============================================================================
// VigaBSS 5.0 — Core Route Integration Tests
// =============================================================================
// Comprehensive tests for 10 critical route groups:
//   Contracts, Invoices, Payments, Users, Devices,
//   Tickets, Plans, Organizations, Roles
// =============================================================================

// Mock the database module before requiring anything else
jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

jest.mock('../src/models/User');
// The reseller commission sync (phase 4) has its own suite
// (tests/resellerCommissions.test.js).
jest.mock('../src/services/resellerCommissionService', () => ({
  syncCommissionByInvoice: jest.fn().mockResolvedValue({ action: 'none' }),
  syncResellerCommission: jest.fn().mockResolvedValue({ action: 'none' }),
  syncResellerCommissionBestEffort: jest.fn().mockResolvedValue({ action: 'none' }),
  commissionThisMonth: jest.fn().mockResolvedValue(0),
  listCommissions: jest.fn().mockResolvedValue({ rows: [], total: 0, summary: { earned: 0, reversed: 0, earned_this_month: 0 } }),
  commissionResellerForClient: jest.fn().mockResolvedValue(null),
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const testWindowService = require('../src/services/testWindowService');
const { mockTxConnection } = require('./fixtures/mockTxConnection');
const User = require('../src/models/User');
jest.mock('../src/middleware/adminIpAllowlist', () => ({
  enforceAdminIpAllowlist: (_req, _res, next) => next(),
}));

const app = require('../src/app');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function makeToken(payload = {}) {
  return jwt.sign(
    { sub: 1, email: 'test@example.com', role: 'admin', orgId: 1, ...payload },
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

// Groups are install-wide, so role mutations need a global principal (TNB-38):
// a system super_admin group member.
function mockSuperAdminUser() {
  User.findById.mockResolvedValue({
    id: 1,
    email: 'test@example.com',
    status: 'active',
    role: 'admin',
    organization_id: 1,
    group_name: 'super_admin',
    group_is_system: 1,
  });
}

// ---------------------------------------------------------------------------
// Setup / Teardown
// ---------------------------------------------------------------------------
beforeEach(() => {
  jest.resetAllMocks();
  // resetAllMocks strips implementations, so this must be re-wired per test,
  // not once at module scope. Invoice PUT/PATCH runs transactionally.
  mockTxConnection(db);
});

// =============================================================================
// 1. CONTRACT ROUTES — /api/v1/contracts
// =============================================================================
describe('Contract Routes — /api/v1/contracts', () => {

  const mockContract = {
    id: 1,
    organization_id: 1,
    client_id: 10,
    plan_id: 5,
    connection_type: 'pppoe',
    start_date: '2025-01-01',
    billing_day: 1,
    price_override: null,
    ip_address: '10.0.0.1',
    status: 'active',
  };

  // --- GET / ---
  describe('GET /api/v1/contracts', () => {
    test('returns paginated list of contracts', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])   // findAll
        .mockResolvedValueOnce([[{ total: 1 }]]);  // count

      const res = await request(app)
        .get('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta).toBeDefined();
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/contracts');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/contracts/:id', () => {
    test('returns a contract by id', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[mockContract]]);

      const res = await request(app)
        .get('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.id).toBe(1);
      expect(res.body.data.client_id).toBe(10);
    });

    test('returns 404 when contract not found', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/contracts/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/contracts', () => {
    test('creates a contract and returns 201', async () => {
      mockAuthUser();
      const conn = {
        query: jest.fn(),
        beginTransaction: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue(undefined),
        rollback: jest.fn().mockResolvedValue(undefined),
        release: jest.fn(),
      };
      conn.query
        .mockResolvedValueOnce([[{ locale: 'global', contract_environment: 'sandbox' }]]) // organization lock
        .mockResolvedValueOnce([[{ id: 5 }]])                       // assertPlanSelectable — plan 5 is live
        .mockResolvedValueOnce([[{ locale: 'global', contract_environment: 'sandbox' }]]) // source resolution
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])  // INSERT contracts
        .mockResolvedValueOnce([[{ name: 'Acme' }]])                // SELECT client name (seed)
        .mockResolvedValueOnce([[{ client_type: 'residential', service_class: 'shared' }]]); // client type and plan class
      db.getConnection.mockResolvedValue(conn);
      db.query
        .mockResolvedValueOnce([[{ id: 10 }]])                        // Client.findById — in-org
        .mockResolvedValueOnce([[{ ...mockContract, id: 2 }]])       // Contract.findById
        .mockResolvedValueOnce([{ affectedRows: 1 }]);               // auditLog

      const res = await request(app)
        .post('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, plan_id: 5, start_date: '2025-01-01' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
      const insert = conn.query.mock.calls.find(([sql]) => /INSERT INTO contracts/.test(sql));
      expect(insert[0]).toMatch(/`status`/);
      expect(insert[1]).toContain('pending');
    });

    test('rejects creating an already-active contract — every new line starts pending/offline', async () => {
      mockAuthUser();
      const res = await request(app)
        .post('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, plan_id: 5, start_date: '2025-01-01', status: 'active' });

      expect(res.status).toBe(422);
      expect(res.body.error.details).toEqual(expect.arrayContaining([
        expect.objectContaining({ field: 'status' }),
      ]));
      expect(db.getConnection).not.toHaveBeenCalled();
    });

    test('global organizations cannot enable the MX-only facturar flag on create', async () => {
      mockAuthUser();
      const conn = {
        query: jest.fn().mockResolvedValueOnce([[
          { locale: 'global', contract_environment: 'sandbox' },
        ]]),
        beginTransaction: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue(undefined),
        rollback: jest.fn().mockResolvedValue(undefined),
        release: jest.fn(),
      };
      db.getConnection.mockResolvedValue(conn);

      const res = await request(app)
        .post('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          client_id: 10, plan_id: 5, start_date: '2025-01-01', facturar: true,
        });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/Mexican organizations/i);
      expect(conn.query.mock.calls.some(([sql]) => /INSERT INTO contracts/.test(sql))).toBe(false);
      expect(conn.rollback).toHaveBeenCalled();
    });

    test('rejects creating a contract on an archived plan with 422 PLAN_ARCHIVED', async () => {
      mockAuthUser();
      const conn = {
        query: jest.fn()
          .mockResolvedValueOnce([[{ locale: 'global', contract_environment: 'sandbox' }]]) // organization lock
          .mockResolvedValueOnce([[]]), // assertPlanSelectable — plan archived/missing
        beginTransaction: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue(undefined),
        rollback: jest.fn().mockResolvedValue(undefined),
        release: jest.fn(),
      };
      db.getConnection.mockResolvedValue(conn);

      const res = await request(app)
        .post('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, plan_id: 5, start_date: '2025-01-01' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('PLAN_ARCHIVED');
      expect(conn.rollback).toHaveBeenCalled();
    });

    // Bug 1 (security hardening): assertPlanSelectable must scope the plan
    // lookup to this org (or a global plan) — previously it only checked
    // id + deleted_at IS NULL, so an org-A admin could create a contract on
    // org B's plan.
    test('scopes the plan lookup to this organization (or a global plan)', async () => {
      mockAuthUser();
      const conn = {
        query: jest.fn(),
        beginTransaction: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue(undefined),
        rollback: jest.fn().mockResolvedValue(undefined),
        release: jest.fn(),
      };
      conn.query
        .mockResolvedValueOnce([[{ locale: 'global', contract_environment: 'sandbox' }]]) // organization lock
        .mockResolvedValueOnce([[{ id: 5 }]])                       // assertPlanSelectable — plan 5 is live and in-org/global
        .mockResolvedValueOnce([[{ locale: 'global', contract_environment: 'sandbox' }]]) // source resolution
        .mockResolvedValueOnce([{ insertId: 3, affectedRows: 1 }])  // INSERT contracts
        .mockResolvedValueOnce([[{ name: 'Acme' }]])                // SELECT client name (seed)
        .mockResolvedValueOnce([[{ client_type: 'residential', service_class: 'shared' }]]); // client type and plan class
      db.getConnection.mockResolvedValue(conn);
      db.query
        .mockResolvedValueOnce([[{ id: 10 }]])                        // Client.findById — in-org
        .mockResolvedValueOnce([[{ ...mockContract, id: 3 }]])       // Contract.findById
        .mockResolvedValueOnce([{ affectedRows: 1 }]);               // auditLog

      const res = await request(app)
        .post('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, plan_id: 5, start_date: '2025-01-01' });

      expect(res.status).toBe(201);
      const planQuery = conn.query.mock.calls.find(([sql]) => /FROM plans/.test(sql));
      expect(planQuery[0]).toContain('organization_id = ?');
      expect(planQuery[0]).toContain('organization_id IS NULL');
      expect(planQuery[1]).toEqual([5, 1]); // [planId, orgId] — authToken's orgId is 1
    });

    test('rejects a plan that belongs to a different organization with 422 PLAN_ARCHIVED', async () => {
      mockAuthUser();
      const conn = {
        // The org-scoped query returns no rows — the plan exists but is owned
        // by a DIFFERENT organization (not archived); assertPlanSelectable
        // can't (and needn't) distinguish the two cases, both correctly
        // reject the create the same way.
        query: jest.fn()
          .mockResolvedValueOnce([[{ locale: 'global', contract_environment: 'sandbox' }]]) // organization lock
          .mockResolvedValueOnce([[]]),
        beginTransaction: jest.fn().mockResolvedValue(undefined),
        commit: jest.fn().mockResolvedValue(undefined),
        rollback: jest.fn().mockResolvedValue(undefined),
        release: jest.fn(),
      };
      db.getConnection.mockResolvedValue(conn);

      const res = await request(app)
        .post('/api/v1/contracts')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, plan_id: 999, start_date: '2025-01-01' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('PLAN_ARCHIVED');
      const planQuery = conn.query.mock.calls.find(([sql]) => /FROM plans/.test(sql));
      expect(planQuery[1]).toEqual([999, 1]);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/contracts/:id', () => {
    test('updates a contract', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])                                    // findByIdOrFail
        .mockResolvedValueOnce([{ affectedRows: 1 }])                              // UPDATE
        .mockResolvedValueOnce([[{ ...mockContract, status: 'suspended' }]]);      // findById (inside Contract.update)

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'suspended' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('suspended');
    });

    test('a pristine pending PPPoE browser status edit does not invent a cleanup marker', async () => {
      mockAuthUser();
      const old = {
        ...mockContract,
        status: 'pending',
        connection_type: 'pppoe',
        first_activated_at: null,
        test_window_expires_at: null,
        test_window_cleanup_pending: 0,
      };
      const conn = {
        query: jest.fn(), beginTransaction: jest.fn(), commit: jest.fn(),
        rollback: jest.fn(), release: jest.fn(),
      };
      db.getConnection.mockResolvedValueOnce(conn);
      db.query.mockResolvedValueOnce([[old]]);
      conn.query.mockImplementation(async (rawSql) => {
        const sql = String(rawSql).replace(/\s+/g, ' ');
        if (/SELECT \* FROM contracts/.test(sql) && /FOR UPDATE/.test(sql)) return [[old]];
        if (/SELECT \* FROM radius/.test(sql) && /FOR UPDATE/.test(sql)) {
          return [[{
            id: 9, contract_id: 1, username: 'fresh_1', status: 'inactive',
            nas_id: null, deleted_at: null,
          }]];
        }
        if (/AS external_cleanup_required/.test(sql)) {
          return [[{ external_cleanup_required: 0 }]];
        }
        if (/^UPDATE `contracts`/.test(sql)) return [{ affectedRows: 1 }];
        if (/FROM `contracts`/.test(sql)) {
          return [[{ ...old, status: 'cancelled' }]];
        }
        return [{ affectedRows: 0 }];
      });
      const finalize = jest.spyOn(testWindowService, 'finalizeMarkedCleanup');

      const res = await request(app)
        .patch('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ connection_type: 'pppoe', status: 'cancelled' });

      expect(res.status).toBe(200);
      expect(finalize).not.toHaveBeenCalled();
      const pristineWrite = conn.query.mock.calls.find(([sql]) =>
        /test_window_cleanup_pending = 0/.test(String(sql)));
      expect(pristineWrite).toBeDefined();
      expect(conn.commit).toHaveBeenCalledTimes(1);
    });

    test('global organizations cannot enable the MX-only facturar flag on update', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])
        .mockResolvedValueOnce([[{ locale: 'global' }]]);

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ facturar: true });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/Mexican organizations/i);
      expect(db.query.mock.calls.some(([sql]) => /^UPDATE `contracts`/.test(String(sql)))).toBe(false);
    });

    // Migration 388 — configurable diagnostic thresholds: the 3 per-contract
    // override columns must be on Contract.fillable (or BaseModel.update
    // silently drops them) and the validation schema (or validate() 422s).
    test('PUT persists the 3 migration-388 threshold override fields (optical_min_dbm, wireless_signal_min_dbm, wireless_link_capacity_min_mbps)', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])                              // findByIdOrFail
        .mockResolvedValueOnce([{ affectedRows: 1 }])                        // UPDATE contracts
        .mockResolvedValueOnce([[{                                            // findById (inside Contract.update)
          ...mockContract,
          optical_min_dbm: -30, wireless_signal_min_dbm: -68, wireless_link_capacity_min_mbps: '15.00',
        }]]);

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ optical_min_dbm: -30, wireless_signal_min_dbm: -68, wireless_link_capacity_min_mbps: 15 });

      expect(res.status).toBe(200);
      const updateCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].startsWith('UPDATE `contracts`'),
      );
      expect(updateCall).toBeTruthy();
      expect(updateCall[0]).toContain('`optical_min_dbm` = ?');
      expect(updateCall[0]).toContain('`wireless_signal_min_dbm` = ?');
      expect(updateCall[0]).toContain('`wireless_link_capacity_min_mbps` = ?');
      expect(updateCall[1]).toEqual(expect.arrayContaining([-30, -68, 15]));
      expect(res.body.data.optical_min_dbm).toBe(-30);
      expect(res.body.data.wireless_signal_min_dbm).toBe(-68);
    });

    // Out-of-bounds values must 422 via validate(), never silently clamp or
    // reach the model layer.
    test('PUT rejects an out-of-range wireless_link_capacity_min_mbps (> 10000) with 422, no UPDATE issued', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[mockContract]]); // findByIdOrFail

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ wireless_link_capacity_min_mbps: 20000 });

      expect(res.status).toBe(422);
      const updateCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].startsWith('UPDATE `contracts`'),
      );
      expect(updateCall).toBeUndefined();
    });

    // Adversarial-review finding (HIGH, confirmed 2/2): the Edit Contract
    // modal (ContractList.tsx EDIT_STATUSES) always PUTs a `status` field and
    // legally drives active<->suspended — the FSM trigger permits both, and
    // this route's own schema enum allows them. updateContractHandler's
    // radius sync originally only covered terminated/cancelled/expired, so
    // an Edit-modal suspend left radius 'active' (cosmetic suspend — the
    // subscriber just re-dials) and an Edit-modal reactivation left radius
    // 'suspended' (service dead despite contracts.status='active').
    test('Edit-modal suspend (active -> suspended via PUT) deactivates the RADIUS account (Case A)', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])                              // findByIdOrFail (status: active)
        .mockResolvedValueOnce([{ affectedRows: 1 }])                        // UPDATE contracts
        .mockResolvedValueOnce([[{ ...mockContract, status: 'suspended' }]])  // findById (inside Contract.update)
        .mockResolvedValueOnce([{ affectedRows: 1 }]);                       // UPDATE radius -> suspended

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'suspended' });

      expect(res.status).toBe(200);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeTruthy();
      expect(radiusCall[0]).toContain("'suspended'");
      expect(radiusCall[0]).toContain("status = 'active'");
      expect(radiusCall[1]).toEqual([1]);
    });

    test('generic suspended -> active is rejected in favor of the unsuspend action', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ ...mockContract, status: 'suspended' }]]);

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'active' });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/unsuspend action/i);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeUndefined();
    });

    test('generic terminal -> active is rejected in favor of renewal', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ ...mockContract, status: 'terminated' }]]);

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'active' });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/renew action/i);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeUndefined();

      // Adversarial-review finding (medium, confirmed): a terminated contract
      // reactivated via the Edit modal was never actually "suspended", so it
      // must not get a phantom 'unsuspended' suspension_logs row either.
      const logCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('INSERT INTO suspension_logs'),
      );
      expect(logCall).toBeUndefined();
    });

    test('pending -> active via PUT is rejected in favor of the evidence-gated activation flow', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ ...mockContract, status: 'pending' }]]);

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'active' });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/technician test and client signature/i);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeUndefined();

      const logCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('INSERT INTO suspension_logs'),
      );
      expect(logCall).toBeUndefined();
      const closeCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('UPDATE suspension_logs SET restored_at'),
      );
      expect(closeCall).toBeUndefined();
    });

    test.each(['suspended', 'cancelled'])(
      'generic %s -> pending is rejected; only lifecycle reset routes may use that FSM edge',
      async (status) => {
        mockAuthUser();
        db.query.mockResolvedValueOnce([[{ ...mockContract, status }]]);

        const res = await request(app)
          .patch('/api/v1/contracts/1')
          .set('Authorization', `Bearer ${authToken}`)
          .send({ status: 'pending' });

        expect(res.status).toBe(422);
        expect(res.body.error.message).toMatch(/renew or reconnect workflow/i);
        expect(db.query.mock.calls.some(([sql]) => /^UPDATE `contracts`/.test(String(sql)))).toBe(false);
      },
    );

    test.each([
      ['pppoe', 'static'],
      ['static', 'pppoe'],
    ])('rejects cross-family connection change %s -> %s without a reprovisioning workflow', async (before, after) => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[
        { ...mockContract, status: 'pending', connection_type: before },
      ]]);

      const res = await request(app)
        .patch('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ connection_type: after });

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/dedicated reprovisioning workflow/i);
      expect(db.query.mock.calls.some(([sql]) => /^UPDATE `contracts`/.test(String(sql)))).toBe(false);
      expect(db.query.mock.calls.some(([sql]) => /UPDATE radius/.test(String(sql)))).toBe(false);
    });

    // Migration-384-era hardening: the generic PUT/PATCH status toggle now
    // writes the same suspension_logs audit row the dedicated /suspend and
    // /unsuspend routes write (suspensionService.suspendContract/
    // reconnectContract), closing the audit-trail hole the Edit-modal path
    // used to leave.
    test('Edit-modal suspend (active -> suspended via PUT) also writes a suspension_logs row', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])                              // findByIdOrFail (status: active)
        .mockResolvedValueOnce([{ affectedRows: 1 }])                        // UPDATE contracts
        .mockResolvedValueOnce([[{ ...mockContract, status: 'suspended' }]])  // findById (inside Contract.update)
        .mockResolvedValueOnce([{ affectedRows: 1 }])                        // UPDATE radius -> suspended
        .mockResolvedValueOnce([[]])                                          // sendRadiusDisconnect: no RADIUS account (awaited)
        .mockResolvedValueOnce([{ affectedRows: 1 }]);                       // INSERT suspension_logs

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'suspended' });

      expect(res.status).toBe(200);
      const logCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('INSERT INTO suspension_logs'),
      );
      expect(logCall).toBeTruthy();
      expect(logCall[0]).toContain("'suspended'");
    });

    test('rejected generic reactivation does not mutate the suspension audit trail', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ ...mockContract, status: 'suspended' }]]);

      const res = await request(app)
        .put('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'active' });

      expect(res.status).toBe(422);
      const closeCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('UPDATE suspension_logs SET restored_at'),
      );
      expect(closeCall).toBeUndefined();
      const logCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('INSERT INTO suspension_logs'),
      );
      expect(logCall).toBeUndefined();
    });
  });

  // Bug 2 (security hardening): a direct PATCH {status:'cancelled'} — the
  // frontend's own Cancel action (ContractList.tsx patchContractStatus) —
  // bypasses the dedicated /terminate route entirely, so updateContractHandler
  // must deactivate any RADIUS account itself or the cancelled subscriber's
  // PPPoE credentials would keep authenticating.
  describe('PATCH /api/v1/contracts/:id — RADIUS sync on a direct status change', () => {
    test('deactivates the RADIUS account when the status changes to cancelled', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])                              // findByIdOrFail (status: active)
        .mockResolvedValueOnce([{ affectedRows: 1 }])                        // UPDATE contracts
        .mockResolvedValueOnce([[{ ...mockContract, status: 'cancelled' }]])  // findById (inside Contract.update)
        .mockResolvedValueOnce([{ affectedRows: 1 }]);                       // UPDATE radius -> inactive

      const res = await request(app)
        .patch('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'cancelled' });

      expect(res.status).toBe(200);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeTruthy();
      expect(radiusCall[0]).toContain("'inactive'");
      expect(radiusCall[1]).toEqual([1]);

      // Terminal transitions stay log-free — no 'terminated'/'cancelled'
      // value exists in suspension_logs.action, matching the deliberate
      // decision already made for POST /:id/terminate.
      const logCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && c[0].includes('INSERT INTO suspension_logs'),
      );
      expect(logCall).toBeUndefined();
    });

    test('does not touch RADIUS when the status is not actually changing', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ ...mockContract, status: 'cancelled' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockContract, status: 'cancelled' }]]);

      const res = await request(app)
        .patch('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'cancelled', price_override: 199.99 });

      expect(res.status).toBe(200);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeUndefined();
    });

    test('does not touch RADIUS on an unrelated field update', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockContract, billing_day: 15 }]]);

      const res = await request(app)
        .patch('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ billing_day: 15 });

      expect(res.status).toBe(200);
      const radiusCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /UPDATE radius SET status/.test(c[0]),
      );
      expect(radiusCall).toBeUndefined();
    });

    // Migration 387: the two per-contract AI-diagnostic escalation toggles
    // (see diagnosticEngineService.js's ESCALATE_WHEN-equivalent contract-
    // aware logic) must actually persist through the generic PATCH handler —
    // both are on Contract.fillable and the patchContract validation schema.
    test('persists escalation_enabled and escalate_on_disconnect', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockContract]])                                  // findByIdOrFail
        .mockResolvedValueOnce([{ affectedRows: 1 }])                            // UPDATE contracts
        .mockResolvedValueOnce([[{                                                // findById (inside Contract.update)
          ...mockContract, escalation_enabled: 0, escalate_on_disconnect: 1,
        }]]);

      const res = await request(app)
        .patch('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ escalation_enabled: false, escalate_on_disconnect: true });

      expect(res.status).toBe(200);
      expect(res.body.data.escalation_enabled).toBe(0);
      expect(res.body.data.escalate_on_disconnect).toBe(1);

      const updateCall = db.query.mock.calls.find(
        c => typeof c[0] === 'string' && /^UPDATE `?contracts`?\b/.test(c[0]),
      );
      expect(updateCall).toBeTruthy();
      expect(updateCall[0]).toContain('escalation_enabled');
      expect(updateCall[0]).toContain('escalate_on_disconnect');
      // validate() coerces JSON booleans through as booleans; MySQL itself
      // round-trips them as 0/1 (see CLAUDE.md — not something to "fix").
      expect(updateCall[1]).toEqual(expect.arrayContaining([false, true]));
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/contracts/:id', () => {
    test('deletes a contract and returns 204', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ // terminal, non-RADIUS contract needs no external cleanup
          ...mockContract,
          status: 'cancelled',
          connection_type: 'static',
          test_window_expires_at: null,
          test_window_cleanup_pending: 0,
        }]]) // findByIdOrFail
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // soft-DELETE (UPDATE deleted_at)

      const res = await request(app)
        .delete('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });

    test('deletes a pristine cancelled PPPoE contract without leaving a soft-deleted sweep marker', async () => {
      mockAuthUser();
      const old = {
        ...mockContract,
        status: 'cancelled',
        first_activated_at: null,
        test_window_expires_at: null,
        test_window_cleanup_pending: 0,
      };
      const conn = {
        query: jest.fn(), beginTransaction: jest.fn(), commit: jest.fn(),
        rollback: jest.fn(), release: jest.fn(),
      };
      db.getConnection.mockResolvedValueOnce(conn);
      db.query.mockResolvedValueOnce([[old]]);
      conn.query.mockImplementation(async (rawSql) => {
        const sql = String(rawSql).replace(/\s+/g, ' ');
        if (/SELECT \* FROM contracts/.test(sql) && /FOR UPDATE/.test(sql)) return [[old]];
        if (/SELECT \* FROM radius/.test(sql) && /FOR UPDATE/.test(sql)) {
          return [[{
            id: 9, contract_id: 1, username: 'fresh_1', status: 'inactive',
            nas_id: null, deleted_at: null,
          }]];
        }
        if (/AS external_cleanup_required/.test(sql)) {
          return [[{ external_cleanup_required: 0 }]];
        }
        if (/deleted_at = NOW\(\)/.test(sql)) return [{ affectedRows: 1 }];
        return [{ affectedRows: 0 }];
      });
      const finalize = jest.spyOn(testWindowService, 'finalizeMarkedCleanup');

      const res = await request(app)
        .delete('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
      expect(finalize).not.toHaveBeenCalled();
      const pristineWrite = conn.query.mock.calls.find(([sql]) =>
        /test_window_cleanup_pending = 0/.test(String(sql)));
      expect(String(pristineWrite[0])).toMatch(/test_window_expires_at = NULL/);
      expect(conn.commit).toHaveBeenCalledTimes(1);
    });

    test.each([
      ['pending', /cancel.*activation/i],
      ['active', /terminate.*before deleting/i],
      ['suspended', /terminate.*before deleting/i],
    ])('rejects deleting %s service until its lifecycle shutdown action runs', async (status, message) => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ ...mockContract, status }]]);

      const res = await request(app)
        .delete('/api/v1/contracts/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(message);
      expect(db.query.mock.calls.some(([sql]) => /deleted_at = NOW\(\)/.test(String(sql))))
        .toBe(false);
    });
  });

  // --- GET /:id/addons ---
  describe('GET /api/v1/contracts/:id/addons', () => {
    test('returns add-ons for a contract', async () => {
      mockAuthUser();
      const addon = { id: 1, contract_id: 1, plan_addon_id: 3, addon_name: 'Static IP', addon_type: 'static_ip', quantity: 1 };
      db.query
        .mockResolvedValueOnce([[{ id: 1, organization_id: 1 }]])  // org-scoped contract lookup (TNA-05)
        .mockResolvedValueOnce([[addon]]);

      const res = await request(app)
        .get('/api/v1/contracts/1/addons')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].addon_name).toBe('Static IP');
    });
  });

  // --- POST /:id/addons ---
  describe('POST /api/v1/contracts/:id/addons', () => {
    test('creates a contract add-on and returns 201', async () => {
      mockAuthUser();
      const addonRow = { id: 10, contract_id: 1, plan_addon_id: 3, quantity: 1, unit_price: 50, status: 'active' };
      db.query
        .mockResolvedValueOnce([[{ id: 1, organization_id: 1 }]])     // org-scoped contract lookup (TNA-05)
        .mockResolvedValueOnce([[{ id: 3 }]])                         // plan_addon belongs to org (TNA-05)
        .mockResolvedValueOnce([{ insertId: 10, affectedRows: 1 }])  // INSERT
        .mockResolvedValueOnce([[addonRow]]);                         // SELECT

      const res = await request(app)
        .post('/api/v1/contracts/1/addons')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ plan_addon_id: 3, quantity: 1, unit_price: 50 });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(10);
    });
  });
});

// =============================================================================
// 2. INVOICE ROUTES — /api/v1/invoices
// =============================================================================
describe('Invoice Routes — /api/v1/invoices', () => {

  const mockInvoice = {
    id: 1,
    organization_id: 1,
    client_id: 10,
    contract_id: 5,
    invoice_number: 'INV-000001',
    subtotal: 499.00,
    tax_amount: 79.84,
    total: 578.84,
    currency: 'MXN',
    tax_rate: 16,
    due_date: '2025-02-01',
    status: 'issued',
  };

  // --- GET / ---
  describe('GET /api/v1/invoices', () => {
    test('returns paginated list of invoices', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockInvoice]])
        .mockResolvedValueOnce([[{ total: 1 }]]);

      const res = await request(app)
        .get('/api/v1/invoices')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/invoices');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/invoices/:id', () => {
    test('returns an invoice by id', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockInvoice]])
        .mockResolvedValueOnce([[]]); // no billing period recorded (FE-19)

      const res = await request(app)
        .get('/api/v1/invoices/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.invoice_number).toBe('INV-000001');
    });

    test('returns 404 when invoice not found', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/invoices/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/invoices', () => {
    test('creates an invoice and returns 201 (composite-create path: transaction + auto-number)', async () => {
      mockAuthUser();
      const conn = {
        beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
        // nextInvoiceNumber runs its INSERT IGNORE / UPDATE / SELECT LAST_INSERT_ID
        // sequence on this conn, then the invoice INSERT.
        execute: jest.fn(async (sql) => {
          if (/INSERT INTO invoices/.test(sql)) return [{ insertId: 2 }];
          if (/LAST_INSERT_ID/.test(sql)) return [[{ id: 1 }]];
          return [{ affectedRows: 1 }];
        }),
        query: jest.fn(async (sql) => {
          if (/LAST_INSERT_ID/.test(sql)) return [[{ id: 1 }]];
          return [{ affectedRows: 1 }];
        }),
      };
      db.getConnection.mockResolvedValue(conn);
      db.query.mockImplementation(async (sql) => {
        if (/SELECT \* FROM invoices WHERE id/.test(sql)) return [[{ ...mockInvoice, id: 2 }]];
        if (/FROM clients/.test(sql)) return [[{ tax_exempt: 0 }]]; // client 10 belongs to the org, not exempt
        return [[]];
      });

      const res = await request(app)
        .post('/api/v1/invoices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, subtotal: 499, total: 578.84, due_date: '2025-02-01' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
      expect(conn.commit).toHaveBeenCalled();
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/invoices/:id', () => {
    test('updates an invoice', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockInvoice]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockInvoice, status: 'issued' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      // 'paid' is set only by payment allocation (BIL-27); an edit may issue.
      const res = await request(app)
        .put('/api/v1/invoices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'issued' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('issued');
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/invoices/:id', () => {
    test('deletes an invoice and returns 204', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockInvoice]])
        .mockResolvedValueOnce([[]]) // live CFDI guard
        .mockResolvedValueOnce([[]]) // live allocations guard (DAL-05)
        .mockResolvedValueOnce([[]]) // credit-note applications to release (BIL-14)
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/invoices/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- GET /:id/items ---
  describe('GET /api/v1/invoices/:id/items', () => {
    test('returns line items for an invoice', async () => {
      mockAuthUser();
      const item = { id: 1, invoice_id: 1, description: '50 Mbps Plan', quantity: 1, unit_price: 499, amount: 499 };
      // The route proves the parent invoice is in the caller's org first.
      db.query.mockResolvedValueOnce([[{ id: 1, organization_id: 1 }]]);
      db.query.mockResolvedValueOnce([[item]]);

      const res = await request(app)
        .get('/api/v1/invoices/1/items')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].description).toBe('50 Mbps Plan');
    });
  });

  // --- POST /:id/items ---
  describe('POST /api/v1/invoices/:id/items', () => {
    test('adds a line item, recomputes invoice totals, and returns 201', async () => {
      mockAuthUser();
      const newItem = { id: 5, invoice_id: 1, description: 'Static IP', quantity: 1, unit_price: 50, amount: 50 };
      // The plain path is transactional now: org-verify + void-guard (FOR
      // UPDATE), Invoice.addItem, then the totals recompute — all on the
      // transaction connection.
      const conn = {
        beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
        execute: jest.fn((sql) => {
          if (sql.includes('FROM invoices WHERE id')) {
            return Promise.resolve([[{ id: 1, client_id: 7, invoice_number: 'INV-000001', status: 'issued', tax_rate: '0.1600', total: '116.00', currency: 'MXN' }]]);
          }
          if (sql.includes('INSERT INTO invoice_items')) return Promise.resolve([{ insertId: 5 }]);
          if (sql.includes('SELECT * FROM invoice_items WHERE id')) return Promise.resolve([[newItem]]);
          return Promise.resolve([[]]);
        }),
      };
      db.getConnection.mockResolvedValue(conn);
      db.query.mockResolvedValue([[]]); // post-commit paid-status refresh

      const res = await request(app)
        .post('/api/v1/invoices/1/items')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ description: 'Static IP', quantity: 1, unit_price: 50, amount: 50 });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(5);
      expect(conn.commit).toHaveBeenCalled();
      // Totals move by the line's DELTA (never a recompute-from-lines, which
      // would collapse manually-created invoices): +50 subtotal, +8 tax
      // (16%), +58 total.
      const totalsCall = conn.execute.mock.calls.find(([sql]) => sql.includes('subtotal = subtotal +'));
      expect(totalsCall[1]).toEqual([50, 8, 58, 1]);
      // The delta is debited to the balance ledger.
      const ledgerCall = conn.execute.mock.calls.find(([sql]) => sql.includes('client_balance_ledger'));
      expect(ledgerCall[1]).toEqual([7, 1, 58, 'MXN', 1, 'Invoice INV-000001 — line item added', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
    });

    test('rejects amount that does not equal quantity × unit_price', async () => {
      mockAuthUser();
      const res = await request(app)
        .post('/api/v1/invoices/1/items')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ description: 'Sneaky', quantity: 1, unit_price: 1, amount: 999999 });

      expect(res.status).toBe(422);
      expect(db.getConnection).not.toHaveBeenCalled();
    });

    test('rejects line items on an invoice with a live (stamped) CFDI', async () => {
      mockAuthUser();
      const conn = {
        beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
        execute: jest.fn((sql) => {
          if (sql.includes('FROM invoices WHERE id')) {
            return Promise.resolve([[{ id: 1, client_id: 7, invoice_number: 'INV-000001', status: 'issued', tax_rate: '0.1600', total: '116.00', currency: 'MXN' }]]);
          }
          if (sql.includes('FROM cfdi_documents')) return Promise.resolve([[{ id: 9 }]]);
          return Promise.resolve([[]]);
        }),
      };
      db.getConnection.mockResolvedValue(conn);

      const res = await request(app)
        .post('/api/v1/invoices/1/items')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ description: 'Static IP', quantity: 1, unit_price: 50, amount: 50 });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('CFDI_STAMPED');
      expect(conn.rollback).toHaveBeenCalled();
      expect(conn.execute.mock.calls.some(([sql]) => sql.includes('INSERT INTO invoice_items'))).toBe(false);
    });

    test('a post-commit paid-status refresh failure does not fail the request', async () => {
      mockAuthUser();
      const conn = {
        beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
        execute: jest.fn((sql) => {
          if (sql.includes('FROM invoices WHERE id')) {
            return Promise.resolve([[{ id: 1, client_id: 7, invoice_number: 'INV-000001', status: 'paid', tax_rate: '0.1600', total: '116.00', currency: 'MXN' }]]);
          }
          if (sql.includes('INSERT INTO invoice_items')) return Promise.resolve([{ insertId: 5 }]);
          if (sql.includes('SELECT * FROM invoice_items WHERE id')) return Promise.resolve([[{ id: 5 }]]);
          return Promise.resolve([[]]);
        }),
      };
      db.getConnection.mockResolvedValue(conn);
      // The refresh's own pooled query blows up AFTER commit — the committed
      // add must still 201 (a 5xx here invites a double-add retry).
      db.query.mockRejectedValue(new Error('pool exhausted'));

      const res = await request(app)
        .post('/api/v1/invoices/1/items')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ description: 'Static IP', quantity: 1, unit_price: 50, amount: 50 });

      expect(res.status).toBe(201);
      expect(conn.commit).toHaveBeenCalled();
    });
  });

  // --- GET /:id/payments ---
  describe('GET /api/v1/invoices/:id/payments', () => {
    test('returns payment allocations for an invoice', async () => {
      mockAuthUser();
      const alloc = { id: 1, payment_id: 2, invoice_id: 1, amount: 578.84, payment_amount: 578.84, payment_method: 'transfer' };
      // The route proves the parent invoice is in the caller's org first.
      db.query.mockResolvedValueOnce([[{ id: 1, organization_id: 1 }]]);
      db.query.mockResolvedValueOnce([[alloc]]);

      const res = await request(app)
        .get('/api/v1/invoices/1/payments')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });
  });
});

// =============================================================================
// 3. PAYMENT ROUTES — /api/v1/payments
// =============================================================================
describe('Payment Routes — /api/v1/payments', () => {

  const mockPayment = {
    id: 1,
    organization_id: 1,
    client_id: 10,
    amount: 578.84,
    currency: 'MXN',
    payment_method: 'bank_transfer',
    reference_number: 'REF-001',
    status: 'completed',
  };

  // --- GET / ---
  describe('GET /api/v1/payments', () => {
    test('returns paginated list of payments', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockPayment]])
        .mockResolvedValueOnce([[{ total: 1 }]]);

      const res = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/payments');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/payments/:id', () => {
    test('returns a payment by id', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[mockPayment]]);

      const res = await request(app)
        .get('/api/v1/payments/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.amount).toBe(578.84);
    });

    test('returns 404 when payment not found', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/payments/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / (custom handler) ---
  describe('POST /api/v1/payments', () => {
    test('creates a payment via custom handler and returns 201', async () => {
      mockAuthUser();
      // No `currency` in the request — POST /payments now defaults it from
      // Organization.getCurrency(req.orgId) before Payment.create().
      db.query
        .mockResolvedValueOnce([[{ id: 10 }]])                             // client ownership (TNB-09)
        .mockResolvedValueOnce([[{ currency: 'MXN' }]])                    // Organization.getCurrency
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])        // INSERT
        .mockResolvedValueOnce([[{ ...mockPayment, id: 2 }]])              // findById
        // billingService.recordPaymentCredit: INSERT into ledger
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 10, amount: 578.84, payment_method: 'bank_transfer' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/payments/:id', () => {
    test('updates a payment', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockPayment]])
        .mockResolvedValueOnce([[{ allocated: '0' }]]) // live allocations (BIL-19)
        .mockResolvedValueOnce([[]]) // no REP binds the payment (CFD-06)
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // ledger credit dropped
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockPayment, status: 'refunded' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .put('/api/v1/payments/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'refunded' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('refunded');
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/payments/:id', () => {
    test('deletes a payment and returns 204', async () => {
      mockAuthUser();
      // The ledger and allocation reversal runs in the delete transaction
      // (DAL-08): REP check, ledger DELETE, live allocations (none), delete.
      db.query
        .mockResolvedValueOnce([[mockPayment]])        // locked payment
        .mockResolvedValueOnce([[]])                   // binding REP — none
        .mockResolvedValueOnce([{ affectedRows: 1 }])  // DELETE ledger credit
        .mockResolvedValueOnce([[]])                   // live allocations — none
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // soft delete

      const res = await request(app)
        .delete('/api/v1/payments/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- POST /:id/allocate ---
  describe('POST /api/v1/payments/:id/allocate', () => {
    const PAYMENT_ROW = { id: 1, client_id: 9, amount: 578.84, organization_id: 1, status: 'completed' };

    test('allocates payment to invoice and returns 201', async () => {
      mockAuthUser();
      const allocation = { id: 1, payment_id: 1, invoice_id: 5, amount: 578.84 };
      const invoice = { id: 5, client_id: 9, total: 578.84, contract_id: 3, organization_id: 1, status: 'issued' };

      // On one transaction: the payment is locked and org-verified FIRST, then
      // the invoice is locked and looked up (void guard), the remaining amounts
      // are read, then INSERT → SELECT, then SUM + status update (DAL-04).
      db.query
        .mockResolvedValueOnce([[PAYMENT_ROW]])                        // SELECT payment (org-verify)
        .mockResolvedValueOnce([[]])                                    // lock the invoice (DAL-04)
        .mockResolvedValueOnce([[invoice]])                            // SELECT invoice (void guard)
        .mockResolvedValueOnce([[{ allocated: '0' }]])                 // what the payment has used
        .mockResolvedValueOnce([[]])                                    // balance read (falls back to the total)
        .mockResolvedValueOnce([{ insertId: 1, affectedRows: 1 }])   // INSERT allocation
        .mockResolvedValueOnce([[allocation]])                         // SELECT allocation
        .mockResolvedValueOnce([[{ total_allocated: '578.84' }]])      // SUM allocations
        // update invoice status to 'paid'
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // check if contract was suspended
        .mockResolvedValueOnce([[]]);                                  // no suspended contract

      const res = await request(app)
        .post('/api/v1/payments/1/allocate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ invoice_id: 5, amount: 578.84 });

      expect(res.status).toBe(201);
      expect(res.body.data.payment_id).toBe(1);
    });

    test('allocates payment partially (invoice not fully paid)', async () => {
      mockAuthUser();
      const allocation = { id: 2, payment_id: 1, invoice_id: 5, amount: 200 };
      const invoice = { id: 5, client_id: 9, total: 578.84, contract_id: 3, organization_id: 1, status: 'issued' };

      db.query
        .mockResolvedValueOnce([[PAYMENT_ROW]])                        // SELECT payment (org-verify)
        .mockResolvedValueOnce([[]])                                    // lock the invoice (DAL-04)
        .mockResolvedValueOnce([[invoice]])                            // SELECT invoice (void guard)
        .mockResolvedValueOnce([[{ allocated: '0' }]])                 // what the payment has used
        .mockResolvedValueOnce([[]])                                    // balance read (falls back to the total)
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])
        .mockResolvedValueOnce([[allocation]])
        .mockResolvedValueOnce([[{ total_allocated: '200' }]]);  // partial — not enough

      const res = await request(app)
        .post('/api/v1/payments/1/allocate')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ invoice_id: 5, amount: 200 });

      expect(res.status).toBe(201);
      expect(res.body.data.amount).toBe(200);
    });
  });

  // --- GET /:id/allocations ---
  describe('GET /api/v1/payments/:id/allocations', () => {
    test('returns allocations for a payment', async () => {
      mockAuthUser();
      const alloc = { id: 1, payment_id: 1, invoice_id: 5, amount: 578.84 };
      // The route proves the parent payment is in the caller's org first.
      db.query.mockResolvedValueOnce([[{ id: 1, organization_id: 1 }]]);
      db.query.mockResolvedValueOnce([[alloc]]);

      const res = await request(app)
        .get('/api/v1/payments/1/allocations')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
    });
  });
});

// =============================================================================
// 4. USER ROUTES — /api/v1/users
// =============================================================================
describe('User Routes — /api/v1/users', () => {

  const mockUser = {
    id: 2,
    organization_id: 1,
    first_name: 'Jane',
    last_name: 'Doe',
    email: 'jane@example.com',
    role: 'support',
    phone: '+525551234567',
    status: 'active',
  };

  // Since User is jest.mock'd, we set static properties for crudController
  beforeEach(() => {
    User.hasOrgScope = true;
    User.tableName = 'users';
    User.fillable = [
      'organization_id', 'first_name', 'last_name', 'email',
      'password_hash', 'role', 'phone', 'status',
    ];
    User.sortable = ['id', 'created_at', 'updated_at', 'first_name', 'last_name', 'email', 'role', 'status'];
  });

  // --- GET / ---
  describe('GET /api/v1/users', () => {
    test('returns paginated list of users', async () => {
      mockAuthUser();
      User.findAll.mockResolvedValue([mockUser]);
      User.count.mockResolvedValue(1);

      const res = await request(app)
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/users');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/users/:id', () => {
    test('returns a user by id', async () => {
      mockAuthUser();
      User.findByIdOrFail.mockResolvedValue(mockUser);

      const res = await request(app)
        .get('/api/v1/users/2')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.email).toBe('jane@example.com');
    });

    test('returns 404 when user not found', async () => {
      mockAuthUser();
      const { NotFoundError } = require('../src/utils/errors');
      User.findByIdOrFail.mockRejectedValue(new NotFoundError('users'));

      const res = await request(app)
        .get('/api/v1/users/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/users', () => {
    test('creates a user and returns 201', async () => {
      mockAuthUser();
      User.create.mockResolvedValue({ ...mockUser, id: 3 });
      // auditLog.log calls db.query
      db.query.mockResolvedValue([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          first_name: 'Jane',
          last_name: 'Doe',
          email: 'jane@example.com',
          password: 'securepass1',
        });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(3);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/users/:id', () => {
    test('updates a user', async () => {
      mockAuthUser();
      User.findByIdOrFail.mockResolvedValue(mockUser);
      User.update.mockResolvedValue({ ...mockUser, first_name: 'Janet' });
      db.query.mockResolvedValue([{ affectedRows: 1 }]); // auditLog

      const res = await request(app)
        .put('/api/v1/users/2')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ first_name: 'Janet' });

      expect(res.status).toBe(200);
      expect(res.body.data.first_name).toBe('Janet');
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/users/:id', () => {
    test('deletes a user and returns 204', async () => {
      mockAuthUser();
      User.findByIdOrFail.mockResolvedValue(mockUser);
      User.delete.mockResolvedValue(true);
      db.query.mockResolvedValue([{ affectedRows: 1 }]); // auditLog

      const res = await request(app)
        .delete('/api/v1/users/2')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- GET /:id/permissions ---
  describe('GET /api/v1/users/:id/permissions', () => {
    test('returns permissions for a user', async () => {
      mockAuthUser();
      User.getPermissions.mockResolvedValue(['users.view', 'clients.view', 'invoices.view']);

      const res = await request(app)
        .get('/api/v1/users/2/permissions')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toContain('users.view');
      expect(res.body.data).toHaveLength(3);
    });
  });
});

// =============================================================================
// 5. DEVICE ROUTES — /api/v1/devices
// =============================================================================
describe('Device Routes — /api/v1/devices', () => {

  const mockDevice = {
    id: 1,
    organization_id: 1,
    site_id: 2,
    contract_id: 3,
    name: 'CPE-001',
    type: 'router',
    manufacturer: 'MikroTik',
    model: 'hAP ac2',
    serial_number: 'SN12345',
    mac_address: 'AA:BB:CC:DD:EE:FF',
    ip_address: '192.168.1.1',
    snmp_enabled: true,
    status: 'active',
  };

  // --- GET / ---
  describe('GET /api/v1/devices', () => {
    test('returns paginated list of devices', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([[{ total: 1 }]]);

      const res = await request(app)
        .get('/api/v1/devices')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/devices');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/devices/:id', () => {
    test('returns a device by id', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[mockDevice]]);

      const res = await request(app)
        .get('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('CPE-001');
    });

    test('returns 404 when device not found', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/devices/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/devices', () => {
    test('creates a device and returns 201', async () => {
      mockAuthUser();
      db.query
        // quotaCheck: SELECT * FROM organization_quotas → no row → unlimited
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockDevice, id: 2 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/devices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'CPE-001', type: 'router' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/devices/:id', () => {
    test('updates a device', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockDevice, status: 'maintenance' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .put('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'maintenance' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('maintenance');
    });
  });

  // --- POST /:id/reboot ---
  describe('POST /api/v1/devices/:id/reboot', () => {
    test('refuses honestly (422) for a device type with no supported reboot path', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]]) // Device.findByIdOrFail (type 'router')
        .mockResolvedValueOnce([[]]);          // no MikroTik driver config

      const res = await request(app)
        .post('/api/v1/devices/1/reboot')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(422);
      expect(res.body.error.message).toMatch(/not supported/i);
    });

    test('returns 404 for a device outside the caller org', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]); // findByIdOrFail → not found

      const res = await request(app)
        .post('/api/v1/devices/999/reboot')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/devices/:id', () => {
    test('deletes a device and returns 204', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- GET /:id/snmp-metrics ---
  describe('GET /api/v1/devices/:id/snmp-metrics', () => {
    test('returns SNMP metrics for a device', async () => {
      mockAuthUser();
      const metric = {
        id: 1, device_id: 1, oid: '1.3.6.1.2.1.1.1.0',
        value: 'RouterOS', polled_at: '2025-06-01T00:00:00Z',
      };
      // Ownership check (Device.findByIdOrFail) runs first, then the metrics query.
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([[metric]]);

      const res = await request(app)
        .get('/api/v1/devices/1/snmp-metrics')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].oid).toBe('1.3.6.1.2.1.1.1.0');
    });

    test('returns empty array when no metrics', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/devices/1/snmp-metrics')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
    });

    test('returns 404 when the device belongs to a different org (cross-org leak regression)', async () => {
      mockAuthUser();
      // Ownership check finds no matching row for this org — mirrors every
      // other org-scoped 404 in this suite.
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/devices/1/snmp-metrics')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });

    test('default (no ?device_level param) returns every row — device-level AND per-interface — unchanged', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([[]]);

      await request(app)
        .get('/api/v1/devices/1/snmp-metrics')
        .set('Authorization', `Bearer ${authToken}`);

      const metricsCall = db.query.mock.calls[1];
      expect(metricsCall[0]).not.toMatch(/interface_id IS NULL/);
    });

    test('?device_level=1 filters to interface_id IS NULL (device-level scalar rows only)', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/devices/1/snmp-metrics?device_level=1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      const metricsCall = db.query.mock.calls[1];
      expect(metricsCall[0]).toMatch(/device_id = \?/);
      expect(metricsCall[0]).toMatch(/interface_id IS NULL/);
    });
  });

  // --- client_id FK org-scoping (fix/diagnostic-engine-blindness-client-id) ---
  // devices.client_id was previously absent from both the validation schemas
  // and Device.fillable, so POST/PUT/PATCH silently dropped it (200 OK, field
  // unchanged) — diagnosticEngineService._resolveOnuDeviceId could therefore
  // never find a client's ONU. Now that it is settable, a cross-tenant FK
  // check (assertDeviceClientFk) is required so an org-A caller cannot link
  // a device to an org-B client id.
  describe('client_id FK org-scoping', () => {
    test('POST persists client_id when it belongs to the caller organization', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]]) // quotaCheck: no row -> unlimited
        .mockResolvedValueOnce([[{ id: 42, organization_id: 1 }]]) // Client.findById -> found in this org
        .mockResolvedValueOnce([{ insertId: 3, affectedRows: 1 }]) // INSERT devices
        .mockResolvedValueOnce([[{ ...mockDevice, id: 3, type: 'onu', client_id: 42 }]]) // findByIdIncludingDeleted
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // audit_log INSERT

      const res = await request(app)
        .post('/api/v1/devices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'ONU-100', type: 'onu', client_id: 42 });

      expect(res.status).toBe(201);
      expect(res.body.data.client_id).toBe(42);
    });

    test('POST rejects a client_id belonging to another organization with 422', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]]) // quotaCheck: no row -> unlimited
        .mockResolvedValueOnce([[]]); // Client.findById -> not found in this org

      const res = await request(app)
        .post('/api/v1/devices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'ONU-101', type: 'onu', client_id: 999 });

      expect(res.status).toBe(422);
    });

    test('PUT rejects a client_id belonging to another organization with 422', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]]) // findByIdOrFail (old)
        .mockResolvedValueOnce([[]]); // Client.findById -> not found in this org

      const res = await request(app)
        .put('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 999 });

      expect(res.status).toBe(422);
    });

    test('PATCH persists client_id when it belongs to the caller organization', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]]) // findByIdOrFail (old)
        .mockResolvedValueOnce([[{ id: 42, organization_id: 1 }]]) // Client.findById (beforeUpdate hook)
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE
        .mockResolvedValueOnce([[{ ...mockDevice, client_id: 42 }]]) // findById (updated)
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // audit_log INSERT

      const res = await request(app)
        .patch('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 42 });

      expect(res.status).toBe(200);
      expect(res.body.data.client_id).toBe(42);
    });

    test('PATCH rejects a client_id belonging to another organization with 422', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]]) // findByIdOrFail (old)
        .mockResolvedValueOnce([[]]); // Client.findById -> not found in this org

      const res = await request(app)
        .patch('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: 999 });

      expect(res.status).toBe(422);
    });

    test('PATCH with client_id: null clears the link without an org check', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ ...mockDevice, client_id: 42 }]]) // findByIdOrFail (old, had a client)
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE (no Client.findById in between)
        .mockResolvedValueOnce([[{ ...mockDevice, client_id: null }]]) // findById (updated)
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // audit_log INSERT

      const res = await request(app)
        .patch('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ client_id: null });

      expect(res.status).toBe(200);
      expect(res.body.data.client_id).toBeNull();
    });
  });

  // --- contract_id FK org-scoping (fix/contract-device-assign) ---
  // Same guard, same reason: devices.contract_id is validated+fillable, and the
  // ContractDetail Devices tab now assigns devices via PUT /devices/:id — so a
  // cross-tenant contract id must be refused, not linked.
  describe('contract_id FK org-scoping', () => {
    test('PUT persists contract_id when the contract belongs to the caller organization', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]]) // findByIdOrFail (old)
        .mockResolvedValueOnce([[{ id: 24, organization_id: 1 }]]) // Contract.findById -> found in this org
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE
        .mockResolvedValueOnce([[{ ...mockDevice, contract_id: 24 }]]) // findById (updated)
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // audit_log INSERT

      const res = await request(app)
        .put('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ contract_id: 24 });

      expect(res.status).toBe(200);
      expect(res.body.data.contract_id).toBe(24);
    });

    test('PUT rejects a contract_id belonging to another organization with 422', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockDevice]]) // findByIdOrFail (old)
        .mockResolvedValueOnce([[]]); // Contract.findById -> not found in this org

      const res = await request(app)
        .put('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ contract_id: 999 });

      expect(res.status).toBe(422);
    });

    test('PUT with contract_id: null unassigns without an org check', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ ...mockDevice, contract_id: 24 }]]) // findByIdOrFail (old, linked)
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // UPDATE (no Contract.findById in between)
        .mockResolvedValueOnce([[{ ...mockDevice, contract_id: null }]]) // findById (updated)
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // audit_log INSERT

      const res = await request(app)
        .put('/api/v1/devices/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ contract_id: null });

      expect(res.status).toBe(200);
      expect(res.body.data.contract_id).toBeNull();
    });
  });
});

// =============================================================================
// 6. TICKET ROUTES — /api/v1/tickets
// =============================================================================
describe('Ticket Routes — /api/v1/tickets', () => {

  const mockTicket = {
    id: 1,
    organization_id: 1,
    client_id: 10,
    contract_id: 5,
    assigned_to: 2,
    subject: 'Internet outage',
    description: 'Customer reports no connectivity.',
    priority: 'high',
    category: 'network',
    status: 'open',
  };

  // --- GET / ---
  describe('GET /api/v1/tickets', () => {
    test('returns paginated list of tickets', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockTicket]])
        .mockResolvedValueOnce([[{ total: 1 }]]);

      const res = await request(app)
        .get('/api/v1/tickets')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/tickets');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/tickets/:id', () => {
    test('returns a ticket by id', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([[mockTicket]]);

      const res = await request(app)
        .get('/api/v1/tickets/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.subject).toBe('Internet outage');
    });

    test('returns 404 when ticket not found', async () => {
      mockAuthUser();
      // requireOwnedTicket's org-bound lookup (TNB-06) is now the first miss.
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/tickets/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/tickets', () => {
    test('creates a ticket and returns 201', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 10, organization_id: 1 }]]) // assertTicketFks: client in org (TNB-06)
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockTicket, id: 2 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/tickets')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ subject: 'Internet outage', priority: 'high', category: 'technical', client_id: 10 });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/tickets/:id', () => {
    test('updates a ticket', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([[mockTicket]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockTicket, status: 'resolved' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .put('/api/v1/tickets/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ status: 'resolved' });

      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe('resolved');
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/tickets/:id', () => {
    test('deletes a ticket and returns 204', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([[mockTicket]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/tickets/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- GET /:id/comments ---
  describe('GET /api/v1/tickets/:id/comments', () => {
    test('returns comments for a ticket', async () => {
      mockAuthUser();
      const comment = {
        id: 1, ticket_id: 1, user_id: 1, body: 'Working on it.',
        is_internal: false, first_name: 'Test', last_name: 'User',
      };
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([[comment]]);

      const res = await request(app)
        .get('/api/v1/tickets/1/comments')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].body).toBe('Working on it.');
    });
  });

  // --- POST /:id/comments ---
  describe('POST /api/v1/tickets/:id/comments', () => {
    test('adds a comment to a ticket and returns 201', async () => {
      mockAuthUser();
      const newComment = { id: 5, ticket_id: 1, user_id: 1, body: 'Issue resolved.', is_internal: false };
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([{ insertId: 5, affectedRows: 1 }])  // INSERT ticket_comments
        .mockResolvedValueOnce([[newComment]])                       // SELECT ticket_comment
        .mockResolvedValueOnce([[{ id: 1, organization_id: 1, contract_id: null }]]); // SELECT ticket for aiTriage

      const res = await request(app)
        .post('/api/v1/tickets/1/comments')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ body: 'Issue resolved.' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(5);
      expect(res.body.data.body).toBe('Issue resolved.');
    });

    test('adds an internal comment', async () => {
      mockAuthUser();
      const newComment = { id: 6, ticket_id: 1, user_id: 1, body: 'Internal note.', is_internal: true };
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([{ insertId: 6, affectedRows: 1 }])
        .mockResolvedValueOnce([[newComment]]);

      const res = await request(app)
        .post('/api/v1/tickets/1/comments')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ body: 'Internal note.', is_internal: true });

      expect(res.status).toBe(201);
      expect(res.body.data.is_internal).toBe(true);
    });
  });

  // --- PUT /:id/comments/:commentId ---
  describe('PUT /api/v1/tickets/:id/comments/:commentId', () => {
    test('updates a comment and returns the updated record', async () => {
      mockAuthUser();
      const updated = { id: 5, ticket_id: 1, user_id: 1, body: 'Edited body.', is_internal: false };
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[updated]]);

      const res = await request(app)
        .put('/api/v1/tickets/1/comments/5')
        .set('Authorization', 'Bearer ' + authToken)
        .send({ body: 'Edited body.' });

      expect(res.status).toBe(200);
      expect(res.body.data.body).toBe('Edited body.');
    });

    test('returns 404 when the comment does not exist', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([{ affectedRows: 0 }]);

      const res = await request(app)
        .put('/api/v1/tickets/1/comments/999')
        .set('Authorization', 'Bearer ' + authToken)
        .send({ body: 'Edited body.' });

      expect(res.status).toBe(404);
    });
  });

  // --- DELETE /:id/comments/:commentId ---
  describe('DELETE /api/v1/tickets/:id/comments/:commentId', () => {
    test('soft-deletes a comment and returns 204', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/tickets/1/comments/5')
        .set('Authorization', 'Bearer ' + authToken);

      expect(res.status).toBe(204);
    });

    test('returns 404 when the comment does not exist', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, category: 'technical' }]]) // requireOwnedTicket org lookup (TNB-06)
        .mockResolvedValueOnce([{ affectedRows: 0 }]);

      const res = await request(app)
        .delete('/api/v1/tickets/1/comments/999')
        .set('Authorization', 'Bearer ' + authToken);

      expect(res.status).toBe(404);
    });
  });
});

// =============================================================================
// 7. PLAN ROUTES — /api/v1/plans
// =============================================================================
describe('Plan Routes — /api/v1/plans', () => {

  const mockPlan = {
    id: 1,
    organization_id: 1,
    name: '50 Mbps Fiber',
    description: 'Basic fiber plan',
    download_speed_mbps: 50,
    upload_speed_mbps: 25,
    price: 499.00,
    currency: 'MXN',
    billing_cycle: 'monthly',
    data_cap_gb: null,
    status: 'active',
  };

  // --- GET / ---
  describe('GET /api/v1/plans', () => {
    test('returns paginated list of plans', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockPlan]])
        .mockResolvedValueOnce([[{ total: 1 }]]);

      const res = await request(app)
        .get('/api/v1/plans')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/plans');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/plans/:id', () => {
    test('returns a plan by id', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[mockPlan]]);

      const res = await request(app)
        .get('/api/v1/plans/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('50 Mbps Fiber');
    });

    test('returns 404 when plan not found', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/plans/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/plans', () => {
    test('creates a plan and returns 201', async () => {
      mockAuthUser();
      db.query
        // Organization.getCurrency — called first when currency is absent in body
        .mockResolvedValueOnce([[{ currency: 'MXN' }]])
        // BaseModel.create INSERT
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])
        // BaseModel.create SELECT after insert
        .mockResolvedValueOnce([[{ ...mockPlan, id: 2 }]])
        // auditLog.log INSERT
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/plans')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: '50 Mbps Fiber', download_speed_mbps: 50, upload_speed_mbps: 25, price: 499 });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/plans/:id', () => {
    test('updates a plan', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockPlan]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockPlan, price: 599 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .put('/api/v1/plans/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ price: 599 });

      expect(res.status).toBe(200);
      expect(res.body.data.price).toBe(599);
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/plans/:id', () => {
    test('deletes a plan and returns 204', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockPlan]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/plans/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- GET /addons/catalog ---
  describe('GET /api/v1/plans/addons/catalog', () => {
    test('returns add-on catalog for the organization', async () => {
      mockAuthUser();
      const addon = { id: 1, organization_id: 1, name: 'Static IP', addon_type: 'static_ip', price: 50, status: 'active' };
      db.query.mockResolvedValueOnce([[addon]]);

      const res = await request(app)
        .get('/api/v1/plans/addons/catalog')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].name).toBe('Static IP');
    });
  });

  // --- POST /addons ---
  describe('POST /api/v1/plans/addons', () => {
    test('creates a plan add-on and returns 201', async () => {
      mockAuthUser();
      const newAddon = { id: 3, organization_id: 1, name: 'Extra IP Block', addon_type: 'extra_ip_block', price: 100, status: 'active' };
      db.query
        .mockResolvedValueOnce([{ insertId: 3, affectedRows: 1 }])
        .mockResolvedValueOnce([[newAddon]]);

      const res = await request(app)
        .post('/api/v1/plans/addons')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'Extra IP Block', addon_type: 'extra_ip_block', price: 100 });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(3);
      expect(res.body.data.addon_type).toBe('extra_ip_block');
    });
  });
});

// =============================================================================
// 8. ORGANIZATION ROUTES — /api/v1/organizations
// =============================================================================
describe('Organization Routes — /api/v1/organizations', () => {

  const mockOrg = {
    id: 1,
    name: 'ISP Mexico',
    legal_name: 'ISP Mexico S.A. de C.V.',
    email: 'admin@ispmx.com',
    phone: '+525551234567',
    address: 'Calle 1',
    city: 'CDMX',
    state: 'CDMX',
    zip_code: '06600',
    country: 'MX',
    locale: 'es-MX',
    tax_id: 'ISP123456ABC',
    status: 'active',
  };

  // --- GET / ---
  describe('GET /api/v1/organizations', () => {
    test('returns paginated list of organizations', async () => {
      mockAuthUser();
      db.query
        // The operator lookup runs first (j67): the list is scoped to the
        // caller's memberships unless they run the install.
        .mockResolvedValueOnce([[{ is_install_operator: 1 }]])
        .mockResolvedValueOnce([[mockOrg]])
        .mockResolvedValueOnce([[{ total: 1 }]]);

      const res = await request(app)
        .get('/api/v1/organizations')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.meta.total).toBe(1);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/organizations');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/organizations/:id', () => {
    test('returns an organization by id', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[mockOrg]]);
      // Caller org 1 == target org 1, so the ownership guard short-circuits
      // before any operator lookup.

      const res = await request(app)
        .get('/api/v1/organizations/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('ISP Mexico');
    });

    test('403s a target organization the caller does not own', async () => {
      // Was: expected 404 for a non-existent id. The ownership guard now runs
      // BEFORE the lookup, so another org's id is refused without revealing
      // whether it exists — a tenant should not be able to probe that (j56/j67).
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ is_install_operator: 0 }]]);

      const res = await request(app)
        .get('/api/v1/organizations/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(403);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/organizations', () => {
    test('creates an organization and returns 201 for the install operator', async () => {
      mockAuthUser();
      db.query
        // requireInstallOperator (create is operator-only, 2026-08-02)
        .mockResolvedValueOnce([[{ is_install_operator: 1 }]])
        // Organization.create reserves id=1 only when it has never existed.
        .mockResolvedValueOnce([[{ id: 1 }]])
        .mockResolvedValueOnce([{ insertId: 2, affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockOrg, id: 2 }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/organizations')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'ISP Mexico', email: 'admin@ispmx.com' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(2);
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/organizations/:id', () => {
    test('updates an organization', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[mockOrg]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ ...mockOrg, name: 'ISP Updated' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .put('/api/v1/organizations/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'ISP Updated' });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('ISP Updated');
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/organizations/:id', () => {
    test('deletes an organization and returns 204 for the install operator', async () => {
      mockAuthUser();
      db.query
        // requireInstallOperator (delete is operator-only, 2026-08-02)
        .mockResolvedValueOnce([[{ is_install_operator: 1 }]])
        .mockResolvedValueOnce([[mockOrg]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .delete('/api/v1/organizations/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });

  // --- GET /:id/settings ---
  // Per-org keys only since the migration-443 split (j56): the old route read
  // the INSTALL-level table while ignoring :id entirely.
  describe('GET /api/v1/organizations/:id/settings', () => {
    test('returns the org\'s per-org settings with catalog defaults filled in', async () => {
      mockAuthUser();
      // Organization.getOrgSettings — this org customised one of the two keys
      db.query.mockResolvedValueOnce([[
        { setting_key: 'mab_password_mode', setting_value: 'cleartext' },
      ]]);

      const res = await request(app)
        .get('/api/v1/organizations/1/settings')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.mab_password_mode).toBe('cleartext');
      // Never set → catalog default, so the tab always shows every real knob.
      expect(res.body.data.pppoe_auth_failure_threshold).toBe('5');
      // The read must be scoped to the REQUESTED org.
      const [sql, params] = db.query.mock.calls.find(([s]) => s.includes('FROM organization_settings'));
      expect(sql).toContain('organization_id = ?');
      expect(params).toEqual(['1']);
    });
  });

  // --- PUT /:id/settings/:key ---
  describe('PUT /api/v1/organizations/:id/settings/:key', () => {
    test('upserts an allowlisted per-org setting for the target org', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([{ affectedRows: 1 }])  // setOrgSetting upsert
        .mockResolvedValueOnce([[                       // refreshed map
          { setting_key: 'mab_password_mode', setting_value: 'cleartext' },
        ]]);

      const res = await request(app)
        .put('/api/v1/organizations/1/settings/mab_password_mode')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ value: 'cleartext' });

      expect(res.status).toBe(200);
      expect(res.body.data.mab_password_mode).toBe('cleartext');
      const [sql, params] = db.query.mock.calls.find(([s]) => s.includes('INSERT INTO organization_settings'));
      expect(sql).toContain('ON DUPLICATE KEY UPDATE');
      expect(params).toEqual(['1', 'mab_password_mode', 'cleartext']);
    });

    test('422s a key that is not per-org — install keys never go through this door', async () => {
      mockAuthUser();

      const res = await request(app)
        .put('/api/v1/organizations/1/settings/ops_alert_email')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ value: 'attacker@evil.example' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('UNKNOWN_SETTING');
      expect(db.query.mock.calls.some(([s]) => s.startsWith('INSERT'))).toBe(false);
    });

    test('422s a value the catalog rejects', async () => {
      mockAuthUser();

      const res = await request(app)
        .put('/api/v1/organizations/1/settings/pppoe_auth_failure_threshold')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ value: 'lots' });

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INVALID_SETTING_VALUE');
    });

    test('returns 422 when value is missing', async () => {
      mockAuthUser();

      const res = await request(app)
        .put('/api/v1/organizations/1/settings/mab_password_mode')
        .set('Authorization', `Bearer ${authToken}`)
        .send({});

      expect(res.status).toBe(422);
    });
  });
});

// =============================================================================
// 9. ROLE ROUTES — /api/v1/roles
// =============================================================================
describe('Role Routes — /api/v1/roles', () => {

  const mockRole = {
    id: 1,
    name: 'admin',
    description: 'Full access to all resources',
  };

  const mockPermissions = [
    { id: 1, slug: 'clients.view', description: 'View clients' },
    { id: 2, slug: 'clients.create', description: 'Create clients' },
  ];

  // --- GET / ---
  describe('GET /api/v1/roles', () => {
    test('returns list of roles', async () => {
      mockSuperAdminUser();
      db.query
        .mockResolvedValueOnce([[mockRole, { id: 2, name: 'support', description: 'Support staff' }]])
        .mockResolvedValueOnce([[{ total: 2 }]]);

      const res = await request(app)
        .get('/api/v1/roles')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0].name).toBe('admin');
      expect(res.body.meta).toBeDefined();
      expect(res.body.meta.total).toBe(2);
    });

    test('returns 401 without auth header', async () => {
      const res = await request(app).get('/api/v1/roles');
      expect(res.status).toBe(401);
    });
  });

  // --- GET /:id ---
  describe('GET /api/v1/roles/:id', () => {
    test('returns a role with its permissions', async () => {
      mockSuperAdminUser();
      db.query
        .mockResolvedValueOnce([[mockRole]])        // SELECT role
        .mockResolvedValueOnce([mockPermissions]);   // SELECT permissions

      const res = await request(app)
        .get('/api/v1/roles/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('admin');
      expect(res.body.data.permissions).toHaveLength(2);
      expect(res.body.data.permissions[0].slug).toBe('clients.view');
    });

    test('returns 404 when role not found', async () => {
      mockSuperAdminUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/roles/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST / ---
  describe('POST /api/v1/roles', () => {
    test('creates a role and returns 201', async () => {
      mockSuperAdminUser();
      const newRole = { id: 3, name: 'billing', description: 'Billing team', kind: 'billing' };
      db.query
        .mockResolvedValueOnce([{ insertId: 3, affectedRows: 1 }])  // INSERT
        .mockResolvedValueOnce([[newRole]]);                          // SELECT

      const res = await request(app)
        .post('/api/v1/roles')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'billing', description: 'Billing team', kind: 'billing' });

      expect(res.status).toBe(201);
      expect(res.body.data.id).toBe(3);
      expect(res.body.data.name).toBe('billing');
    });
  });

  // --- PUT /:id ---
  describe('PUT /api/v1/roles/:id', () => {
    test('updates a role', async () => {
      mockSuperAdminUser();
      const updatedRole = { id: 1, name: 'superadmin', description: 'Updated description' };
      db.query
        .mockResolvedValueOnce([[{ id: 1, name: 'old-custom', kind: 'billing', is_system: 0 }]])  // pre-fetch (378 system-role guard)
        .mockResolvedValueOnce([{ affectedRows: 1 }])   // UPDATE
        .mockResolvedValueOnce([[updatedRole]]);          // SELECT

      const res = await request(app)
        .put('/api/v1/roles/1')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'superadmin', description: 'Updated description' });

      expect(res.status).toBe(200);
      expect(res.body.data.name).toBe('superadmin');
    });

    test('returns 404 when role not found for update', async () => {
      mockSuperAdminUser();
      db.query
        .mockResolvedValueOnce([[]]);  // pre-fetch — not found (378 guard runs first)

      const res = await request(app)
        .put('/api/v1/roles/999')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ name: 'ghost', description: 'No role' });

      expect(res.status).toBe(404);
    });
  });

  // --- DELETE /:id ---
  describe('DELETE /api/v1/roles/:id', () => {
    test('deletes a role and returns 204', async () => {
      mockSuperAdminUser();
      db.query
        .mockResolvedValueOnce([[{ ...mockRole, name: 'custom', is_system: 0 }]])  // SELECT — exists, non-system (378 guard)
        .mockResolvedValueOnce([[{ cnt: 0 }]])             // COUNT assigned users (378 guard)
        .mockResolvedValueOnce([{ affectedRows: 1 }]);     // DELETE

      const res = await request(app)
        .delete('/api/v1/roles/1')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });

    test('returns 404 when role not found for delete', async () => {
      mockSuperAdminUser();
      db.query.mockResolvedValueOnce([[]]);  // SELECT — not found

      const res = await request(app)
        .delete('/api/v1/roles/999')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });
  });

  // --- POST /:id/permissions ---
  describe('POST /api/v1/roles/:id/permissions', () => {
    test('assigns a permission to a role and returns 201', async () => {
      mockSuperAdminUser();
      // A tenant admin may add to a custom group only what they hold (SEC-18).
      User.getPermissions.mockResolvedValue(['clients.create']);
      db.query
        .mockResolvedValueOnce([[{ id: 1, name: 'field_crew', kind: 'technician', is_system: 0 }]]) // SELECT role
        .mockResolvedValueOnce([[{ id: 2, slug: 'clients.create' }]])  // SELECT permission
        .mockResolvedValueOnce([[]])                                   // SELECT permissions before
        .mockResolvedValueOnce([{ affectedRows: 1 }])                  // INSERT role_permissions
        .mockResolvedValueOnce([mockPermissions]);                     // SELECT updated permissions

      const res = await request(app)
        .post('/api/v1/roles/1/permissions')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ permission_id: 2 });

      expect(res.status).toBe(201);
      expect(res.body.data).toHaveLength(2);
    });
  });

  // --- DELETE /:id/permissions/:permissionId ---
  describe('DELETE /api/v1/roles/:id/permissions/:permissionId', () => {
    test('removes a permission from a role and returns 204', async () => {
      mockSuperAdminUser();
      db.query
        .mockResolvedValueOnce([[{ id: 1, name: 'field_crew', kind: 'technician', is_system: 0 }]]) // SELECT role
        .mockResolvedValueOnce([[{ id: 2, slug: 'clients.create' }]])  // SELECT permissions before
        .mockResolvedValueOnce([{ affectedRows: 1 }]);                 // DELETE role_permission

      const res = await request(app)
        .delete('/api/v1/roles/1/permissions/2')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(204);
    });
  });
});

// =============================================================================
// CROSS-CUTTING CONCERNS
// =============================================================================
describe('Cross-cutting — auth and 404 edge cases', () => {

  // Additional 401 tests for remaining route groups
  describe('POST endpoints require auth', () => {
    test('POST /api/v1/contracts returns 401 without auth', async () => {
      const res = await request(app).post('/api/v1/contracts').send({ client_id: 1, plan_id: 1 });
      expect(res.status).toBe(401);
    });

    test('PUT /api/v1/invoices/1 returns 401 without auth', async () => {
      const res = await request(app).put('/api/v1/invoices/1').send({ status: 'paid' });
      expect(res.status).toBe(401);
    });

    test('DELETE /api/v1/payments/1 returns 401 without auth', async () => {
      const res = await request(app).delete('/api/v1/payments/1');
      expect(res.status).toBe(401);
    });

    test('POST /api/v1/tickets returns 401 without auth', async () => {
      const res = await request(app).post('/api/v1/tickets').send({ subject: 'Test' });
      expect(res.status).toBe(401);
    });

    test('POST /api/v1/plans returns 401 without auth', async () => {
      const res = await request(app).post('/api/v1/plans').send({ name: 'Plan' });
      expect(res.status).toBe(401);
    });

    test('POST /api/v1/organizations returns 401 without auth', async () => {
      const res = await request(app).post('/api/v1/organizations').send({ name: 'Org' });
      expect(res.status).toBe(401);
    });

    test('POST /api/v1/roles returns 401 without auth', async () => {
      const res = await request(app).post('/api/v1/roles').send({ name: 'role' });
      expect(res.status).toBe(401);
    });

    test('POST /api/v1/devices returns 401 without auth', async () => {
      const res = await request(app).post('/api/v1/devices').send({ name: 'Device', type: 'router' });
      expect(res.status).toBe(401);
    });
  });

  // Additional 404 tests for GET /:id on remaining routes
  describe('GET /:id returns 404 for non-existent records', () => {
    test('GET /api/v1/contracts/0 returns 404', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/contracts/0')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });

    test('GET /api/v1/devices/0 returns 404', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/devices/0')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });

    test('GET /api/v1/plans/0 returns 404', async () => {
      mockAuthUser();
      db.query.mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/plans/0')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(404);
    });

    test('GET /api/v1/organizations/0 is refused', async () => {
      // Organizations differ from the other resources in this loop: their
      // ownership guard runs before the lookup, so an id outside the caller's
      // own org is 403 rather than 404 — deliberately, so a tenant cannot
      // probe which organisation ids exist (j56/j67).
      mockAuthUser();
      db.query.mockResolvedValueOnce([[{ is_install_operator: 0 }]]);

      const res = await request(app)
        .get('/api/v1/organizations/0')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(403);
    });
  });

  // Pagination parameter tests
  describe('Pagination query params', () => {
    test('GET /api/v1/contracts with page=2&limit=10 passes pagination', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[{ total: 0 }]]);

      const res = await request(app)
        .get('/api/v1/contracts?page=2&limit=10')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.meta.page).toBe(2);
      expect(res.body.meta.limit).toBe(10);
    });

    test('GET /api/v1/invoices with order_by=created_at&order=DESC', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[{ total: 0 }]]);

      const res = await request(app)
        .get('/api/v1/invoices?order_by=created_at&order=DESC')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
    });
  });

  // Empty list tests
  describe('Empty list responses', () => {
    test('GET /api/v1/tickets returns empty data and zero total', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[{ total: 0 }]]);

      const res = await request(app)
        .get('/api/v1/tickets')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
      expect(res.body.meta.total).toBe(0);
      expect(res.body.meta.totalPages).toBe(0);
    });

    test('GET /api/v1/payments returns empty data and zero total', async () => {
      mockAuthUser();
      db.query
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[{ total: 0 }]]);

      const res = await request(app)
        .get('/api/v1/payments')
        .set('Authorization', `Bearer ${authToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
      expect(res.body.meta.total).toBe(0);
    });
  });
});
