// =============================================================================
// What a standby server runs: the link's local end, the report, the status page
// =============================================================================

jest.mock('../src/services/standbyService', () => ({ authenticateLink: jest.fn() }));
jest.mock('../src/utils/logger', () => {
  const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn(() => mock) };
  return mock;
});

const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const standbyService = require('../src/services/standbyService');
const { StandbyLinkServer } = require('../src/services/standbyLink');
const { createLinkListener, linkUrl } = require('../src/standby/linkClient');
const { readReplicationStatus } = require('../src/standby/replicationStatus');
const { readSettings, reportOnce, createHttpServer } = require('../src/standby/server');

const TOKEN = 't'.repeat(43);
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => server.close(resolve));

describe('linkUrl', () => {
  test('turns the main server address into its link address and drops anything else', () => {
    expect(linkUrl('https://isp.example.com')).toBe('wss://isp.example.com/ws/standby');
    expect(linkUrl('https://isp.example.com/some/path?x=1#y')).toBe('wss://isp.example.com/ws/standby');
    expect(() => linkUrl('ftp://isp.example.com')).toThrow(/https/);
  });
});

describe('the two ends of the link together', () => {
  let database; let main; let link; let listener; let localPort; let databaseSockets;

  beforeEach(async () => {
    jest.resetAllMocks();
    standbyService.authenticateLink.mockImplementation(async (token) => (token === TOKEN ? { id: 7, name: 's' } : null));
    databaseSockets = [];
    database = net.createServer((socket) => {
      databaseSockets.push(socket);
      socket.on('data', (chunk) => socket.write(`main:${chunk}`));
      socket.on('error', () => {});
    });
    const dbPort = await listen(database);
    main = http.createServer((_req, res) => res.end('ok'));
    const mainPort = await listen(main);
    link = new StandbyLinkServer();
    link.attach(main, { host: '127.0.0.1', port: dbPort });
    listener = createLinkListener({ mainUrl: `http://127.0.0.1:${mainPort}`, token: TOKEN });
    localPort = await listen(listener);
  });

  afterEach(async () => {
    await close(listener);
    await link.close();
    for (const socket of databaseSockets) socket.destroy();
    await close(database);
    await close(main);
  });

  const exchange = (port, text) => new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1', () => socket.write(text));
    socket.once('data', (data) => { socket.destroy(); resolve(data.toString()); });
    socket.once('error', reject);
    socket.once('close', () => resolve(null));
  });

  test('a connection to the local port reaches the main database and its answer comes back', async () => {
    expect(await exchange(localPort, 'hello')).toBe('main:hello');
    expect(standbyService.authenticateLink).toHaveBeenCalledWith(TOKEN);
  });

  test('with a token the main server refuses, the local connection is closed and nothing reaches the database', async () => {
    const refused = createLinkListener({ mainUrl: `http://127.0.0.1:${main.address().port}`, token: 'u'.repeat(43) });
    const port = await listen(refused);
    expect(await exchange(port, 'hello')).toBeNull();
    expect(databaseSockets).toHaveLength(0);
    await close(refused);
  });
});

describe('readReplicationStatus', () => {
  const run = (row) => readReplicationStatus(async () => [row ? [row] : []]);

  test('reads the four facts', async () => {
    expect(await run({ Replica_IO_Running: 'Yes', Replica_SQL_Running: 'Yes', Seconds_Behind_Source: 3, Last_IO_Error: '', Last_SQL_Error: '' }))
      .toEqual({ configured: true, io_running: true, sql_running: true, seconds_behind: 3, last_error: null });
  });

  test('"Connecting" is not running, and only the first line of an error is kept', async () => {
    const out = await run({ Replica_IO_Running: 'Connecting', Replica_SQL_Running: 'Yes', Seconds_Behind_Source: null, Last_IO_Error: 'Error 2003: cannot connect\nrow data here', Last_SQL_Error: '' });
    expect(out).toMatchObject({ io_running: false, seconds_behind: null, last_error: 'Error 2003: cannot connect' });
  });

  test('a database that follows nothing says so', async () => {
    expect(await run(null)).toMatchObject({ configured: false, io_running: false, sql_running: false });
  });
});

describe('readSettings', () => {
  const env = { STANDBY_MAIN_URL: 'https://isp.example.com/', STANDBY_LINK_TOKEN: TOKEN };
  test('needs the main server address and the link token', () => {
    expect(readSettings(env)).toMatchObject({ mainUrl: 'https://isp.example.com', token: TOKEN, port: 3000, linkPort: 3307 });
    expect(() => readSettings({ ...env, STANDBY_MAIN_URL: 'isp.example.com' })).toThrow(/STANDBY_MAIN_URL/);
    expect(() => readSettings({ ...env, STANDBY_LINK_TOKEN: '' })).toThrow(/STANDBY_LINK_TOKEN/);
  });

  test('knows its own address, to tell the main server where its page is', () => {
    expect(readSettings({ ...env, APP_URL: 'https://standby.example.com/' }).ownUrl).toBe('https://standby.example.com');
    expect(readSettings({ ...env, DOMAIN: 'standby.example.com' }).ownUrl).toBe('https://standby.example.com');
    expect(readSettings({ ...env, APP_URL: 'http://standby.example.com' }).ownUrl).toBeNull();
    expect(readSettings(env).ownUrl).toBeNull();
  });
});

