'use strict';
// =============================================================================
// Routers' TR-069 messages are checked before GenieACS sees them
// =============================================================================
// GenieACS asks nobody for a login, so these checks are all that stands
// between the internet and every customer's router.
// =============================================================================

const http = require('node:http');
const request = require('supertest');
const express = require('express');

jest.mock('../src/config/database', () => ({ query: jest.fn(), close: jest.fn() }));
jest.mock('../src/services/cwmpSessionService', () => ({ handleInform: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/cpeSessionLogService', () => ({ logSessionEvent: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/cpeDiagnosticsService', () => ({ handleDiagnosticsComplete: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/cpeInventoryService', () => ({ tryAutoLinkSubscriber: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/routerAcsLoginService', () => ({
  organizationFor: jest.fn(async (user, pass) => (user === 'acs-one' && pass === 'right' ? 1 : null)),
}));
jest.mock('../src/services/genieAcsTaskService', () => ({
  settle: jest.fn().mockResolvedValue(undefined),
  submitQueued: jest.fn().mockResolvedValue(0),
  onDownloadResponse: jest.fn().mockResolvedValue(undefined),
  onTransferComplete: jest.fn().mockResolvedValue(undefined),
  downloadTarget: jest.fn(async (_cpe, name) => (name === 'vigabss-download-7' ? { url: 'https://files.example.com/a?x=1&y=2', fileSize: 99 } : null)),
  wakeSoon: jest.fn(),
}));

const db = require('../src/config/database');
const config = require('../src/config');
const acsService = require('../src/services/acsService');
const taskService = require('../src/services/genieAcsTaskService');
const proxy = require('../src/services/genieAcsProxyService');

const app = express();
app.post('/acs/cwmp', express.raw({ type: acsService.isCwmpBody }), proxy.handleCwmpRequest);

const inform = (serial = 'SN1', oui = '00AABB') => `<soap:Envelope><soap:Body><cwmp:Inform>
  <DeviceId><Manufacturer>Acme</Manufacturer><OUI>${oui}</OUI><ProductClass>R-1</ProductClass><SerialNumber>${serial}</SerialNumber></DeviceId>
  <Event></Event><ParameterList></ParameterList></cwmp:Inform></soap:Body></soap:Envelope>`;
const send = (body, { login = null, cookie = null } = {}) => {
  let r = request(app).post('/acs/cwmp').set('Content-Type', 'text/xml');
  if (login) r = r.auth(...login);
  if (cookie) r = r.set('Cookie', cookie);
  return r.send(body);
};

let genie;
let received;
let reply;
let devices;
beforeAll(async () => {
  genie = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks).toString() });
      res.writeHead(reply.status, reply.headers);
      res.end(reply.body);
    });
  });
  await new Promise(r => genie.listen(0, '127.0.0.1', r));
  config.acs.genieCwmpUrl = `http://127.0.0.1:${genie.address().port}/`;
});
afterAll(() => new Promise(r => genie.close(r)));

beforeEach(() => {
  jest.clearAllMocks();
  acsService.resetAutoRegistrations();
  received = [];
  reply = { status: 200, headers: { 'Set-Cookie': 'session=abcdef0123456789', 'Content-Type': 'text/xml' }, body: '<ok/>' };
  devices = [{ id: 5, organization_id: 1, serial_number: 'SN1', oui: '00AABB' }, { id: 6, organization_id: 2, serial_number: 'SN2', oui: '00AABB' }];
  db.query.mockImplementation(async (sql, params) => {
    if (sql.includes('serial_number = ? AND oui = ?')) return [devices.filter(d => d.serial_number === params[0] && d.oui === params[1])];
    if (sql.includes('oui IS NULL')) return [devices.filter(d => d.serial_number === params[0] && !d.oui && d.organization_id === params[1])];
    if (/SELECT \* FROM cpe_devices WHERE id/.test(sql)) return [devices.filter(d => d.id === params[0])];
    return [{ affectedRows: 1 }];
  });
});

