'use strict';

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  withPrimaryContext: jest.fn(callback => callback()),
  withTenantContext: jest.fn((_organizationId, callback) => callback()),
}));

jest.mock('../src/utils/logger', () => {
  const logger = {
    info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(),
    child: jest.fn(() => logger),
  };
  return logger;
});

const db = require('../src/config/database');
const resolver = require('../src/services/tenantDeviceResolverService');

function activeDevice(row) {
  return {
    organization_status: 'active',
    organization_deleted_at: null,
    ...row,
  };
}

describe('tenantDeviceResolverService', () => {
  const realNow = Date.now;
  beforeEach(() => {
    jest.clearAllMocks();
    resolver.invalidateDeviceRoutingCache();
    Date.now = jest.fn(() => 1_000);
    db.withPrimaryContext.mockImplementation(callback => callback());
    db.withTenantContext.mockImplementation(async (_organizationId, callback) => callback());
  });

  afterAll(() => { Date.now = realNow; });

  // Answers the resolver's four queries from plain rows.
  function install({ devices = [], assigned = null, isolated = [] }) {
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM devices d')) return [sql.includes('d.ip_address_bin =') ? devices.map(activeDevice) : []];
      if (sql.includes('FROM snmp_trap_source_networks n')) return [assigned ? [{ organization_id: assigned }] : []];
      if (sql.includes('FROM organization_database_configs odc')) return [isolated.map(organization_id => ({ organization_id }))];
      throw new Error(`Unexpected SQL: ${sql}`);
    });
  }
  const router = (id, organization_id, extra = {}) => ({
    id, organization_id, name: `Router ${id}`, ip_address: '10.0.0.1', ...extra,
  });
  const carries = community => device => device.snmp_community === community;

  describe('several organizations', () => {
    test('a device only one organization has is resolved, whatever other organizations exist', async () => {
      install({ devices: [router(1, 10)] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toMatchObject({ device: { id: 1, organization_id: 10 } });
    });

    test('the same address in two organizations goes to the one whose credential the trap carries', async () => {
      install({ devices: [router(1, 10, { snmp_community: 'first' }), router(2, 11, { snmp_community: 'second' })] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('first') }))
        .resolves.toMatchObject({ device: { id: 1, organization_id: 10 }, ambiguous: false });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('second') }))
        .resolves.toMatchObject({ device: { id: 2, organization_id: 11 }, ambiguous: false });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('neither') }))
        .resolves.toMatchObject({ device: null, reason: 'source_credential_mismatch' });
    });

    test('the same address and the same credential is never guessed', async () => {
      install({ devices: [router(1, 10, { snmp_community: 'public' }), router(2, 11, { snmp_community: 'public' })] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('public') }))
        .resolves.toMatchObject({ device: null, ambiguous: true, reason: 'ambiguous_source_ip' });
      await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toMatchObject({ device: null, ambiguous: true });
    });

    test('the install operator\'s network list settles it', async () => {
      const devices = [router(1, 10, { snmp_community: 'public' }), router(2, 11, { snmp_community: 'public' })];
      install({ devices, assigned: 11 });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('public') }))
        .resolves.toMatchObject({ device: { id: 2, organization_id: 11 } });
      install({ devices: [devices[0]], assigned: 11 });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('public') }))
        .resolves.toMatchObject({ device: null, reason: 'source_network_of_other_organization' });
    });

    test('two live devices of the accepted organization stay ambiguous', async () => {
      install({ devices: [router(1, 10, { snmp_community: 'a' }), router(2, 10, { snmp_community: 'b' }), router(3, 11, { snmp_community: 'c' })] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('a') })).resolves.toMatchObject({ device: null, ambiguous: true });
      await expect(resolver.resolveDeviceByIp('10.0.0.1', { accepts: carries('c') })).resolves.toMatchObject({ device: { id: 3 } });
    });

    test('a suspended or deleted organization\'s copy of the address does not get in the way', async () => {
      install({ devices: [
        router(1, 10),
        router(2, 11, { organization_status: 'suspended' }),
        router(3, 12, { organization_deleted_at: '2026-01-01' }),
        router(4, 13, { device_deleted_at: '2026-01-01' }),
      ] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toMatchObject({ device: { id: 1 } });
    });

    test('an authenticated trap stays its device\'s when another organization adds the address later', async () => {
      install({ devices: [router(1, 10, { snmp_community: 'public' }), router(2, 11, { snmp_community: 'public' })] });
      const expected = { deviceId: 1, organizationId: 10 };
      await expect(resolver.lockSharedDeviceByIp('10.0.0.1', db.query, { expected })).resolves.toMatchObject({ device: { id: 1 } });
      await expect(resolver.lockSharedDeviceByIp('10.0.0.1', db.query, { expected: { deviceId: 9, organizationId: 10 } }))
        .resolves.toMatchObject({ device: null });
      install({ devices: [router(1, 10), router(2, 11)], assigned: 11 });
      await expect(resolver.lockSharedDeviceByIp('10.0.0.1', db.query, { expected })).resolves.toMatchObject({ device: null });
    });
  });

  describe('an organization with its own database', () => {
    test('its stale rows are never attributed', async () => {
      install({ devices: [router(1, 22)], isolated: [22] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toEqual({
        device: null, matches: 1, ambiguous: false, incomplete: true, reason: 'isolated_tenant_attribution_unsupported',
      });
      expect(db.withTenantContext).not.toHaveBeenCalled();
    });

    test('it does not stop another organization\'s traps', async () => {
      install({ devices: [router(1, 22), router(2, 10)], isolated: [22] });
      await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toMatchObject({ device: { id: 2, organization_id: 10 } });
    });
  });

  test('rechecks a previously unique IP so a direct-write duplicate immediately fails closed', async () => {
    let primaryScan = 0;
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM devices d')) {
        primaryScan += 1;
        if (primaryScan <= 2) {
          return [[activeDevice({
            id: 1, organization_id: 10, name: 'First router', ip_address: '10.0.0.1',
          })]];
        }
        return [[
          { id: 1, organization_id: 10, name: 'First router', ip_address: '10.0.0.1' },
          { id: 2, organization_id: 10, name: 'Direct-write duplicate', ip_address: '10.0.0.1' },
        ]];
      }
      if (sql.includes('FROM organization_database_configs odc')) return [[]];
      if (sql.includes('FROM snmp_trap_source_networks n')) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toMatchObject({
      device: { id: 1, organization_id: 10 },
      matches: 1,
      ambiguous: false,
      reason: null,
    });

    // Simulates a write from another replica/process: no local invalidation hook.
    await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toEqual({
      device: null,
      matches: 2,
      ambiguous: true,
      incomplete: false,
      reason: 'ambiguous_source_ip',
    });
    expect(primaryScan).toBe(4);
  });

  test('never attributes a unique device owned by a suspended or deleted organization', async () => {
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM devices d')) {
        expect(sql).toMatch(/LEFT JOIN organizations o ON o\.id = d\.organization_id/);
        expect(sql).not.toMatch(/o\.status = 'active'|o\.deleted_at IS NULL/);
        return [[{
          id: 66,
          organization_id: 12,
          name: 'Suspended owner router',
          ip_address: '10.0.0.66',
          organization_status: 'suspended',
          organization_deleted_at: null,
        }]];
      }
      if (sql.includes('FROM organization_database_configs odc')) return [[]];
      if (sql.includes('FROM snmp_trap_source_networks n')) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(resolver.resolveDeviceByIp('10.0.0.66')).resolves.toEqual({
      device: null,
      matches: 1,
      ambiguous: false,
      incomplete: false,
      reason: 'source_owner_inactive',
    });
  });

  test('uses canonical IPv6 keys for equivalent stored and received spellings', async () => {
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM devices d')) {
        return [[activeDevice({
          id: 6,
          organization_id: 10,
          name: 'IPv6 router',
          ip_address: '2001:0db8:0000:0000:0000:0000:0000:0001',
        })]];
      }
      if (sql.includes('FROM organization_database_configs odc')) return [[]];
      if (sql.includes('FROM snmp_trap_source_networks n')) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(resolver.resolveDeviceByIp('2001:db8::1')).resolves.toMatchObject({
      device: { id: 6, organization_id: 10 },
      matches: 1,
      ambiguous: false,
      incomplete: false,
      reason: null,
    });
  });

  test('never shares or reuses an in-flight positive lookup after a device mutation', async () => {
    let releaseFirstScan;
    let deviceScan = 0;
    db.query.mockImplementation((sql) => {
      if (sql.includes('FROM devices d')) {
        deviceScan += 1;
        if (deviceScan === 1) {
          return new Promise(resolve => {
            releaseFirstScan = () => resolve([[activeDevice({
              id: 1,
              organization_id: 10,
              name: 'Stale router',
              ip_address: '10.0.0.1',
            })]]);
          });
        }
        return Promise.resolve([[
          {
            id: 1,
            organization_id: 10,
            name: 'Original router',
            ip_address: '10.0.0.1',
          },
          {
            id: 2,
            organization_id: 10,
            name: 'Direct-write duplicate',
            ip_address: '10.0.0.1',
          },
        ]]);
      }
      if (sql.includes('FROM organization_database_configs odc')) return Promise.resolve([[]]);
      if (sql.includes('FROM snmp_trap_source_networks n')) return Promise.resolve([[]]);
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    const inFlightLookup = resolver.resolveDeviceByIp('10.0.0.1');
    await new Promise(resolve => global.setImmediate(resolve));
    expect(releaseFirstScan).toEqual(expect.any(Function));

    // A concurrent trap must perform its own authoritative scan instead of
    // joining or consuming the first lookup as a positive cache entry.
    await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toEqual({
      device: null,
      matches: 2,
      ambiguous: true,
      incomplete: false,
      reason: 'ambiguous_source_ip',
    });

    releaseFirstScan();
    await expect(inFlightLookup).resolves.toEqual({
      device: null,
      matches: 2,
      ambiguous: true,
      incomplete: false,
      reason: 'ambiguous_source_ip',
    });

    // Completing the older lookup must not publish it for later traps.
    await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toEqual({
      device: null,
      matches: 2,
      ambiguous: true,
      incomplete: false,
      reason: 'ambiguous_source_ip',
    });
    expect(deviceScan).toBe(6);
  });

  test('fails closed instead of using a stale unique mapping after any refresh failure', async () => {
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM devices d')) {
        return [[activeDevice({
          id: 1, organization_id: 10, name: 'Router', ip_address: '10.0.0.1',
        })]];
      }
      if (sql.includes('FROM organization_database_configs odc')) return [[]];
      if (sql.includes('FROM snmp_trap_source_networks n')) return [[]];
      throw new Error(`Unexpected SQL: ${sql}`);
    });

    await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toMatchObject({
      device: { id: 1, organization_id: 10 },
      ambiguous: false,
      incomplete: false,
    });

    Date.now = jest.fn(() => 120_000);
    db.query.mockRejectedValue(new Error('isolated database unavailable'));

    await expect(resolver.resolveDeviceByIp('10.0.0.1')).resolves.toEqual({
      device: null,
      ambiguous: false,
      matches: 0,
      incomplete: true,
      reason: 'source_attribution_unavailable',
    });
  });

  test('locks both isolation mode and exact canonical IP during final transaction confirmation', async () => {
    const lockedColumns = [];
    const exec = jest.fn(async (sql, params = []) => {
      if (sql.includes('FROM devices d')) {
        const column = sql.match(/d\.(ip_address_bin|ipv6_address_bin) = INET6_ATON\(\?\)/)?.[1];
        expect(column).toBeDefined();
        lockedColumns.push(column);
        expect(sql).toMatch(/FOR UPDATE\s*$/);
        expect(params).toEqual(['2001:db8::1']);
        return column === 'ip_address_bin' ? [[activeDevice({
          id: 8, organization_id: 10, name: 'Locked router',
          ip_address: '2001:0db8:0:0:0:0:0:1',
        })]] : [[]];
      }
      if (sql.includes('FROM organization_database_configs odc')) {
        expect(sql).toMatch(/FOR UPDATE\s*$/);
        return [[]];
      }
      if (sql.includes('FROM snmp_trap_source_networks n')) {
        expect(sql).toMatch(/FOR SHARE\s*$/);
        expect(params).toEqual(['2001:db8::1']);
        return [[]];
      }
      throw new Error(`Unexpected locking SQL: ${sql}`);
    });

    await expect(resolver.lockSharedDeviceByIp('2001:db8::1', exec)).resolves.toEqual({
      device: {
        id: 8,
        organization_id: 10,
        name: 'Locked router',
        ip_address: '2001:db8::1',
        database_scope: 'primary',
      },
      matches: 1,
      ambiguous: false,
      incomplete: false,
      reason: null,
    });
    expect(lockedColumns).toEqual(['ip_address_bin', 'ipv6_address_bin']);
  });

  test('final transaction confirmation fails closed when a duplicate appears after initial lookup', async () => {
    const exec = jest.fn(async (sql) => {
      if (sql.includes('FROM devices d')) {
        return [[
          { id: 1, organization_id: 10, name: 'Original', ip_address: '10.0.0.1' },
          { id: 2, organization_id: 10, name: 'Concurrent duplicate', ip_address: '10.0.0.1' },
        ]];
      }
      if (sql.includes('FROM organization_database_configs odc')) return [[]];
      if (sql.includes('FROM snmp_trap_source_networks n')) return [[]];
      throw new Error(`Unexpected locking SQL: ${sql}`);
    });

    await expect(resolver.lockSharedDeviceByIp('10.0.0.1', exec)).resolves.toEqual({
      device: null,
      matches: 2,
      ambiguous: true,
      incomplete: false,
      reason: 'ambiguous_source_ip',
    });
  });
});
