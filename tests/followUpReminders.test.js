// =============================================================================
// VigaBSS 5.0 — Follow-up reminders route tests (ticket_id filter)
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const app = require('../src/app');

function adminToken() {
  return jwt.sign(
    { sub: 1, email: 'admin@example.com', role: 'admin', orgId: 1 },
    config.jwt.secret,
    { expiresIn: '1h' },
  );
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('GET /follow-up-reminders', () => {
  test('filters by ticket_id', async () => {
    db.query
      .mockResolvedValueOnce([[{ id: 1, email: 'admin@example.com', role: 'admin', status: 'active', organization_id: 1 }]]) // auth
      .mockResolvedValueOnce([[{ id: 7, title: 'Call back', status: 'pending', ticket_id: 99, client_id: 3 }]])              // rows
      .mockResolvedValueOnce([[{ total: 1 }]]);                                                                              // count

    const res = await request(app)
      .get('/api/v1/follow-up-reminders?ticket_id=99')
      .set('Authorization', `Bearer ${adminToken()}`);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);

    // The rows query must have been filtered by ticket_id with the value bound.
    const rowsCall = db.query.mock.calls.find(
      c => /follow_up_reminders/.test(c[0]) && /r\.ticket_id = \?/.test(c[0]),
    );
    expect(rowsCall).toBeTruthy();
    expect(rowsCall[1]).toContain('99');
  });
});

describe('the list names each reminder\'s ticket', () => {
  const rows = () => [
    { id: 7, title: 'Call back', status: 'pending', ticket_id: 99, client_id: 3, ticket_subject: 'No signal', ticket_category: 'technical' },
    { id: 8, title: 'Payment promise', status: 'pending', ticket_id: 98, client_id: 3, ticket_subject: 'Wrong charge', ticket_category: 'billing' },
    { id: 9, title: 'Sales call', status: 'pending', ticket_id: null, client_id: 3, ticket_subject: null, ticket_category: null },
  ];
  const User = require('../src/models/User');
  afterEach(() => jest.restoreAllMocks());

  // A support agent holding exactly the listed permissions.
  function listAs(allowed) {
    jest.spyOn(User, 'getPermissions').mockResolvedValue(['follow_ups.view', ...allowed]);
    const token = jwt.sign({ sub: 2, email: 'agent@example.com', role: 'support', orgId: 1 }, config.jwt.secret, { expiresIn: '1h' });
    db.query.mockImplementation((sql) => {
      const text = String(sql);
      if (/FROM follow_up_reminders r/.test(text)) return Promise.resolve(/COUNT\(\*\)/.test(text) ? [[{ total: 3 }]] : [rows()]);
      return Promise.resolve([[{ id: 2, email: 'agent@example.com', role: 'support', status: 'active', organization_id: 1 }]]);
    });
    return request(app).get('/api/v1/follow-up-reminders').set('Authorization', `Bearer ${token}`);
  }

  test('reads the subject inside the reminder\'s organization', async () => {
    const res = await listAs(['tickets.view', 'tickets.view_billing']);
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.ticket_subject)).toEqual(['No signal', 'Wrong charge', null]);
    expect(res.body.data[0]).not.toHaveProperty('ticket_category');
    const [sql] = db.query.mock.calls.find(([s]) => typeof s === 'string' && s.includes('LEFT JOIN tickets t'));
    expect(sql).toMatch(/t\.organization_id <=> r\.organization_id/);
  });

  test('hides a billing ticket\'s subject from someone who may not see billing tickets', async () => {
    const res = await listAs(['tickets.view']);
    expect(res.body.data.map((r) => r.ticket_subject)).toEqual(['No signal', null, null]);
  });

  test('gives the number only to someone who may not read tickets', async () => {
    const res = await listAs([]);
    expect(res.body.data.map((r) => [r.ticket_id, r.ticket_subject])).toEqual([[99, null], [98, null], [null, null]]);
  });
});