test.each([['no login', null], ['a wrong password', ['acs-one', 'wrong']]])('an Inform with %s is refused and GenieACS never sees it', async (_n, login) => {
  const res = await send(inform(), { login });
  expect(res.status).toBe(401);
  expect(res.headers['www-authenticate']).toMatch(/^Basic /);
  expect(received).toHaveLength(0);
});

test('a router with the right login is passed on, without the login, and its session continues by cookie', async () => {
  const res = await send(inform(), { login: ['acs-one', 'right'] });
  expect(res.status).toBe(200);
  expect(res.headers['set-cookie']).toEqual(['session=abcdef0123456789']);
  expect(received[0].body).toContain('SN1');
  expect(received[0].headers.authorization).toBeUndefined();
  expect(received[0].headers.forwarded).toMatch(/^for="/);
  expect(taskService.submitQueued).toHaveBeenCalledTimes(1);

  reply = { status: 204, headers: {}, body: '' };
  expect((await send('', { cookie: 'session=abcdef0123456789' })).status).toBe(204);
  expect(received).toHaveLength(2);
});

test('a router cannot check in as another organization\'s', async () => {
  const res = await send(inform('SN2'), { login: ['acs-one', 'right'] });
  expect(res.status).toBe(403);
  expect(received).toHaveLength(0);
});

test('a session cookie does not stand in for the login of a new Inform', async () => {
  await send(inform(), { login: ['acs-one', 'right'] });
  expect((await send(inform('SN2'), { cookie: 'session=abcdef0123456789' })).status).toBe(401);
  expect(received).toHaveLength(1);
});

test('outside a session nothing reaches GenieACS', async () => {
  expect((await send('')).status).toBe(204);
  expect((await send('<soap:Envelope><soap:Body><cwmp:TransferComplete/></soap:Body></soap:Envelope>', { cookie: 'session=ffffffffffffffff' })).status).toBe(401);
  expect(received).toHaveLength(0);
});

test('an Inform hidden behind another message is refused', async () => {
  const hidden = `<soap:Envelope><soap:Body><cwmp:Fault></cwmp:Fault></soap:Body><x>${inform()}</x></soap:Envelope>`;
  expect((await send(hidden, { login: ['acs-one', 'right'] })).status).toBe(400);
  expect(received).toHaveLength(0);
});

test('a unit received into stock without an OUI is recognised by its serial, in its own organization only', async () => {
  devices = [{ id: 8, organization_id: 1, serial_number: 'SN8', oui: null }, { id: 9, organization_id: 2, serial_number: 'SN9', oui: null }];
  expect((await proxy.resolveDevice({ serialNumber: 'SN8', oui: '00AABB' }, 1, 'ip')).cpe.id).toBe(8);
  await proxy.resolveDevice({ serialNumber: 'SN9', oui: '00AABB' }, 1, 'ip').catch(() => {});
  expect(db.query.mock.calls.some(([sql]) => /INSERT INTO `cpe_devices`/.test(sql))).toBe(true);
});

test('the real firmware address replaces the placeholder GenieACS sends', async () => {
  reply.body = '<Download><URL>http://vigabss.invalid/vigabss-download-7</URL><FileSize>0</FileSize></Download>';
  const res = await send(inform(), { login: ['acs-one', 'right'] }).buffer(true).parse((r, cb) => { let d = ''; r.on('data', c => { d += c; }); r.on('end', () => cb(null, d)); });
  expect(res.body).toBe('<Download><URL>https://files.example.com/a?x=1&amp;y=2</URL><FileSize>99</FileSize></Download>');
});

test('when GenieACS is down the router is told to come back', async () => {
  const url = config.acs.genieCwmpUrl;
  config.acs.genieCwmpUrl = 'http://127.0.0.1:1/';
  const res = await send(inform(), { login: ['acs-one', 'right'] });
  config.acs.genieCwmpUrl = url;
  expect(res.status).toBe(503);
  expect(res.headers['retry-after']).toBe('60');
});
