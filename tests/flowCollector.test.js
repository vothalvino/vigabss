'use strict';
// =============================================================================
// Connection to the VigaFLOW record collector
// =============================================================================

const fs = require('fs');
const path = require('path');

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  withPrimaryContext: jest.fn(fn => fn()),
}));
jest.mock('../src/utils/encryption', () => ({
  encrypt: jest.fn(v => `enc(${v})`),
  decrypt: jest.fn(v => String(v).replace(/^enc\((.*)\)$/, '$1')),
}));

const db = require('../src/config/database');
const svc = require('../src/services/flowCollectorService');

const KEY = 'k'.repeat(40);
const WG = `${'A'.repeat(43)}=`;
const rows = (extra = {}) => Object.entries({
  flow_collector_url: 'http://10.254.0.1:8480', flow_collector_api_key: `enc(${KEY})`,
  flow_collector_router_endpoint: 'flow.example.net', flow_collector_tunnel_address: '10.254.0.1', ...extra,
}).map(([setting_key, setting_value]) => ({ setting_key, setting_value }));

const stored = (extra) => db.query.mockImplementation(async (sql) => (/^SELECT/.test(sql) ? [rows(extra)] : [{ affectedRows: 1 }]));
const answer = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

beforeEach(() => { jest.clearAllMocks(); stored(); });

describe('the settings', () => {
  test('the key is never in what the screen gets', async () => {
    const view = await svc.getView();
    expect(view).toEqual({ url: 'http://10.254.0.1:8480', has_api_key: true, router_endpoint: 'flow.example.net', tunnel_address: '10.254.0.1', ipfix_port: 4739, configured: true, linked: false });
    expect(JSON.stringify(view)).not.toContain(KEY);
  });

  test('nothing set is not configured', async () => {
    db.query.mockResolvedValue([[]]);
    expect(await svc.getView()).toMatchObject({ url: '', has_api_key: false, configured: false });
  });

  test('the key is stored encrypted, and only the fields sent are written', async () => {
    const result = await svc.save({ api_key: KEY, url: 'https://flow.internal:8480/' });
    expect(result.changed.sort()).toEqual(['api_key', 'url']);
    const writes = db.query.mock.calls.filter(([sql]) => /^INSERT/.test(sql)).map(([, params]) => params);
    expect(writes).toEqual(expect.arrayContaining([['flow_collector_api_key', `enc(${KEY})`], ['flow_collector_url', 'https://flow.internal:8480']]));
    expect(writes).toHaveLength(2);
  });

  test.each([
    [{ url: 'ftp://x' }, /url must be an http or https address/],
    [{ url: 'http://user:pw@host' }, /no user/],
    [{ url: 'not a url' }, /url must be an address/],
    [{ api_key: 'short' }, /at least 32/],
    [{ router_endpoint: 'bad host!' }, /host name or an IP/],
    [{ tunnel_address: '2001:db8::1' }, /IPv4/],
    [{ ipfix_port: '70000' }, /port between/],
    [{ url: 'http://a\nb' }, /one short line/],
  ])('refuses %j', async (input, message) => {
    await expect(svc.save(input)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(message) });
    expect(db.query.mock.calls.some(([sql]) => /^INSERT/.test(sql))).toBe(false);
  });
});

