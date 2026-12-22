// =============================================================================
// VigaBSS 5.0 — Role (User Group) Routes Tests
// =============================================================================
// Covers the migration-378 hardening of src/routes/roles.js:
//   - createRole/updateRole require/accept `kind`, excluding 'admin' for
//     custom groups (an admin-kind custom group would trip the legacy RBAC
//     bypass and ignore its own permission list — see User.js/rbac.js).
//   - PUT /:id blocks renaming or re-kind-ing an is_system role (permission
//     resolution joins roles BY NAME) but allows description-only edits.
//   - DELETE /:id blocks is_system roles and roles with active users still
//     assigned via users.group_id.
//   - PUT /:id/permissions bulk-replaces a role's permission set, blocked for
//     the admin-kind system group, and — for non-legacy-admin callers — may
//     only ADD permissions the caller themselves holds (removals are always
//     allowed).
// =============================================================================

const request = require('supertest');

// ---------------------------------------------------------------------------
// Database mock
// ---------------------------------------------------------------------------
const mockQuery = jest.fn();
// Transactional connection used by the bulk PUT /:id/permissions replace —
// conn.execute shares the same queue as mockQuery so tests assert one SQL
// stream regardless of which API the route used.
const mockConn = {
  beginTransaction: jest.fn(),
  execute: (...args) => mockQuery(...args),
  commit: jest.fn(),
  rollback: jest.fn(),
  release: jest.fn(),
};

jest.mock('../src/config/database', () => ({
  query: mockQuery,
  queryReplica: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(() => Promise.resolve(mockConn)),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

// ---------------------------------------------------------------------------
// Middleware mocks
// ---------------------------------------------------------------------------
// Mutated per-test (mutated in place, never reassigned) so the anti-
// amplification tests can flip between the legacy admin bypass and an
// ordinary roles.manage holder without re-mocking the module.
const mockUser = { id: 1, email: 'staff@test.com', role: 'admin' };

jest.mock('../src/middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = mockUser;
    req.userId = mockUser.id;
    next();
  },
}));

jest.mock('../src/middleware/orgScope', () => ({
  orgScope: (req, _res, next) => {
    req.orgId = 1;
    next();
  },
}));

// app.js requires this transitively for other (MX-gated) route files; not
// exercised by /roles itself, but mocked defensively so require() never
// depends on real Organization/db wiring during boot.
jest.mock('../src/middleware/orgLocale', () => ({
  requireMxLocale: (_req, _res, next) => next(),
}));

// roles.js itself calls requirePermission('roles.manage') as route-entry
// gating only — bypassed here so the tests exercise the handlers' own
// is_system / kind / anti-amplification logic instead of RBAC resolution.
// Audit writes are asserted directly, not routed through the positional
// db.query queue below.
jest.mock('../src/services/auditLog', () => ({ log: jest.fn(async () => {}) }));

jest.mock('../src/middleware/rbac', () => ({
  userHasPermission: async () => true,
  requirePermission: () => (_req, _res, next) => next(),
  requireRole: () => (_req, _res, next) => next(),
}));

jest.mock('../src/middleware/ipAllowlist', () => ({
  ...jest.requireActual('../src/middleware/ipAllowlist'),
  createIpAllowlist: () => (_req, _res, next) => next(),
  parseAllowlist: () => [],
}));
jest.mock('../src/middleware/adminIpAllowlist', () => ({
  enforceAdminIpAllowlist: (_req, _res, next) => next(),
}));

const app = require('../src/app');

// ---------------------------------------------------------------------------
// Fixtures — real column shapes from database/schema.sql `roles` (migration
// 378 added kind) and `permissions`.
// ---------------------------------------------------------------------------
const SYSTEM_ADMIN_ROLE = {
  id: 1,
  name: 'admin',
  description: 'Full access to all resources',
  kind: 'admin',
  is_system: 1,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  deleted_at: null,
};

const CUSTOM_BILLING_ROLE = {
  id: 5,
  name: 'ar_specialist',
  description: 'AR follow-up specialist',
  kind: 'billing',
  is_system: 0,
  created_at: '2026-02-01T00:00:00.000Z',
  updated_at: '2026-02-01T00:00:00.000Z',
  deleted_at: null,
};

beforeEach(() => {
  mockQuery.mockReset();
  mockUser.id = 1;
  mockUser.email = 'staff@test.com';
  mockUser.role = 'admin';
  // Role mutations need a global principal (TNB-38); tests of a tenant caller
  // clear this.
  mockUser.hasGlobalOrganizationAccess = true;
  require('../src/services/auditLog').log.mockClear();
});

