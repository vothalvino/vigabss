'use strict';
// =============================================================================
// The three IPv6 pools of a site, made from its /44
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/models/IpPool', () => ({ create: jest.fn(), delete: jest.fn() }));

const db = require('../src/config/database');
const IpPool = require('../src/models/IpPool');
const svc = require('../src/services/sitePoolPlanService');

beforeEach(() => {
  jest.resetAllMocks();
  IpPool.delete.mockResolvedValue(true);
});

describe('planSitePools', () => {
  test('cuts a /44 into business, home wireless and home fibre, each one block', () => {
    expect(svc.planSitePools('2001:db8:1000::/44').map((p) => [p.key, p.network, p.service_type, p.access_technology, p.default_prefix_len, p.clients])).toEqual([
      ['business', '2001:db8:1002::/47', 'business', 'both', 56, 512],
      ['home_wisp', '2001:db8:1004::/46', 'residential', 'wisp', 56, 1024],
      ['home_ftth', '2001:db8:1008::/45', 'residential', 'ftth', 56, 2048],
    ]);
  });

  test('works for any site of any region', () => {
    expect(svc.planSitePools('2001:db8:dab0::/44').map((p) => p.network))
      .toEqual(['2001:db8:dab2::/47', '2001:db8:dab4::/46', '2001:db8:dab8::/45']);
  });

  test.each(['', '10.0.0.0/24', '2001:db8:1000::/48', '2001:db8:1000::', 'nonsense/44', '2001:db8:1000::/44/1'])(
    'refuses %p', (network) => {
      expect(() => svc.planSitePools(network)).toThrow(/must be an IPv6 \/44/);
    });

  test('a block that does not start on a /44 is refused, with the one that does', () => {
    expect(() => svc.planSitePools('2001:db8:1003::/44')).toThrow(/did you mean 2001:db8:1000::\/44/);
  });
});

describe('createSitePools', () => {
  const sites = [[{ id: 4, name: 'North tower' }]];

  test('creates the three pools at the site, in the caller\'s organization', async () => {
    db.query.mockImplementation(async (sql) => (/FROM sites/.test(sql) ? sites : [[]]));
    IpPool.create.mockImplementation(async (row) => ({ id: IpPool.create.mock.calls.length, ...row }));
    const out = await svc.createSitePools({ orgId: 3, siteId: 4, network: '2001:db8:1000::/44' });
    expect(out).toHaveLength(3);
    expect(db.query.mock.calls[0][1]).toEqual([4, 3]);
    expect(out.map((p) => p.name)).toEqual(['North tower — Business IPv6', 'North tower — Home wireless IPv6', 'North tower — Home fibre IPv6']);
    for (const p of out) expect(p).toMatchObject({ organization_id: 3, site_id: 4, ip_version: '6', default_prefix_len: 56, status: 'active' });
  });

  test('a site of another organization is not found', async () => {
    db.query.mockResolvedValue([[]]);
    await expect(svc.createSitePools({ orgId: 3, siteId: 4, network: '2001:db8:1000::/44' })).rejects.toMatchObject({ status: 404 });
    expect(IpPool.create).not.toHaveBeenCalled();
  });

  test('nothing is created when one block overlaps an existing pool', async () => {
    db.query.mockImplementation(async (sql) => (/FROM sites/.test(sql)
      ? sites
      : [[{ id: 9, name: 'Old', ip_version: '6', network: '2001:db8:1008::/48' }]]));
    await expect(svc.createSitePools({ orgId: 3, siteId: 4, network: '2001:db8:1000::/44' }))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('Old') });
    expect(IpPool.create).not.toHaveBeenCalled();
  });

  test('if a pool fails to save, the ones already made are taken back', async () => {
    db.query.mockImplementation(async (sql) => (/FROM sites/.test(sql) ? sites : [[]]));
    IpPool.create.mockResolvedValueOnce({ id: 21 }).mockRejectedValueOnce(new Error('db down'));
    await expect(svc.createSitePools({ orgId: 3, siteId: 4, network: '2001:db8:1000::/44' })).rejects.toThrow('db down');
    expect(IpPool.delete).toHaveBeenCalledWith(21, 3);
  });

  test('the route asks for the create permission and is listed before the id routes', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'routes', 'ipPools.js'), 'utf8');
    expect(src).toMatch(/router\.post\('\/site-plan', requirePermission\('ip_pools\.create'\), validate\(sitePlan\)/);
    expect(src.indexOf("'/site-plan'")).toBeLessThan(src.indexOf("router.get('/:id'"));
  });
});