describe('talking to the collector', () => {
  test('sends the key and reads the state', async () => {
    const fetchImpl = jest.fn(async (url) => answer(200, url.endsWith('/v1/health') ? { version: '0.0.1', storage: [{ source: 'core1', hours: 3, bytes: 900, lostRecords: 2 }] }
      : url.endsWith('/v1/sources') ? { sources: [{ name: 'core1', address: '10.254.0.5' }], unknown: [] }
        : { enabled: true, public_key: WG, listen_port: 51900 }));
    const state = await svc.status({ fetchImpl });
    expect(state).toMatchObject({ ok: true, version: '0.0.1', sources: [{ name: 'core1' }], wireguard: { enabled: true, public_key: WG, listen_port: 51900 } });
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(url.startsWith('http://10.254.0.1:8480/v1/')).toBe(true);
      expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
      expect(init.redirect).toBe('error');
    }
  });

  test('a collector that is down, or refuses the key, is the answer and not a crash', async () => {
    expect(await svc.status({ fetchImpl: jest.fn().mockRejectedValue(new Error('ECONNREFUSED 10.254.0.1')) }))
      .toEqual({ ok: false, code: 'FLOW_COLLECTOR_UNREACHABLE', error: 'The collector did not answer' });
    expect(await svc.status({ fetchImpl: jest.fn().mockResolvedValue(answer(401, { error: 'Unauthorized' })) }))
      .toMatchObject({ ok: false, code: 'FLOW_COLLECTOR_KEY_REFUSED' });
  });

  test('with no connection set, nothing is sent', async () => {
    db.query.mockResolvedValue([[]]);
    const fetchImpl = jest.fn();
    await expect(svc.call('GET', '/v1/health', { fetchImpl })).rejects.toMatchObject({ statusCode: 409 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  test('the list of routers is checked before it is sent', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(200, { sources: [], unknown: [] }));
    await expect(svc.setSources([{ name: 'a b', address: '10.254.0.5' }], { fetchImpl })).rejects.toMatchObject({ statusCode: 422 });
    await expect(svc.setSources([{ name: 'a', address: 'x' }], { fetchImpl })).rejects.toMatchObject({ statusCode: 422 });
    await expect(svc.setSources([{ name: 'a', address: '10.254.0.5', public_key: 'nope' }], { fetchImpl })).rejects.toMatchObject({ statusCode: 422 });
    expect(fetchImpl).not.toHaveBeenCalled();
    await svc.setSources([{ name: 'core1', address: '10.254.0.5', public_key: WG, extra: 'dropped' }], { fetchImpl });
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual([{ name: 'core1', address: '10.254.0.5', public_key: WG }]);
  });

  test('the collector\'s own reason for refusing is passed on', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(422, { error: 'Each source needs its own name and address' }));
    await expect(svc.setSources([], { fetchImpl })).rejects.toMatchObject({ statusCode: 422, message: 'Each source needs its own name and address' });
  });

  test('a lookup asks with the instant in ISO form', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer(200, { found: false }));
    await svc.lookup({ publicIp: '203.0.113.2', port: 3500, at: Date.UTC(2027, 2, 15, 10, 30), protocol: 6 }, { fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe('http://10.254.0.1:8480/v1/lookup?public_ip=203.0.113.2&port=3500&at=2027-03-15T10%3A30%3A00.000Z&protocol=6');
  });
});

