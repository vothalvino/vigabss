// =============================================================================
// GET /work-orders/:id/installation — wiring of the installation status read
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));
jest.mock('../src/services/fieldInstallService', () => ({ status: jest.fn() }));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const fieldInstallService = require('../src/services/fieldInstallService');
const User = require('../src/models/User');
const app = require('../src/app');

const TOKEN = jwt.sign({ sub: 2, email: 'tech@example.com', role: 'technician', orgId: 42 }, config.jwt.secret, { expiresIn: '1h' });
const get = () => request(app).get('/api/v1/work-orders/5/installation').set('Authorization', `Bearer ${TOKEN}`);

beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockResolvedValue([[{ id: 2, email: 'tech@example.com', role: 'technician', status: 'active', organization_id: 42 }]]);
  fieldInstallService.status.mockResolvedValue({ applies: false });
});

test('needs work_orders.view', async () => {
  jest.spyOn(User, 'getPermissions').mockResolvedValue(['clients.view']);
  const res = await get();
  expect(res.status).toBe(403);
  expect(fieldInstallService.status).not.toHaveBeenCalled();
});

test('asks for the caller\'s own organization and answers with the status', async () => {
  jest.spyOn(User, 'getPermissions').mockResolvedValue(['work_orders.view', 'installations.activate']);
  fieldInstallService.status.mockResolvedValue({ applies: true, can: { activate: true } });

  const res = await get();

  expect(res.status).toBe(200);
  expect(res.body.data).toEqual({ applies: true, can: { activate: true } });
  const [id, ctx] = fieldInstallService.status.mock.calls[0];
  expect(id).toBe('5');
  expect(ctx).toMatchObject({ orgId: 42, userId: 2 });
  // `can` answers from the caller's real permissions.
  await expect(ctx.can('installations.activate')).resolves.toBe(true);
  await expect(ctx.can('contracts.update')).resolves.toBe(false);
});