// ---------------------------------------------------------------------------
// POST /api/v1/roles
// ---------------------------------------------------------------------------
describe('POST /api/v1/roles', () => {
  test('creates a role and persists kind', async () => {
    const created = { id: 10, name: 'noc_lead', description: 'NOC shift lead', kind: 'technician', is_system: 0 };
    mockQuery
      .mockResolvedValueOnce([{ insertId: 10, affectedRows: 1 }]) // INSERT
      .mockResolvedValueOnce([[created]]);                          // SELECT

    const res = await request(app)
      .post('/api/v1/roles')
      .send({ name: 'noc_lead', description: 'NOC shift lead', kind: 'technician' });

    expect(res.status).toBe(201);
    expect(res.body.data.kind).toBe('technician');

    const [insertSql, insertParams] = mockQuery.mock.calls[0];
    expect(insertSql).toMatch(/INSERT INTO roles/);
    expect(insertSql).toContain('kind');
    expect(insertParams).toEqual(['noc_lead', 'NOC shift lead', 'technician']);
  });

  test('rejects kind "admin" with 422 (custom groups may not bypass RBAC)', async () => {
    const res = await request(app)
      .post('/api/v1/roles')
      .send({ name: 'sneaky_admin', description: 'x', kind: 'admin' });

    expect(res.status).toBe(422);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('rejects a missing kind with 422', async () => {
    const res = await request(app)
      .post('/api/v1/roles')
      .send({ name: 'no_kind', description: 'x' });

    expect(res.status).toBe(422);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// PUT /api/v1/roles/:id
// ---------------------------------------------------------------------------
describe('PUT /api/v1/roles/:id', () => {
  test('renaming an is_system role returns 403', async () => {
    mockQuery.mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]]); // SELECT existing

    const res = await request(app).put('/api/v1/roles/1').send({ name: 'superadmin' });

    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1); // never reached the UPDATE
  });

  test('changing kind of an is_system role returns 403', async () => {
    mockQuery.mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]]);

    const res = await request(app).put('/api/v1/roles/1').send({ kind: 'billing' });

    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('description-only edit of an is_system role returns 200', async () => {
    mockQuery
      .mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]])                                  // SELECT existing
      .mockResolvedValueOnce([{ affectedRows: 1 }])                                    // UPDATE
      .mockResolvedValueOnce([[{ ...SYSTEM_ADMIN_ROLE, description: 'Updated text' }]]); // SELECT after

    const res = await request(app).put('/api/v1/roles/1').send({ description: 'Updated text' });

    expect(res.status).toBe(200);
    expect(res.body.data.description).toBe('Updated text');
    expect(res.body.data.name).toBe('admin');
  });

  test('updates name and kind of a non-system (custom) role', async () => {
    const updated = { ...CUSTOM_BILLING_ROLE, name: 'ar_lead', kind: 'support' };
    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])
      .mockResolvedValueOnce([{ affectedRows: 1 }])   // UPDATE roles
      .mockResolvedValueOnce([{ affectedRows: 2 }])   // kind changed → refresh users.role mirrors
      .mockResolvedValueOnce([{ affectedRows: 2 }])   // ... and non-owner membership rows
      .mockResolvedValueOnce([[updated]]);

    const res = await request(app).put('/api/v1/roles/5').send({ name: 'ar_lead', kind: 'support' });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('ar_lead');
    expect(res.body.data.kind).toBe('support');
  });

  test('returns 404 when the role does not exist', async () => {
    mockQuery.mockResolvedValueOnce([[]]);

    const res = await request(app).put('/api/v1/roles/999').send({ description: 'ghost' });

    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/v1/roles/:id
// ---------------------------------------------------------------------------
describe('DELETE /api/v1/roles/:id', () => {
  test('rejects deleting an is_system role with 403', async () => {
    mockQuery.mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]]);

    const res = await request(app).delete('/api/v1/roles/1');

    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('rejects deleting a role with active assigned users with 422', async () => {
    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])   // SELECT role
      .mockResolvedValueOnce([[{ cnt: 3 }]]);             // COUNT(*) users WHERE group_id = ?

    const res = await request(app).delete('/api/v1/roles/5');

    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/reassign/i);
  });

  test('deletes an unassigned custom role and returns 204', async () => {
    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])
      .mockResolvedValueOnce([[{ cnt: 0 }]])
      .mockResolvedValueOnce([{ affectedRows: 1 }]);      // soft-delete UPDATE

    const res = await request(app).delete('/api/v1/roles/5');

    expect(res.status).toBe(204);
  });

  test('returns 404 when the role does not exist', async () => {
    mockQuery.mockResolvedValueOnce([[]]);

    const res = await request(app).delete('/api/v1/roles/999');

    expect(res.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// PUT /api/v1/roles/:id/permissions — bulk replace
// ---------------------------------------------------------------------------
describe('PUT /api/v1/roles/:id/permissions', () => {
  test('happy path replaces the set and returns the full updated list', async () => {
    // A global principal (install operator / super_admin) skips the
    // anti-amplification check entirely.
    mockUser.hasGlobalOrganizationAccess = true;

    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])                                     // SELECT role
      .mockResolvedValueOnce([[{ id: 1, slug: 'clients.view' }, { id: 2, slug: 'clients.create' }]]) // SELECT requested perms
      .mockResolvedValueOnce([[{ id: 3, slug: 'clients.delete' }]])                        // SELECT current perms
      .mockResolvedValueOnce([{ affectedRows: 1 }])                                        // DELETE
      .mockResolvedValueOnce([{ affectedRows: 2 }])                                        // INSERT
      .mockResolvedValueOnce([[
        { id: 1, slug: 'clients.view', description: 'View clients' },
        { id: 2, slug: 'clients.create', description: 'Create clients' },
      ]]); // SELECT final list

    const res = await request(app)
      .put('/api/v1/roles/5/permissions')
      .send({ permission_ids: [1, 2] });

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((p) => p.slug)).toEqual(['clients.view', 'clients.create']);

    const [deleteSql, deleteParams] = mockQuery.mock.calls[3];
    expect(deleteSql).toMatch(/DELETE FROM role_permissions/);
    expect(deleteParams).toEqual(['5']);
    const [insertSql, insertParams] = mockQuery.mock.calls[4];
    expect(insertSql).toMatch(/INSERT INTO role_permissions/);
    expect(insertParams).toEqual(['5', 1, '5', 2]);
    expect(require('../src/services/auditLog').log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update_permissions', tableName: 'roles', recordId: 5,
      oldValues: { name: 'ar_specialist', permissions: ['clients.delete'] },
      newValues: { name: 'ar_specialist', permissions: ['clients.view', 'clients.create'] },
    }));
  });

  test('an unknown permission id returns 422', async () => {
    mockUser.role = 'admin';

    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]]) // SELECT role
      .mockResolvedValueOnce([[]]);                     // SELECT requested perms — none match

    const res = await request(app)
      .put('/api/v1/roles/5/permissions')
      .send({ permission_ids: [999] });

    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('999');
  });

  test('a tenant admin editing the system admin group is rejected with 403', async () => {
    mockUser.role = 'admin'; // a tenant admin is not a global principal
    delete mockUser.hasGlobalOrganizationAccess;

    const res = await request(app)
      .put('/api/v1/roles/1/permissions')
      .send({ permission_ids: [1] });

    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('a tenant roles.manage holder cannot edit a custom group either (TNB-38)', async () => {
    mockUser.role = 'billing';
    delete mockUser.hasGlobalOrganizationAccess;

    const res = await request(app)
      .put('/api/v1/roles/5/permissions')
      .send({ permission_ids: [1, 2] });

    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/every organization/);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('a global principal removing slugs needs no permission lookup', async () => {
    mockUser.role = 'billing';

    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])                  // SELECT role
      .mockResolvedValueOnce([[{ id: 1, slug: 'clients.view' }]])       // SELECT current perms — has one, being removed
      .mockResolvedValueOnce([{ affectedRows: 1 }])                     // DELETE
      .mockResolvedValueOnce([[]]);                                     // SELECT final list — empty

    const res = await request(app)
      .put('/api/v1/roles/5/permissions')
      .send({ permission_ids: [] });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    // Pure removal never needs to resolve the caller's own permissions.
    expect(mockQuery).toHaveBeenCalledTimes(4);
  });

  test('returns 404 when the role does not exist', async () => {
    mockQuery.mockResolvedValueOnce([[]]);

    const res = await request(app)
      .put('/api/v1/roles/999/permissions')
      .send({ permission_ids: [1] });

    expect(res.status).toBe(404);
  });

  test('rejects a non-array permission_ids with 422', async () => {
    const res = await request(app)
      .put('/api/v1/roles/5/permissions')
      .send({ permission_ids: 'not-an-array' });

    expect(res.status).toBe(422);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// SEC-18 — one policy for every permission-list edit
// ---------------------------------------------------------------------------
// Groups are installation-wide and rbac.js reads every group's list for every
// member except global principals, the admin group included. The single-
// permission routes had no system-group guard, and the amplification check
// trusted users.role = 'admin' (any tenant's admin).
describe('permission-list edits share one policy (SEC-18)', () => {
  const auditLog = require('../src/services/auditLog');

  test.each([
    ['POST', r => r.post('/api/v1/roles/1/permissions').send({ permission_id: 2 })],
    ['DELETE', r => r.delete('/api/v1/roles/1/permissions/2')],
  ])('%s on a system group by a tenant admin is 403 and changes nothing', async (_m, send) => {
    mockUser.role = 'admin';
    delete mockUser.hasGlobalOrganizationAccess;

    const res = await send(request(app));

    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
    expect(auditLog.log).not.toHaveBeenCalled();
  });

  test('a global principal can edit the admin group, and the edit is audited', async () => {
    mockUser.hasGlobalOrganizationAccess = true;
    mockQuery
      .mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]])                    // SELECT role
      .mockResolvedValueOnce([[{ id: 1, slug: 'clients.view' }]])       // SELECT requested perms
      .mockResolvedValueOnce([[]])                                      // SELECT current perms
      .mockResolvedValueOnce([{ affectedRows: 0 }])                     // DELETE
      .mockResolvedValueOnce([{ affectedRows: 1 }])                     // INSERT
      .mockResolvedValueOnce([[{ id: 1, slug: 'clients.view', description: 'View clients' }]]);

    const res = await request(app).put('/api/v1/roles/1/permissions').send({ permission_ids: [1] });

    expect(res.status).toBe(200);
    expect(auditLog.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'update_permissions', recordId: 1 }));
  });

  test('a tenant admin cannot add to a custom group (TNB-38)', async () => {
    mockUser.role = 'admin';
    delete mockUser.hasGlobalOrganizationAccess;

    const res = await request(app).post('/api/v1/roles/5/permissions').send({ permission_id: 9 });

    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test.each([
    ['POST /', r => r.post('/api/v1/roles').send({ name: 'x', kind: 'billing' })],
    ['PUT /:id', r => r.put('/api/v1/roles/5').send({ description: 'x' })],
    ['DELETE /:id', r => r.delete('/api/v1/roles/5')],
  ])('%s by a tenant admin or an API token is 403 (TNB-38)', async (_m, send) => {
    delete mockUser.hasGlobalOrganizationAccess;
    expect((await send(request(app))).status).toBe(403);
    mockUser.hasGlobalOrganizationAccess = true;
    mockUser.apiTokenId = 3;
    try {
      expect((await send(request(app))).status).toBe(403);
    } finally {
      delete mockUser.apiTokenId;
    }
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('removing a permission from a custom group is audited', async () => {
    mockUser.role = 'billing';
    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])                                         // SELECT role
      .mockResolvedValueOnce([[{ id: 2, slug: 'clients.create', description: 'Create' }]])    // SELECT before
      .mockResolvedValueOnce([{ affectedRows: 1 }]);                                          // DELETE

    const res = await request(app).delete('/api/v1/roles/5/permissions/2');

    expect(res.status).toBe(204);
    expect(auditLog.log).toHaveBeenCalledWith(expect.objectContaining({
      oldValues: { name: 'ar_specialist', permissions: ['clients.create'] },
      newValues: { name: 'ar_specialist', permissions: [] },
    }));
  });
});