describe('the RouterOS 7 commands', () => {
  const collector = { view: { router_endpoint: 'flow.example.net', tunnel_address: '10.254.0.1', ipfix_port: 4739 }, wireguard: { public_key: WG, listen_port: 51900 } };

  test('make the tunnel, send NAT events through it, and print the router\'s key', () => {
    const lines = svc.routerOsScript({ address: '10.254.0.5' }, collector).trim().split('\n');
    expect(lines).toEqual(expect.arrayContaining([
      `/interface wireguard peers add interface=vigaflow public-key="${WG}" endpoint-address=flow.example.net endpoint-port=51900 allowed-address=10.254.0.1/32 persistent-keepalive=25s comment="vigaflow"`,
      '/ip address add address=10.254.0.5/32 network=10.254.0.1 interface=vigaflow comment="vigaflow"',
      '/ip traffic-flow ipfix set nat-events=yes',
      '/ip traffic-flow target add dst-address=10.254.0.1 port=4739 version=ipfix src-address=10.254.0.5',
    ]));
    expect(lines.at(-1)).toBe(':put [/interface wireguard get vigaflow public-key]');
  });

  test.each([
    [{ address: 'x; /system reset-configuration' }, collector, /as IPv4/],
    [{ address: '10.254.0.1' }, collector, /its own address/],
    [{ address: '10.254.0.5' }, { ...collector, view: { ...collector.view, router_endpoint: '' } }, /Set the address routers connect to/],
    [{ address: '10.254.0.5' }, { ...collector, wireguard: { enabled: false } }, /not running the routers' tunnel/],
    [{ address: '10.254.0.5' }, { ...collector, wireguard: { public_key: 'x" ; /quit', listen_port: 1 } }, /not running the routers' tunnel/],
  ])('refuses %j', (router, state, message) => {
    expect(() => svc.routerOsScript(router, state)).toThrow(message);
  });
});

describe('connecting a router through its API', () => {
  const ROUTER_KEY = `${'R'.repeat(43)}=`;
  const collector = (sources = []) => {
    const calls = [];
    const fetchImpl = jest.fn(async (url, init) => {
      calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
      return answer(200, url.endsWith('/v1/health') ? { version: '0.0.1', storage: [] }
        : url.endsWith('/v1/sources') ? { sources, unknown: [] }
          : { enabled: true, public_key: WG, listen_port: 51900 });
    });
    return { fetchImpl, calls };
  };
  const nas = { id: 4, name: 'Core Router 1', api_username: 'api', ip_address: '192.0.2.10' };

  test('sets the router up, reads its key and adds it to the list with a free address', async () => {
    const { fetchImpl, calls } = collector([{ name: 'core0', address: '10.254.0.2', public_key: WG }]);
    const push = jest.fn(async () => ({ publicKey: ROUTER_KEY }));
    const added = await svc.connectRouter(nas, {}, { push, opts: { fetchImpl } });
    expect(added).toEqual({ name: 'Core-Router-1', address: '10.254.0.3' });
    expect(push).toHaveBeenCalledWith({
      tag: 'vigaflow', collectorPublicKey: WG, endpointAddress: 'flow.example.net', endpointPort: 51900,
      collectorAddress: '10.254.0.1', routerAddress: '10.254.0.3', ipfixPort: 4739,
    });
    const put = calls.find(c => c.method === 'PUT');
    expect(put.url).toBe('http://10.254.0.1:8480/v1/sources');
    expect(put.body).toEqual([
      { name: 'core0', address: '10.254.0.2', public_key: WG },
      { name: 'Core-Router-1', address: '10.254.0.3', public_key: ROUTER_KEY },
    ]);
  });

  test('done again for the same router, it keeps its name and address', async () => {
    const { fetchImpl, calls } = collector([{ name: 'Core-Router-1', address: '10.254.0.9', public_key: WG }]);
    const push = jest.fn(async () => ({ publicKey: ROUTER_KEY }));
    expect(await svc.connectRouter(nas, {}, { push, opts: { fetchImpl } })).toEqual({ name: 'Core-Router-1', address: '10.254.0.9' });
    expect(calls.find(c => c.method === 'PUT').body).toEqual([{ name: 'Core-Router-1', address: '10.254.0.9', public_key: ROUTER_KEY }]);
  });

  test('nothing is changed on the router when it cannot be added', async () => {
    const push = jest.fn(async () => ({ publicKey: ROUTER_KEY }));
    const taken = collector([{ name: 'core0', address: '10.254.0.2' }]);
    await expect(svc.connectRouter(nas, { address: '10.254.0.2' }, { push, opts: taken })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/already has the address/) });
    await expect(svc.connectRouter(nas, { address: '10.254.0.1' }, { push, opts: collector() })).rejects.toMatchObject({ statusCode: 422 });
    await expect(svc.connectRouter(nas, { address: '10.9.0.7' }, { push, opts: collector() })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/same range/) });
    await expect(svc.connectRouter({ ...nas, api_username: null }, {}, { push, opts: collector() })).rejects.toMatchObject({ statusCode: 422, code: 'ROUTER_NOT_MANAGED' });
    const down = { fetchImpl: jest.fn(async () => { throw new Error('refused'); }) };
    await expect(svc.connectRouter(nas, {}, { push, opts: down })).rejects.toMatchObject({ statusCode: 502 });
    expect(push).not.toHaveBeenCalled();
  });

  test('a router that gives no public key is not added', async () => {
    const { fetchImpl, calls } = collector();
    await expect(svc.connectRouter(nas, {}, { push: async () => ({ publicKey: '' }), opts: { fetchImpl } }))
      .rejects.toMatchObject({ statusCode: 502, code: 'ROUTER_NO_PUBLIC_KEY' });
    expect(calls.some(c => c.method === 'PUT')).toBe(false);
  });

  test('the next free address skips the collector and the routers already there', () => {
    expect(svc.nextRouterAddress('10.254.0.1', [])).toBe('10.254.0.2');
    expect(svc.nextRouterAddress('10.254.0.1', ['10.254.0.2', '10.254.0.3'])).toBe('10.254.0.4');
    const full = Array.from({ length: 254 }, (_, i) => `10.254.0.${i + 1}`);
    expect(svc.nextRouterAddress('10.254.0.1', full)).toBe('10.254.1.1');
  });

  test('only active routers with API access are offered', async () => {
    db.query.mockResolvedValueOnce([[{ id: 4, name: 'Core', ip_address: '192.0.2.10' }]]);
    expect(await svc.manageableRouters()).toEqual([{ id: 4, name: 'Core', ip_address: '192.0.2.10' }]);
    const sql = db.query.mock.calls[0][0];
    expect(sql).toMatch(/deleted_at IS NULL/);
    expect(sql).toMatch(/status = 'active'/);
    expect(sql).toMatch(/api_username IS NOT NULL AND api_username <> ''/);
    expect(sql).not.toMatch(/api_password|secret/);
  });
});

