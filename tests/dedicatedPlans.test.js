'use strict';
// =============================================================================
// Shared and dedicated plans (migration 053)
// =============================================================================
// A wholesale client can only be put on a dedicated plan. A company,
// government or wholesale client on a dedicated plan gets an IPv6 block of its
// own, reserved when the contract is created and recorded against it.
// =============================================================================

jest.mock('../src/utils/logger', () => ({ child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) }));
jest.mock('../src/services/poolAssignmentService', () => ({ assignNextFreeIpv6Prefix: jest.fn() }));

const fs = require('fs');
const path = require('path');
const poolAssignment = require('../src/services/poolAssignmentService');
const provisioning = require('../src/services/subscriberProvisioningService');
const { assertPlanFitsClient } = require('../src/services/planAvailability');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

beforeEach(() => jest.resetAllMocks());

describe('which plan a client may take', () => {
  const executor = (row) => ({ query: jest.fn(async () => [row ? [row] : []]) });

  test('a wholesale client on a shared plan is refused', async () => {
    await expect(assertPlanFitsClient(executor({ client_type: 'wholesale', service_class: 'shared' }), 2, 7, 3))
      .rejects.toMatchObject({ statusCode: 422, code: 'WHOLESALE_NEEDS_DEDICATED_PLAN' });
  });

  test('a wholesale client on a dedicated plan is accepted', async () => {
    await expect(assertPlanFitsClient(executor({ client_type: 'wholesale', service_class: 'dedicated' }), 2, 7, 3)).resolves.toBeUndefined();
  });

  test.each(['residential', 'business', 'corporate', 'government'])('a %s client may take a shared or a dedicated plan', async (type) => {
    for (const service_class of ['shared', 'dedicated']) {
      await expect(assertPlanFitsClient(executor({ client_type: type, service_class }), 2, 7, 3)).resolves.toBeUndefined();
    }
  });

  test('the client is read inside the caller\'s organization', async () => {
    const ex = executor({ client_type: 'business', service_class: 'shared' });
    await assertPlanFitsClient(ex, 2, 7, 3);
    expect(ex.query.mock.calls[0][1]).toEqual([2, 7, 3, 3]);
  });

  test('a plan move and a renewal ask; a new contract is checked where its addresses are chosen', () => {
    expect(read('src', 'routes', 'contracts.js').match(/assertPlanFitsClient\(db, req\.body\.plan_id, /g)).toHaveLength(2);
    expect(read('src', 'services', 'subscriberProvisioningService.js')).toMatch(/WHOLESALE_NEEDS_DEDICATED_PLAN/);
  });

  test('a new wholesale contract on a shared plan is refused, whatever its connection type', async () => {
    for (const connection_type of ['pppoe', 'pppoe_dual', 'static', 'dual']) {
      const runner = { query: jest.fn(async (sql) => (/FROM clients/.test(sql) ? [[{ client_type: 'wholesale', service_class: 'shared' }]] : [[]])) };
      await expect(provisioning.provisionNewContract(runner, { id: 1, client_id: 7, plan_id: 2, organization_id: 3, connection_type }, { pppoeUsername: 'u', pppoePassword: 'p' }))
        .rejects.toMatchObject({ statusCode: 422, code: 'WHOLESALE_NEEDS_DEDICATED_PLAN' });
      expect(runner.query.mock.calls.some(([sql]) => /INSERT INTO radius/.test(sql))).toBe(false);
    }
  });
});

describe('a block of its own on a dedicated plan', () => {
  /** Answers by statement; records the radius insert. */
  function runner({ clientType, serviceClass, blockPools = [] }) {
    const calls = [];
    return {
      calls,
      async query(sql, params) {
        calls.push([sql.replace(/\s+/g, ' ').trim(), params]);
        if (/FROM clients/.test(sql)) return [[{ client_type: clientType, service_class: serviceClass }]];
        if (/FROM ip_pools/.test(sql) && /FOR UPDATE/.test(sql)) return [blockPools];
        if (/FROM ip_pools/.test(sql)) return [[{ id: 11 }]];
        if (/INSERT INTO radius/.test(sql)) return [{ insertId: 99 }];
        return [[]];
      },
    };
  }
  const contract = (extra = {}) => ({ id: 50, client_id: 7, plan_id: 2, organization_id: 3, connection_type: 'pppoe_dual', site_id: 4, ...extra });
  const creds = { pppoeUsername: 'u1', pppoePassword: 'p1' };
  const insertOf = (r) => r.calls.find(([sql]) => /INSERT INTO radius/.test(sql));

  test('a company line gets the next /48 of the company pool, sent as its fixed block', async () => {
    poolAssignment.assignNextFreeIpv6Prefix.mockResolvedValue({ id: 5, ip_address: '2001:0db8:1e01:0000:0000:0000:0000:0000/48' });
    const r = runner({ clientType: 'corporate', serviceClass: 'dedicated', blockPools: [{ id: 30, default_prefix_len: 48 }] });
    const out = await provisioning.provisionNewContract(r, contract(), creds);

    expect(out.ipv6_block).toMatchObject({ assigned: true, prefix: '2001:0db8:1e01:0000:0000:0000:0000:0000/48', prefix_len: 48, pool_id: 30 });
    expect(poolAssignment.assignNextFreeIpv6Prefix).toHaveBeenCalledWith(
      { id: 30, default_prefix_len: 48 }, { contractId: 50, clientId: 7, type: 'static' }, expect.any(Function),
    );
    // The pool for its own type, in its organization, its site first.
    const [poolSql, poolParams] = r.calls.find(([sql]) => /FOR UPDATE/.test(sql));
    expect(poolSql).toMatch(/service_type = \? AND default_prefix_len IS NOT NULL AND organization_id <=> \? ORDER BY \(site_id <=> \?\) DESC, id FOR UPDATE/);
    expect(poolParams).toEqual(['corporate', 3, 4]);
    // RADIUS sends the block itself, and no pool to draw from.
    const [, params] = insertOf(r);
    expect(params.slice(-2)).toEqual(['2001:0db8:1e01:0000:0000:0000:0000:0000', 48]);
    expect(out.pppoe.ipv6_pool_id).toBeNull();
  });

  test('a full pool is passed over for the next one of the same type', async () => {
    poolAssignment.assignNextFreeIpv6Prefix
      .mockRejectedValueOnce(Object.assign(new Error('No free IPv6 prefixes available in pool'), { status: 422 }))
      .mockResolvedValueOnce({ id: 6, ip_address: '2001:0db8:f010:0000:0000:0000:0000:0000/44' });
    const r = runner({ clientType: 'wholesale', serviceClass: 'dedicated', blockPools: [{ id: 30, default_prefix_len: 44 }, { id: 31, default_prefix_len: 44 }] });
    const out = await provisioning.provisionNewContract(r, contract(), creds);
    expect(out.ipv6_block).toMatchObject({ assigned: true, pool_id: 31, prefix_len: 44 });
  });

  test('with no pool for its type the contract is still created, and says so', async () => {
    const r = runner({ clientType: 'government', serviceClass: 'dedicated', blockPools: [] });
    const out = await provisioning.provisionNewContract(r, contract(), creds);
    expect(out.ipv6_block).toEqual({ assigned: false, reason: 'no_pool' });
    expect(insertOf(r)[1].slice(-2)).toEqual([null, null]);
    expect(out.pppoe.ipv6_pool_id).toBe(11);
  });

  test('a static dual line gets its block too, with no RADIUS account', async () => {
    poolAssignment.assignNextFreeIpv6Prefix.mockResolvedValue({ id: 5, ip_address: '2001:0db8:1f01:0000:0000:0000:0000:0000/48' });
    const r = runner({ clientType: 'government', serviceClass: 'dedicated', blockPools: [{ id: 40, default_prefix_len: 48 }] });
    const out = await provisioning.provisionNewContract(r, contract({ connection_type: 'dual' }));
    expect(out.ipv6_block.assigned).toBe(true);
    expect(insertOf(r)).toBeUndefined();
  });

  test.each([
    ['a company on a shared plan', 'corporate', 'shared', 'pppoe_dual'],
    ['a business on a dedicated plan', 'business', 'dedicated', 'pppoe_dual'],
    ['an IPv4-only company line', 'corporate', 'dedicated', 'pppoe'],
  ])('%s reserves no block', async (_name, clientType, serviceClass, connection_type) => {
    const r = runner({ clientType, serviceClass, blockPools: [{ id: 30, default_prefix_len: 48 }] });
    const out = await provisioning.provisionNewContract(r, contract({ connection_type }), creds);
    expect(out.ipv6_block).toBeUndefined();
    expect(poolAssignment.assignNextFreeIpv6Prefix).not.toHaveBeenCalled();
  });
});

describe('where the class is stored and set', () => {
  test('plans are shared unless marked dedicated', () => {
    expect(read('database', 'schema.sql')).toMatch(/service_class ENUM\('shared','dedicated'\) NOT NULL DEFAULT 'shared'/);
    expect(read('database', 'migrations', '053_plan_service_class.sql')).toMatch(/ADD COLUMN service_class ENUM\(''shared'', ''dedicated''\) NOT NULL DEFAULT ''shared''/);
  });

  test('the model and both validators accept it', () => {
    expect(require('../src/models/Plan').fillable).toContain('service_class');
    const rules = Object.values(require('../src/middleware/schemas/plans')).filter((s) => s && s.service_class);
    expect(rules.length).toBeGreaterThanOrEqual(2);
    for (const schema of rules) expect(schema.service_class.enum).toEqual(['shared', 'dedicated']);
  });
});
