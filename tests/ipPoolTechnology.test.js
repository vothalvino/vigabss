'use strict';
// =============================================================================
// IP pools belong to an access technology
// =============================================================================
// A pool serves WISP subscribers, FTTH subscribers, or both. A new contract's
// PPPoE account takes a pool of the contract's technology, so fibre and
// wireless subscribers get separate address ranges.
// =============================================================================

jest.mock('../src/utils/logger', () => ({ child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) }));

const fs = require('fs');
const path = require('path');
const provisioning = require('../src/services/subscriberProvisioningService');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

/** ip_pools as a list; answers the pool query the way MySQL would. */
function runnerWith(pools, clientType = null, serviceClass = 'shared') {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push([sql.replace(/\s+/g, ' ').trim(), params]);
      if (/FROM clients/.test(sql)) return [clientType ? [{ client_type: clientType, service_class: serviceClass }] : []];
      if (!/FROM ip_pools/.test(sql)) return [[]];
      const rest = [...params];
      const version = rest.shift();
      const tech = rest.shift();
      const typed = /service_type IS NULL/.test(sql);
      const type = typed ? rest.shift() : null;
      const org = /organization_id = \?/.test(sql) ? rest.shift() : null;
      const [orderType, orderSite] = rest;
      const kind = (p) => p.service_type ?? null;
      const rows = pools
        .filter((p) => p.ip_version === version && (p.status ?? 'active') === 'active')
        .filter((p) => p.access_technology === tech || p.access_technology === 'both')
        .filter((p) => !typed || kind(p) === null || kind(p) === type || kind(p) === 'mixed')
        .filter((p) => org === null || p.organization_id === org || p.organization_id === null)
        .sort((a, b) => (Number(kind(b) === orderType) - Number(kind(a) === orderType))
          || (Number((b.site_id ?? null) === orderSite) - Number((a.site_id ?? null) === orderSite))
          || (Number(b.access_technology === tech) - Number(a.access_technology === tech))
          || (a.id - b.id));
      return [rows.slice(0, 1).map((p) => ({ id: p.id }))];
    },
  };
}

const pool = (id, access_technology, extra = {}) => ({ id, ip_version: '4', organization_id: 3, access_technology, ...extra });

describe('which pool a contract takes', () => {
  const pick = (pools, technology) => provisioning.findActivePool(runnerWith(pools), { ipVersion: '4', organizationId: 3, technology });

  test('a pool of its own technology', async () => {
    const pools = [pool(1, 'wisp'), pool(2, 'ftth')];
    await expect(pick(pools, 'ftth')).resolves.toBe(2);
    await expect(pick(pools, 'wisp')).resolves.toBe(1);
  });

  test('a pool for exactly its technology comes before one that serves both', async () => {
    const pools = [pool(1, 'both'), pool(2, 'ftth')];
    await expect(pick(pools, 'ftth')).resolves.toBe(2);
    await expect(pick(pools, 'wisp')).resolves.toBe(1);
  });

  test('never a pool of the other technology', async () => {
    await expect(pick([pool(1, 'wisp')], 'ftth')).resolves.toBeNull();
    await expect(pick([pool(1, 'ftth')], 'wisp')).resolves.toBeNull();
  });

  test('with no technology given it is a WISP contract', async () => {
    await expect(provisioning.findActivePool(runnerWith([pool(1, 'ftth'), pool(2, 'both')]), { ipVersion: '4', organizationId: 3 })).resolves.toBe(2);
  });

  test('the statement keeps the organization and soft-delete conditions', async () => {
    const runner = runnerWith([pool(1, 'both')]);
    await provisioning.findActivePool(runner, { ipVersion: '6', organizationId: 3, technology: 'ftth' });
    const [sql, params] = runner.calls[0];
    expect(sql).toBe("SELECT id FROM ip_pools WHERE ip_version = ? AND status = 'active' AND deleted_at IS NULL AND access_technology IN (?, 'both') AND (organization_id = ? OR organization_id IS NULL) ORDER BY (service_type <=> ?) DESC, (site_id <=> ?) DESC, (access_technology = ?) DESC, id LIMIT 1");
    expect(params).toEqual(['6', 'ftth', 3, null, null, 'ftth']);
  });
});

