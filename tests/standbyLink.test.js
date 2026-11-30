// =============================================================================
// The standby link: one WebSocket is one connection to the database
// =============================================================================

jest.mock('../src/services/standbyService', () => ({ authenticateLink: jest.fn() }));
jest.mock('../src/utils/logger', () => {
  const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn(() => mock) };
  return mock;
});

const http = require('http');
const net = require('net');
const WebSocket = require('ws');
const standbyService = require('../src/services/standbyService');
const { StandbyLinkServer, STANDBY_WS_PATH, MAX_LINKS_PER_STANDBY } = require('../src/services/standbyLink');

const TOKEN = 't'.repeat(43);
let httpServer; let database; let link; let port; let databaseSockets;

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const open = (headers = { Authorization: `Bearer ${TOKEN}` }, path = STANDBY_WS_PATH) => new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
  ws.once('open', () => resolve(ws));
  ws.once('unexpected-response', (_req, res) => reject(Object.assign(new Error('refused'), { status: res.statusCode })));
  ws.once('error', reject);
});
const nextMessage = (ws) => new Promise((resolve) => ws.once('message', (data) => resolve(Buffer.from(data))));
const closed = (ws) => new Promise((resolve) => ws.once('close', (code) => resolve(code)));

beforeEach(async () => {
  jest.resetAllMocks();
  standbyService.authenticateLink.mockImplementation(async (token) => (token === TOKEN ? { id: 7, name: 's' } : null));
  databaseSockets = [];
  // Stands in for the database: greets, then echoes in upper case.
  database = net.createServer((socket) => {
    databaseSockets.push(socket);
    socket.write('hello');
    socket.on('data', (chunk) => socket.write(chunk.toString().toUpperCase()));
    socket.on('error', () => {});
  });
  const dbPort = await listen(database);
  httpServer = http.createServer((_req, res) => res.end('ok'));
  port = await listen(httpServer);
  link = new StandbyLinkServer();
  link.attach(httpServer, { host: '127.0.0.1', port: dbPort });
});

afterEach(async () => {
  await link.close();
  for (const socket of databaseSockets) socket.destroy();
  await new Promise((resolve) => database.close(resolve));
  await new Promise((resolve) => httpServer.close(resolve));
});

test('bytes pass through unchanged in both directions', async () => {
  const ws = await open();
  expect((await nextMessage(ws)).toString()).toBe('hello');
  ws.send(Buffer.from('select 1'));
  expect((await nextMessage(ws)).toString()).toBe('SELECT 1');
  expect(link.openLinks(7)).toBe(1);
  ws.close();
  await closed(ws);
});

test.each([
  ['no token', {}],
  ['an unknown token', { Authorization: `Bearer ${'u'.repeat(43)}` }],
  ['a token in another scheme', { Authorization: `Basic ${TOKEN}` }],
])('%s is refused before any database connection is made', async (_name, headers) => {
  await expect(open(headers)).rejects.toMatchObject({ status: 401 });
  expect(databaseSockets).toHaveLength(0);
});

test('the destination is fixed: nothing in the request chooses it', async () => {
  const ws = await open({ Authorization: `Bearer ${TOKEN}`, 'X-Target': 'evil.example:22' }, `${STANDBY_WS_PATH}?host=evil.example&port=22`);
  expect((await nextMessage(ws)).toString()).toBe('hello');
  ws.close();
  await closed(ws);
});

test('revoking closes the open links of that standby', async () => {
  const ws = await open();
  await nextMessage(ws);
  const code = closed(ws);
  link.closeLinksOf(7);
  expect(await code).toBe(1008);
  await new Promise((resolve) => setImmediate(resolve));
  expect(link.openLinks(7)).toBe(0);
});

test('when the database closes the connection, the link closes too', async () => {
  const ws = await open();
  await nextMessage(ws);
  const code = closed(ws);
  databaseSockets[0].destroy();
  await code;
  expect(link.openLinks(7)).toBe(0);
});

test(`one standby holds at most ${MAX_LINKS_PER_STANDBY} links`, async () => {
  const links = [];
  for (let i = 0; i < MAX_LINKS_PER_STANDBY; i += 1) links.push(await open());
  await expect(open()).rejects.toMatchObject({ status: 429 });
  for (const ws of links) ws.terminate();
});