// ---------------------------------------------------------------------------
// The simple editor: one level per area (services/permissionAreas.js)
// ---------------------------------------------------------------------------
describe('simple view of a group', () => {
  const CATALOGUE = [
    { id: 1, slug: 'clients.view' }, { id: 2, slug: 'clients.create' }, { id: 3, slug: 'clients.delete' },
    { id: 4, slug: 'plans.view' }, { id: 5, slug: 'users.view' }, { id: 6, slug: 'devices.reboot' },
    { id: 7, slug: 'audit_logs.view' }, { id: 8, slug: 'webauthn.view' },
  ];

  test('GET describes the held permissions as levels and switches', async () => {
    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])
      .mockResolvedValueOnce([[{ id: 1, slug: 'clients.view' }, { id: 4, slug: 'plans.view' }, { id: 6, slug: 'devices.reboot' }]])
      .mockResolvedValueOnce([CATALOGUE]);
    const res = await request(app).get('/api/v1/roles/5/simple');
    expect(res.status).toBe(200);
    expect(res.body.data.available).toBe(true);
    expect(res.body.data.areas.clients).toBe('see');
    expect(res.body.data.areas.billing).toBe('none');
    expect(res.body.data.switches).toMatchObject({ restart: true, audit_log: false, delete: false });
    expect(res.body.data.area_order).toContain('settings');
  });

  test('GET says the admin group has no simple view', async () => {
    mockQuery.mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]]);
    const res = await request(app).get('/api/v1/roles/1/simple');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ available: false, areas: null });
  });

  test('PUT turns the choice into the permission list, keeps passkeys, and audits it', async () => {
    mockQuery
      .mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]])
      .mockResolvedValueOnce([[{ id: 3, slug: 'clients.delete' }, { id: 8, slug: 'webauthn.view' }]]) // current
      .mockResolvedValueOnce([CATALOGUE])
      .mockResolvedValueOnce([{ affectedRows: 2 }]) // DELETE
      .mockResolvedValueOnce([{ affectedRows: 5 }]) // INSERT
      .mockResolvedValueOnce([[
        { id: 7, slug: 'audit_logs.view' }, { id: 2, slug: 'clients.create' }, { id: 1, slug: 'clients.view' },
        { id: 4, slug: 'plans.view' }, { id: 5, slug: 'users.view' }, { id: 8, slug: 'webauthn.view' },
      ]]);
    const res = await request(app)
      .put('/api/v1/roles/5/simple')
      .send({ areas: { clients: 'manage' }, switches: { delete: false, audit_log: true } });
    expect(res.status).toBe(200);
    const [insertSql, insertParams] = mockQuery.mock.calls[4];
    expect(insertSql).toMatch(/INSERT INTO role_permissions/);
    // Manage without the delete switch: no clients.delete. users.view comes
    // along; the passkey grant is carried over.
    expect(insertParams.filter((_, i) => i % 2 === 1).sort((a, b) => a - b)).toEqual([1, 2, 4, 5, 7, 8]);
    expect(res.body.data.areas.clients).toBe('manage');
    expect(require('../src/services/auditLog').log).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update_permissions', tableName: 'roles', recordId: 5,
    }));
  });

  test('PUT refuses an unknown area, an unknown level and the admin group', async () => {
    mockQuery.mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]]);
    expect((await request(app).put('/api/v1/roles/5/simple').send({ areas: { payroll: 'see' } })).status).toBe(422);
    mockQuery.mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]]);
    expect((await request(app).put('/api/v1/roles/5/simple').send({ areas: { clients: 'all' } })).status).toBe(422);
    mockQuery.mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]]);
    expect((await request(app).put('/api/v1/roles/1/simple').send({ areas: { clients: 'see' } })).status).toBe(403);
  });

  test('PUT needs an installation-wide administrator', async () => {
    mockUser.hasGlobalOrganizationAccess = false;
    const res = await request(app).put('/api/v1/roles/5/simple').send({ areas: { clients: 'see' } });
    expect(res.status).toBe(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/roles/:id/copy', () => {
  test('makes a non-system group with the same persona and permissions', async () => {
    mockQuery
      .mockResolvedValueOnce([[{ ...CUSTOM_BILLING_ROLE, id: 3, name: 'support', kind: 'support', is_system: 1 }]])
      .mockResolvedValueOnce([[]])                       // name free
      .mockResolvedValueOnce([{ insertId: 40 }])         // INSERT roles
      .mockResolvedValueOnce([{ affectedRows: 2 }])      // copy grants
      .mockResolvedValueOnce([[{ id: 1, slug: 'clients.view' }, { id: 9, slug: 'tickets.view' }]])
      .mockResolvedValueOnce([[{ id: 40, name: 'Night support', kind: 'support', is_system: 0 }]]);
    const res = await request(app).post('/api/v1/roles/3/copy').send({ name: 'Night support' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ id: 40, is_system: 0 });
    expect(mockQuery.mock.calls[2][1]).toEqual(['Night support', CUSTOM_BILLING_ROLE.description, 'support']);
    expect(mockQuery.mock.calls[3][0]).toMatch(/INSERT INTO role_permissions[\s\S]*SELECT \?, permission_id FROM role_permissions WHERE role_id = \?/);
    expect(mockQuery.mock.calls[3][1]).toEqual([40, 3]);
  });

  test('refuses a name already in use and the admin group', async () => {
    mockQuery.mockResolvedValueOnce([[CUSTOM_BILLING_ROLE]]).mockResolvedValueOnce([[{ id: 9 }]]);
    expect((await request(app).post('/api/v1/roles/5/copy').send({ name: 'support' })).status).toBe(422);
    mockQuery.mockResolvedValueOnce([[SYSTEM_ADMIN_ROLE]]);
    expect((await request(app).post('/api/v1/roles/1/copy').send({ name: 'Admin two' })).status).toBe(403);
  });
});
