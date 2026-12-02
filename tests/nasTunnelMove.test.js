// =============================================================================
// A router's RADIUS is moved into its WireGuard tunnel
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/utils/logger', () => {
  const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn(() => mock) };
  return mock;
});
jest.mock('../src/services/routerosService');
jest.mock('../src/utils/encryption', () => ({ decrypt: jest.fn(() => 'api-password'), encrypt: jest.fn() }));
jest.mock('../src/services/wireguardServerService', () => ({
  serverTunnelIp: jest.fn(() => '10.255.0.1'),
  readPeerHandshakes: jest.fn(),
}));
jest.mock('../src/services/tenantNasResolverService', () => ({ invalidateNasRoutingCache: jest.fn() }));

const db = require('../src/config/database');
const config = require('../src/config');
const ros = require('../src/services/routerosService');
const wireguard = require('../src/services/wireguardServerService');
const resolver = require('../src/services/tenantNasResolverService');
const { pointRadiusAt } = require('../src/services/routerProvisioningService');
const move = require('../src/services/nasTunnelMoveService');

const NAS = { id: 5, organization_id: 1, name: 'Tower', access_mode: 'direct', ip_address: '203.0.113.9', secret: 'shared', api_username: 'api', api_password_encrypted: 'x' };
const TUNNEL = { tunnel_address: '10.255.0.7', nas_public_key: 'PUBKEY' };
let client;

beforeEach(() => {
  jest.resetAllMocks();
  config.wireguard.serverEnabled = true;
  wireguard.serverTunnelIp.mockReturnValue('10.255.0.1');
  client = { run: jest.fn().mockResolvedValue([]), close: jest.fn().mockResolvedValue() };
  ros.createClient.mockResolvedValue(client);
  ros.parseAttrs.mockImplementation((words) => Object.fromEntries(words.map((w) => w.slice(1).split(/=(.*)/s).slice(0, 2))));
});

describe('pointRadiusAt', () => {
  test('changes only the address of the client this system wrote, and counts the others', async () => {
    ros.findId.mockResolvedValue('*3');
    client.run.mockResolvedValueOnce([]).mockResolvedValueOnce([
      ['!re', '=.id=*3', '=comment=vigabss-radius', '=address=10.255.0.1'],
      ['!re', '=.id=*4', '=address=198.51.100.1'],
      ['!done'],
    ]);
    const out = await pointRadiusAt(NAS, '10.255.0.1');
    expect(client.run.mock.calls[0][0]).toEqual(['/radius/set', '=.id=*3', '=address=10.255.0.1']);
    expect(out).toEqual({ status: 'updated', otherClients: 1 });
    expect(client.close).toHaveBeenCalled();
  });

  test('a router that was never seeded gets the client added', async () => {
    ros.findId.mockResolvedValue(null);
    const out = await pointRadiusAt(NAS, '10.255.0.1');
    expect(client.run.mock.calls[0][0]).toEqual(['/radius/add', '=service=ppp', '=address=10.255.0.1', '=secret=shared', '=comment=vigabss-radius']);
    expect(out.status).toBe('created');
  });

  test('refuses a name: RouterOS takes only an IP address', async () => {
    await expect(pointRadiusAt(NAS, 'isp.example.com')).rejects.toThrow(/IP address/);
    expect(ros.createClient).not.toHaveBeenCalled();
  });
});

