// =============================================================================
// Standby server routes
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));
jest.mock('../src/models/User');
jest.mock('../src/services/standbyService');
jest.mock('../src/services/standbyDemotion', () => ({ request: jest.fn(), status: jest.fn() }));
jest.mock('../src/services/wireguardServerService', () => ({ exportHubKeys: jest.fn() }));
jest.mock('../src/services/auditLog', () => ({ log: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/utils/logger', () => {
  const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn(() => mock) };
  return mock;
});

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const User = require('../src/models/User');
const db = require('../src/config/database');
const standbyService = require('../src/services/standbyService');
const auditLog = require('../src/services/auditLog');
const app = require('../src/app');

const token = () => jwt.sign(
  { sub: 1, email: 'test@example.com', role: 'admin', orgId: 1 }, config.jwt.secret, { expiresIn: '1h' },
);
function signIn({ operator = 1 } = {}) {
  User.findById.mockResolvedValue({
    id: 1, email: 'test@example.com', status: 'active', role: 'admin', organization_id: 1, is_install_operator: operator,
  });
  db.query.mockImplementation(async (sql) => (
    /is_install_operator/.test(sql) ? [[{ is_install_operator: operator }]] : [[]]
  ));
}

beforeEach(() => {
  jest.resetAllMocks();
  auditLog.log.mockResolvedValue(undefined);
});

describe('the install operator’s list', () => {
  test('needs a signed-in user', async () => {
    expect((await request(app).get('/api/v1/standby-servers')).status).toBe(401);
  });

  test('an organization admin who is not the install operator is refused', async () => {
    signIn({ operator: 0 });
    const res = await request(app).get('/api/v1/standby-servers').set('Authorization', `Bearer ${token()}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INSTALL_OPERATOR_ONLY');
    expect(standbyService.list).not.toHaveBeenCalled();
  });

  test('lists, adds (with the pairing code) and revokes, each change audited', async () => {
    signIn();
    standbyService.list.mockResolvedValue([{ id: 7, name: 'Second site' }]);
    standbyService.create.mockResolvedValue({ standby: { id: 7, name: 'Second site' }, pairing_code: 'vbs1_x', expires_in_minutes: 30 });
    standbyService.revoke.mockResolvedValue(undefined);
    const auth = { Authorization: `Bearer ${token()}` };

    const listed = await request(app).get('/api/v1/standby-servers').set(auth);
    expect(listed.status).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');

    const added = await request(app).post('/api/v1/standby-servers').set(auth).send({ name: 'Second site' });
    expect(added.status).toBe(201);
    expect(added.body.data.pairing_code).toBe('vbs1_x');
    expect(standbyService.create).toHaveBeenCalledWith({ name: 'Second site', userId: 1 });

    const revoked = await request(app).delete('/api/v1/standby-servers/7').set(auth);
    expect(revoked.status).toBe(204);
    expect(standbyService.revoke).toHaveBeenCalledWith(7);

    expect(auditLog.log).toHaveBeenCalledTimes(2);
    // The pairing code is a secret: it must not reach the audit log.
    expect(JSON.stringify(auditLog.log.mock.calls)).not.toContain('vbs1_x');
  });

  test('a non-numeric id is a 404, not a query', async () => {
    signIn();
    const res = await request(app).delete('/api/v1/standby-servers/abc').set('Authorization', `Bearer ${token()}`);
    expect(res.status).toBe(404);
    expect(standbyService.revoke).not.toHaveBeenCalled();
  });
});

describe('what the standby calls', () => {
  test('pair passes the code through and answers without caching', async () => {
    standbyService.pair.mockResolvedValue({ standby_id: 7, link_token: 'tok', database: {}, secrets: {} });
    const res = await request(app).post('/api/v1/standby-link/pair').send({ code: 'vbs1_abc' });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(standbyService.pair).toHaveBeenCalledWith('vbs1_abc', expect.objectContaining({ address: expect.any(String) }));
    expect(JSON.stringify(auditLog.log.mock.calls)).not.toContain('tok');
  });

  test('report needs the link token of a paired standby', async () => {
    standbyService.authenticateLink.mockResolvedValue(null);
    const refused = await request(app).post('/api/v1/standby-link/report')
      .set('Authorization', `Bearer ${'u'.repeat(43)}`).send({ io_running: true });
    expect(refused.status).toBe(401);
    expect(standbyService.report).not.toHaveBeenCalled();

    standbyService.authenticateLink.mockResolvedValue({ id: 7, name: 's' });
    const ok = await request(app).post('/api/v1/standby-link/report')
      .set('Authorization', `Bearer ${'t'.repeat(43)}`).send({ io_running: true, seconds_behind: 3 });
    expect(ok.status).toBe(200);
    expect(ok.body.data.main_version).toBe(require('../package.json').version);
    expect(standbyService.report).toHaveBeenCalledWith(7, { io_running: true, seconds_behind: 3 }, expect.any(Object));
  });

  test('the WireGuard keys go only to a paired standby, sealed to the key it names', async () => {
    const wireguard = require('../src/services/wireguardServerService');
    const recipient = `${'A'.repeat(43)}=`;
    standbyService.authenticateLink.mockResolvedValue(null);
    const refused = await request(app).post('/api/v1/standby-link/wireguard-keys')
      .set('Authorization', `Bearer ${'u'.repeat(43)}`).send({ recipient });
    expect(refused.status).toBe(401);
    expect(wireguard.exportHubKeys).not.toHaveBeenCalled();

    standbyService.authenticateLink.mockResolvedValue({ id: 7, name: 's' });
    const bad = await request(app).post('/api/v1/standby-link/wireguard-keys')
      .set('Authorization', `Bearer ${'t'.repeat(43)}`).send({ recipient: '../etc' });
    expect(bad.status).toBe(422);
    expect(wireguard.exportHubKeys).not.toHaveBeenCalled();

    wireguard.exportHubKeys.mockResolvedValue({ sealed: 'c2VhbGVk', interfaces: ['wg-vigabss'] });
    const ok = await request(app).post('/api/v1/standby-link/wireguard-keys')
      .set('Authorization', `Bearer ${'t'.repeat(43)}`).send({ recipient });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ sealed: 'c2VhbGVk' });
    expect(wireguard.exportHubKeys).toHaveBeenCalledWith(recipient);
  });
});

describe('making this server a standby', () => {
  const demotion = require('../src/services/standbyDemotion');

  test('is for the install operator, passes the caller along and is audited without the code', async () => {
    signIn();
    demotion.request.mockResolvedValue({ requested: true, requested_at: 'now', error: null });
    const res = await request(app).post('/api/v1/standby-servers/become-standby')
      .set('Authorization', `Bearer ${token()}`).send({ code: 'vbs1_secretcode', password: 'pw', confirm: true });
    expect(res.status).toBe(202);
    expect(demotion.request).toHaveBeenCalledWith(expect.objectContaining({ code: 'vbs1_secretcode', password: 'pw', confirm: true, userId: expect.any(Number) }));
    expect(JSON.stringify(auditLog.log.mock.calls)).not.toMatch(/secretcode|"pw"/);
  });

  test('the status can be read', async () => {
    signIn();
    demotion.status.mockReturnValue({ requested: false, requested_at: null, error: 'why' });
    const res = await request(app).get('/api/v1/standby-servers/become-standby').set('Authorization', `Bearer ${token()}`);
    expect(res.status).toBe(200);
    expect(res.body.data.error).toBe('why');
  });
});