describe('a pool set aside for one kind of client, or one site', () => {
  const pick = (pools, opts) => provisioning.findActivePool(runnerWith(pools), { ipVersion: '4', organizationId: 3, technology: 'ftth', ...opts });

  test('a pool for the client\'s own type comes before a mixed one', async () => {
    const pools = [pool(1, 'both', { service_type: 'mixed' }), pool(2, 'both', { service_type: 'business' })];
    await expect(pick(pools, { clientType: 'business' })).resolves.toBe(2);
    await expect(pick(pools, { clientType: 'residential' })).resolves.toBe(1);
  });

  test('never a pool set aside for another type', async () => {
    const pools = [pool(1, 'both', { service_type: 'government' }), pool(2, 'both', { service_type: 'wholesale' })];
    await expect(pick(pools, { clientType: 'residential' })).resolves.toBeNull();
    await expect(pick(pools, { clientType: 'wholesale' })).resolves.toBe(2);
  });

  test('a pool with no type set serves everyone', async () => {
    await expect(pick([pool(1, 'both', { service_type: null })], { clientType: 'corporate' })).resolves.toBe(1);
  });

  test('with no client type known, the type of the pool is not looked at', async () => {
    await expect(pick([pool(1, 'both', { service_type: 'government' })], {})).resolves.toBe(1);
  });

  test('a pool at the contract\'s site comes before the others, and the type before the site', async () => {
    const pools = [pool(1, 'both'), pool(2, 'both', { site_id: 9 }), pool(3, 'both', { site_id: 4 })];
    await expect(pick(pools, { siteId: 4 })).resolves.toBe(3);
    await expect(pick(pools, {})).resolves.toBe(1);
    const typed = [pool(1, 'both', { site_id: 4, service_type: 'mixed' }), pool(2, 'both', { site_id: 9, service_type: 'business' })];
    await expect(pick(typed, { clientType: 'business', siteId: 4 })).resolves.toBe(2);
  });

  test('a new contract asks with its client\'s type and its own site', async () => {
    const pools = [pool(1, 'both'), pool(2, 'both', { service_type: 'business', site_id: 4 })];
    const runner = runnerWith(pools, 'business');
    const out = await provisioning.provisionNewContract(runner, {
      id: 50, client_id: 7, organization_id: 3, connection_type: 'pppoe', access_technology: 'ftth', site_id: 4,
    }, { pppoeUsername: 'u1', pppoePassword: 'p1' });
    expect(out.pppoe.ipv4_pool_id).toBe(2);
  });

  const contractFor = (extra = {}) => ({
    id: 50, client_id: 7, plan_id: 2, organization_id: 3, connection_type: 'pppoe', access_technology: 'ftth', ...extra,
  });
  const creds = { pppoeUsername: 'u1', pppoePassword: 'p1' };

  test('a company or government client on a shared plan is served from the business pool', async () => {
    const pools = [pool(1, 'both', { service_type: 'corporate' }), pool(2, 'both', { service_type: 'government' }), pool(3, 'both', { service_type: 'business' })];
    for (const type of ['corporate', 'government']) {
      const out = await provisioning.provisionNewContract(runnerWith(pools, type, 'shared'), contractFor(), creds);
      expect(out.pppoe.ipv4_pool_id).toBe(3);
    }
  });

  test('on a dedicated plan it is served from the pool for its own type', async () => {
    const pools = [pool(1, 'both', { service_type: 'corporate' }), pool(2, 'both', { service_type: 'government' }), pool(3, 'both', { service_type: 'business' })];
    const out = await provisioning.provisionNewContract(runnerWith(pools, 'government', 'dedicated'), contractFor(), creds);
    expect(out.pppoe.ipv4_pool_id).toBe(2);
  });

  test('a home client on a dedicated plan still takes the home pool, and no block of its own', async () => {
    const pools = [pool(1, 'both', { service_type: 'residential' }), pool(2, 'both', { service_type: 'corporate' })];
    const out = await provisioning.provisionNewContract(runnerWith(pools, 'residential', 'dedicated'), contractFor({ connection_type: 'pppoe_dual' }), creds);
    expect(out.pppoe.ipv4_pool_id).toBe(1);
    expect(out.ipv6_block).toBeUndefined();
  });

  test('every client type can have a pool of its own, down to a /32 hand-out size', () => {
    const { CLIENT_TYPES } = require('../src/middleware/schemas/clients');
    const { createIpPool, updateIpPool } = require('../src/middleware/schemas/ipPools');
    for (const schema of [createIpPool, updateIpPool]) {
      expect(schema.service_type.enum).toEqual([...CLIENT_TYPES, 'mixed']);
      expect(schema.default_prefix_len.min).toBe(32);
    }
    expect(read('database', 'schema.sql')).toMatch(/service_type ENUM\('residential','business','corporate','government','wholesale','mixed'\)/);
  });
});

describe('where it is stored and set', () => {
  test('pools default to serving both, so a pool nobody has classified keeps working', () => {
    expect(read('database', 'migrations', '020_ip_pool_technology.sql'))
      .toMatch(/ADD COLUMN access_technology ENUM\('wisp','ftth','both'\) NOT NULL DEFAULT 'both'/);
  });

  test('the model and both validators accept it', () => {
    expect(require('../src/models/IpPool').fillable).toContain('access_technology');
    const rules = Object.values(require('../src/middleware/schemas/ipPools')).filter((s) => s && s.access_technology);
    expect(rules).toHaveLength(2);
    for (const schema of rules) expect(schema.access_technology.enum).toEqual(['wisp', 'ftth', 'both']);
  });

  test('a new PPPoE account and a later IPv6 line both ask for the contract\'s technology', () => {
    const src = read('src', 'services', 'subscriberProvisioningService.js');
    expect(src.match(/await findActivePool\(runner, \{/g)).toHaveLength(3);
    expect(src.match(/technology: await contractTechnology\(runner, contract\)|const technology = await contractTechnology\(runner, contract\)/g)).toHaveLength(2);
    expect(src).not.toMatch(/findActivePool\(runner, \{ ipVersion: '[46]', organizationId \}\)/);
  });

  test('the pool form offers the choice', () => {
    expect(read('frontend', 'src', 'pages', 'IpPoolList.tsx')).toMatch(/body\.access_technology = form\.access_technology \|\| 'both';/);
  });
});