describe('moveToTunnel', () => {
  test('talks to the router over its tunnel, then registers it by its tunnel address', async () => {
    db.query.mockResolvedValueOnce([[TUNNEL]]).mockResolvedValueOnce([{ affectedRows: 1 }]);
    ros.findId.mockResolvedValue('*3');
    const out = await move.moveToTunnel(NAS);

    expect(ros.createClient).toHaveBeenCalledWith(expect.objectContaining({ host: '10.255.0.7' }));
    expect(client.run.mock.calls[0][0]).toContain('=address=10.255.0.1');
    const [sql, params] = db.query.mock.calls[1];
    expect(sql).toMatch(/UPDATE nas SET access_mode = 'nated', ip_address = \? WHERE id = \? AND organization_id <=> \? AND access_mode = 'direct'/);
    expect(params).toEqual(['10.255.0.7', 5, 1]);
    expect(resolver.invalidateNasRoutingCache).toHaveBeenCalled();
    expect(out).toEqual({ ip_address: '10.255.0.7', previous_ip_address: '203.0.113.9', radius_address: '10.255.0.1', pushed: true, other_radius_clients: 0 });
  });

  test('a router that does not answer through the tunnel is left as it was', async () => {
    db.query.mockResolvedValueOnce([[TUNNEL]]);
    ros.createClient.mockRejectedValue(Object.assign(new Error('timeout'), { routerUnreachable: true }));
    await expect(move.moveToTunnel(NAS)).rejects.toMatchObject({ statusCode: 409, code: 'TUNNEL_DOWN' });
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  test('without API access the operator changes the router, and the tunnel must be alive', async () => {
    const manualNas = { ...NAS, api_username: null };
    db.query.mockResolvedValue([[TUNNEL]]);
    await expect(move.moveToTunnel(manualNas)).rejects.toMatchObject({ statusCode: 422, code: 'MANUAL_CHANGE_REQUIRED', message: expect.stringContaining('10.255.0.1') });

    wireguard.readPeerHandshakes.mockResolvedValue({ PUBKEY: { lastHandshakeUnix: Math.floor(Date.now() / 1000) - 3600 } });
    await expect(move.moveToTunnel(manualNas, { manual: true })).rejects.toMatchObject({ code: 'TUNNEL_DOWN' });

    wireguard.readPeerHandshakes.mockResolvedValue({ PUBKEY: { lastHandshakeUnix: Math.floor(Date.now() / 1000) - 20 } });
    db.query.mockReset();
    db.query.mockResolvedValueOnce([[TUNNEL]]).mockResolvedValueOnce([{ affectedRows: 1 }]);
    const out = await move.moveToTunnel(manualNas, { manual: true });
    expect(out).toMatchObject({ ip_address: '10.255.0.7', pushed: false });
    expect(ros.createClient).not.toHaveBeenCalled();
  });

  test.each([
    [{ ...NAS, access_mode: 'nated' }, true, [[TUNNEL]], 'ALREADY_THROUGH_TUNNEL'],
    [NAS, false, [[TUNNEL]], 'WIREGUARD_OFF'],
    [NAS, true, [[]], 'NO_TUNNEL'],
  ])('refuses when it cannot work (%#)', async (nas, hubOn, tunnelRows, code) => {
    config.wireguard.serverEnabled = hubOn;
    db.query.mockResolvedValue(tunnelRows);
    await expect(move.moveToTunnel(nas)).rejects.toMatchObject({ statusCode: 409, code });
    expect(ros.createClient).not.toHaveBeenCalled();
  });

  test('a router changed by someone else meanwhile is reported, not half-moved', async () => {
    db.query.mockResolvedValueOnce([[TUNNEL]]).mockResolvedValueOnce([{ affectedRows: 0 }]);
    ros.findId.mockResolvedValue('*3');
    await expect(move.moveToTunnel(NAS)).rejects.toMatchObject({ statusCode: 409 });
    expect(resolver.invalidateNasRoutingCache).not.toHaveBeenCalled();
  });
});

describe('what the Standby servers page shows', () => {
  test('counts the active routers registered by their own address', async () => {
    db.query.mockResolvedValueOnce([[{ id: 5, name: 'Tower', organization_id: 1 }]]).mockResolvedValueOnce([[{ total: 4 }]]);
    expect(await move.routersOutsideTunnel()).toEqual({ total: 4, outside_tunnel: 1, routers: [{ id: 5, name: 'Tower' }] });
    expect(db.query.mock.calls[0][0]).toMatch(/access_mode = 'direct'/);
  });

  test('the hub address is recognised, and nothing else', () => {
    expect(move.isHubTunnelAddress(' 10.255.0.1 ')).toBe(true);
    expect(move.isHubTunnelAddress('203.0.113.1')).toBe(false);
    expect(move.isHubTunnelAddress(undefined)).toBe(false);
  });
});

describe('moveAllToTunnel', () => {
  const Nas = require('../src/models/Nas');
  const auditLog = require('../src/services/auditLog');
  const rows = [
    { id: 5, name: 'Tower', organization_id: 1 },
    { id: 6, name: 'Hill', organization_id: 1 },
    { id: 7, name: 'Valley', organization_id: 2 },
    { id: 8, name: 'River', organization_id: 2 },
  ];

  test('moves the routers it can change and says why the others were left', async () => {
    jest.spyOn(auditLog, 'log').mockResolvedValue();
    jest.spyOn(Nas, 'findById').mockImplementation(async (id) => ({
      ...NAS, id, organization_id: id < 7 ? 1 : 2, api_username: id === 6 ? null : 'api',
    }));
    ros.findId.mockResolvedValue('*3');
    ros.createClient.mockImplementation(async (conn) => {
      if (JSON.stringify(conn).includes('10.255.0.8')) throw Object.assign(new Error('timeout'), { routerUnreachable: true });
      return client;
    });
    db.query.mockImplementation(async (sql, params = []) => {
      if (/FROM nas n/.test(sql)) return [rows];
      if (/FROM nas_wg_tunnels/.test(sql)) return [params[0] === 7 ? [] : [{ ...TUNNEL, tunnel_address: `10.255.0.${params[0]}` }]];
      if (/^UPDATE nas SET/.test(sql)) return [{ affectedRows: 1 }];
      throw new Error(`unexpected query: ${sql}`);
    });

    const out = await move.moveAllToTunnel({ userId: 4 });
    expect(out.results).toEqual([
      { id: 5, name: 'Tower', outcome: 'moved' },
      { id: 6, name: 'Hill', outcome: 'manual' },
      { id: 7, name: 'Valley', outcome: 'no_tunnel' },
      { id: 8, name: 'River', outcome: 'tunnel_down' },
    ]);
    expect(out).toMatchObject({ moved: 1, left: 3, organizations: [1, 2] });
    expect(auditLog.log).toHaveBeenCalledTimes(1);
    expect(auditLog.log).toHaveBeenCalledWith(expect.objectContaining({ userId: 4, recordId: 5, organizationId: 1 }));
  });

  test('refuses when the WireGuard server is off, before touching any router', async () => {
    config.wireguard.serverEnabled = false;
    await expect(move.moveAllToTunnel()).rejects.toMatchObject({ statusCode: 409, code: 'WIREGUARD_OFF' });
    expect(db.query).not.toHaveBeenCalled();
  });
});