describe('the RouterOS API calls for the collector', () => {
  const ros = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'routerosService.js'), 'utf8');
  const fn = ros.slice(ros.indexOf('async function flowExportUpsert'), ros.indexOf('function connFromParams'));

  test('do what the downloaded commands do, in the same order', () => {
    const order = ['/interface/wireguard/add', '/interface/wireguard/peers/add', '/ip/address/add',
      "'/ip/traffic-flow/set', '=enabled=yes'", "'/ip/traffic-flow/ipfix/set', '=nat-events=yes'",
      '/ip/traffic-flow/target/add', "'/interface/wireguard/print'"].map(needle => fn.indexOf(needle));
    expect(order.every(at => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(fn).toContain("'=version=ipfix'");
    expect(fn).toContain("'=persistent-keepalive=25s'");
  });

  test('the router makes its own key: none is sent, only the public half is read', () => {
    expect(fn).not.toMatch(/private-key/);
    expect(fn).toMatch(/\['public-key'\]/);
  });
});

describe('the routes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'flowCollector.js'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'app.js'), 'utf8');

  test('are for the install operator, behind the admin address list', () => {
    expect(src).toMatch(/router\.use\(authenticate\);\n\nrouter\.use\(async \(req, res, next\) => \{\n\s+try \{\n\s+if \(await isInstallOperator\(req\)\) return next\(\);/);
    expect(app).toContain("v1.use('/flow-collector', ...adminIpAllowlist, flowCollectorRoutes);");
  });

  test('connecting a router answers a router fault without saying what listens where', () => {
    const route = src.slice(src.indexOf("router.post('/routers/connect'"));
    expect(route).toContain('Nas.findByIdOrFail(id, Nas.UNSCOPED)');
    expect(route).toContain("code: 'ROUTER_UNREACHABLE', message: 'The router could not be reached on its management address.'");
    expect(route).toContain('connected through its API');
  });

  test('the audit entry names fields, never values', () => {
    expect(src).toContain('`Record collector settings changed: ${result.changed.join(\', \')}`');
  });
});

describe('setting up a new collector', () => {
  const HUB_KEY = `${'H'.repeat(43)}=`;
  const NEW_KEY = `${'N'.repeat(43)}=`;
  const hub = { serverEnabled: true, serverEndpoint: 'bss.example.net', serverPublicKey: HUB_KEY, serverListenPort: 51820 };
  const wgWith = () => ({
    serverTunnelIp: () => '10.255.0.1',
    allocateTunnelIp: jest.fn(async () => '10.255.0.9'),
    generateKeypair: () => ({ privateKey: `${'P'.repeat(43)}=`, publicKey: NEW_KEY }),
    syncPeer: jest.fn(async () => ({ applied: true })),
    removePeer: jest.fn(async () => ({ applied: true })),
  });
  const writes = () => Object.fromEntries(db.query.mock.calls.filter(([sql]) => /^INSERT/.test(sql)).map(([, params]) => params));
  const decode = code => JSON.parse(Buffer.from(code, 'base64url').toString('utf8'));

  test('gives it a place on the hub and points the connection at it', async () => {
    db.query.mockImplementation(async sql => (/^SELECT/.test(sql) ? [[]] : [{ affectedRows: 1 }]));
    const wg = wgWith();
    const { code } = await svc.createSetupCode({ wg, wireguard: hub });

    expect(wg.syncPeer).toHaveBeenCalledWith({ publicKey: NEW_KEY, tunnelIp: '10.255.0.9' });
    expect(wg.removePeer).not.toHaveBeenCalled();
    const stored = writes();
    expect(stored).toMatchObject({
      flow_collector_link_public_key: NEW_KEY, flow_collector_link_address: '10.255.0.9',
      flow_collector_url: 'http://10.255.0.9:8480', flow_collector_tunnel_address: '10.254.0.1',
    });
    const sent = decode(code);
    expect(sent).toEqual({
      v: 1, api_key: expect.stringMatching(/^[A-Za-z0-9_-]{48}$/), private_key: `${'P'.repeat(43)}=`,
      link_address: '10.255.0.9', hub_address: '10.255.0.1', hub_public_key: HUB_KEY,
      hub_endpoint: 'bss.example.net', hub_port: 51820,
      tunnel_address: '10.254.0.1', listen_port: 51820, ipfix_port: 4739, api_port: 8480,
    });
    // The API key is stored encrypted; the private key is stored nowhere.
    expect(stored.flow_collector_api_key).toBe(`enc(${sent.api_key})`);
    expect(JSON.stringify(stored)).not.toContain('PPPP');
  });

  test('a new code cuts off the collector set up before and keeps its address', async () => {
    stored({ flow_collector_link_public_key: WG, flow_collector_link_address: '10.255.0.4', flow_collector_ipfix_port: '2055' });
    const wg = wgWith();
    const sent = decode((await svc.createSetupCode({ wg, wireguard: hub })).code);
    expect(wg.removePeer).toHaveBeenCalledWith({ publicKey: WG, subnets: ['10.255.0.4/32'] });
    expect(wg.allocateTunnelIp).not.toHaveBeenCalled();
    expect(sent).toMatchObject({ link_address: '10.255.0.4', ipfix_port: 2055 });
    expect(sent.api_key).not.toBe(KEY);
  });

  test.each([
    ['the hub is off', { ...hub, serverEnabled: false }],
    ['the hub has no address', { ...hub, serverEndpoint: '' }],
    ['the hub has no key yet', { ...hub, serverPublicKey: '' }],
  ])('is refused while %s', async (_name, wireguard) => {
    const wg = wgWith();
    await expect(svc.createSetupCode({ wg, wireguard })).rejects.toMatchObject({ statusCode: 409, code: 'FLOW_COLLECTOR_HUB_OFF' });
    expect(wg.syncPeer).not.toHaveBeenCalled();
    expect(db.query.mock.calls.filter(([sql]) => /^INSERT/.test(sql))).toHaveLength(0);
  });

  test('is refused when the routers\' tunnel would sit on the hub\'s range', async () => {
    stored({ flow_collector_tunnel_address: '10.255.7.1' });
    await expect(svc.createSetupCode({ wg: wgWith(), wireguard: hub })).rejects.toMatchObject({ statusCode: 422 });
  });

  test('the place on the hub cannot be set through the settings form', async () => {
    const result = await svc.save({ link_public_key: NEW_KEY, link_address: '10.255.0.200', router_endpoint: 'flow.example.net' });
    expect(result.changed).toEqual(['router_endpoint']);
  });

  test('after a restart the peer is put back from the stored settings', async () => {
    stored({ flow_collector_link_public_key: WG, flow_collector_link_address: '10.255.0.4' });
    const wg = wgWith();
    expect(await svc.rehydrateLink({ wg })).toEqual({ applied: true });
    expect(wg.syncPeer).toHaveBeenCalledWith({ publicKey: WG, tunnelIp: '10.255.0.4' });
    stored();
    expect(await svc.rehydrateLink({ wg: wgWith() })).toEqual({ applied: false });
  });

  test('the hub never gives the collector\'s address to a router', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'wireguardServerService.js'), 'utf8');
    const body = source.slice(source.indexOf('async function allocateTunnelIp'), source.indexOf('async function syncPeer'));
    expect(body).toMatch(/UNION ALL\s+SELECT setting_value FROM settings WHERE setting_key = 'flow_collector_link_address'/);
  });

  test('the route answers once, uncached, and audits without the code', () => {
    const route = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'flowCollector.js'), 'utf8');
    const body = route.slice(route.indexOf("router.post('/setup-code'"), route.indexOf("router.get('/routeros'"));
    expect(body).toMatch(/Cache-Control', 'no-store'/);
    expect(body).toMatch(/audit\(req, 'Record collector setup code created/);
    expect(body).not.toMatch(/audit\(req, [^)]*code\b[^']*\$\{/);
  });
});