describe('reportOnce', () => {
  const settings = { mainUrl: 'https://isp.example.com', token: TOKEN, ownUrl: 'https://standby.example.com' };
  const following = async () => [[{ Replica_IO_Running: 'Yes', Replica_SQL_Running: 'Yes', Seconds_Behind_Source: 0 }]];

  test('sends the state with the token in the header and records that the main server took it', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ data: { main_version: '9.9.9' } }) });
    const backup = { last_backup_at: '2026-01-02T03:04:05.000Z', last_backup_bytes: 2048, last_backup_error: null };
    const state = await reportOnce({ settings, query: following, backup, fetchImpl });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://isp.example.com/api/v1/standby-link/report');
    expect(url).not.toContain(TOKEN);
    expect(options.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(options.body)).toMatchObject({ io_running: true, sql_running: true, seconds_behind: 0, ...backup, own_url: 'https://standby.example.com' });
    expect(state).toMatchObject({ following: true, main_accepted_report: true, main_answer: 200, main_version: '9.9.9' });
    expect(JSON.stringify(state)).not.toContain(TOKEN);
  });

  test('a revoked standby learns it from the 401', async () => {
    const state = await reportOnce({ settings, query: following, fetchImpl: jest.fn().mockResolvedValue({ status: 401, ok: false }) });
    expect(state).toMatchObject({ main_accepted_report: false, main_answer: 401 });
  });

  test('an unreachable main server and an unreadable database are states, not crashes', async () => {
    const state = await reportOnce({
      settings,
      query: async () => { throw Object.assign(new Error('nope'), { code: 'ECONNREFUSED' }); },
      fetchImpl: jest.fn().mockRejectedValue(new Error('network')),
    });
    expect(state).toMatchObject({ following: false, main_answer: 'unreachable' });
    expect(state.last_error).toMatch(/ECONNREFUSED/);
  });
});

describe('the standby web server', () => {
  let server; let port;
  const get = (pathname, method = 'GET') => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });

  beforeAll(async () => {
    server = createHttpServer(() => ({ configured: true, following: true, seconds_behind: 2, main_url: 'https://isp.example.com', version: '1.2.3', last_error: null }));
    port = await listen(server);
  });
  afterAll(() => close(server));

  test.each(['/health', '/health/live', '/health/ready', '/healthz'])('%s answers 200 so deploys and health checks pass', async (p) => {
    const res = await get(p);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).mode).toBe('standby');
    expect(res.body).not.toMatch(/version/);
  });

  test('serves the state as JSON and the status page for any other address', async () => {
    // Not signed in: one fact, and nothing that names the installation.
    const anonymous = (await get('/api/v1/standby/status')).body;
    expect(JSON.parse(anonymous).data).toEqual({ signed_in: false, configured: true, current: true, promotion: null });
    expect(anonymous).not.toMatch(/isp\.example\.com|seconds_behind|version|last_error/);
    for (const p of ['/', '/login', '/clients/5']) {
      const res = await get(p);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/text\/html/);
      expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
    }
  });

  test('the application API answers 503 and nothing accepts a change', async () => {
    expect((await get('/api/v1/clients')).status).toBe(503);
    expect((await get('/api/v1/auth/login', 'POST')).status).toBe(405);
  });

  test('the page loads no script or style from anywhere else, and has all three languages', () => {
    const dir = path.join(__dirname, '..', 'src', 'standby', 'public');
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<script>|style=/);
    const js = fs.readFileSync(path.join(dir, 'standby.js'), 'utf8');
    for (const lang of ['en:', 'es:', 'pt:']) expect(js).toContain(lang);
  });
});

test('server.js starts the standby program instead of the application when STANDBY_MODE=1', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  const guard = source.indexOf("process.env.STANDBY_MODE === '1'");
  expect(guard).toBeGreaterThan(-1);
  // Before the application is loaded.
  expect(guard).toBeLessThan(source.indexOf("require('./app')"));
});

describe('what the standby page shows', () => {
  const { publicState } = require('../src/standby/server');
  const full = { configured: true, following: true, seconds_behind: 3, main_url: 'https://isp.example.com', version: '1.2.3', last_error: 'boom', last_backup_bytes: 5 };

  test('anyone sees only whether the copy is up to date', () => {
    expect(publicState(full, { requested: false, requested_at: null, error: 'why it failed' }))
      .toEqual({ signed_in: false, configured: true, current: true, promotion: { requested: false, requested_at: null } });
    expect(publicState({ ...full, seconds_behind: 61 }, null).current).toBe(false);
    expect(publicState({ ...full, following: false }, null).current).toBe(false);
    expect(publicState({ ...full, seconds_behind: null }, null).current).toBe(false);
    expect(publicState({}, null)).toEqual({ signed_in: false, configured: false, current: false, promotion: null });
  });

  test('the signed-in install operator gets the whole state; a wrong token does not', async () => {
    const promotion = { status: () => ({ requested: false, requested_at: null, error: null }), signedIn: (token) => token === 'good-token-good-token-good' };
    const server = createHttpServer(() => full, promotion);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/v1/standby/status`;
    try {
      const signedIn = await (await fetch(url, { headers: { Authorization: 'Bearer good-token-good-token-good' } })).json();
      expect(signedIn.data).toMatchObject({ signed_in: true, main_url: 'https://isp.example.com', seconds_behind: 3, version: '1.2.3' });
      const wrong = await (await fetch(url, { headers: { Authorization: 'Bearer nope' } })).text();
      expect(JSON.parse(wrong).data.signed_in).toBe(false);
      expect(wrong).not.toMatch(/isp\.example\.com|1\.2\.3|boom/);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
