// =============================================================================
// GET /work-orders — the filters field mode uses: assigned_to (an id or "me")
// and open=true, plus the client's contact columns a technician needs on site.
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

const TOKEN = jwt.sign(
  { sub: 7, email: 'tech@example.com', role: 'admin', orgId: 42 },
  config.jwt.secret,
  { expiresIn: '1h' },
);
const USER_ROW = [[{ id: 7, email: 'tech@example.com', role: 'admin', status: 'active', organization_id: 42 }]];
const isList = (s) => typeof s === 'string' && /FROM work_orders wo/.test(s) && /ORDER BY/.test(s);
const isCount = (s) => typeof s === 'string' && /COUNT\(\*\) AS total FROM work_orders wo/.test(s);

function mockDb() {
  db.query.mockImplementation((sql) => {
    if (isList(sql)) return Promise.resolve([[{ id: 5, title: 'Install', client_phone: '555' }], []]);
    if (isCount(sql)) return Promise.resolve([[{ total: 1 }], []]);
    return Promise.resolve(USER_ROW);
  });
}
const listCall = () => db.query.mock.calls.find((c) => isList(c[0]));
const get = (query) => request(app).get(`/api/v1/work-orders${query}`).set('Authorization', `Bearer ${TOKEN}`);

beforeEach(() => { jest.clearAllMocks(); mockDb(); });

describe('GET /work-orders — field mode filters', () => {
  test('assigned_to=me is the caller', async () => {
    const res = await get('?assigned_to=me');
    expect(res.status).toBe(200);
    const [sql, params] = listCall();
    expect(sql).toMatch(/wo\.assigned_to = \?/);
    expect(params).toEqual([42, 7]);
  });

  test('assigned_to takes a user id', async () => {
    await get('?assigned_to=31');
    expect(listCall()[1]).toEqual([42, 31]);
  });

  test('refuses an assignee that is neither "me" nor an id', async () => {
    const res = await get('?assigned_to=1%20OR%201=1');
    expect(res.status).toBe(422);
    expect(listCall()).toBeUndefined();
  });

  test('open=true leaves out completed and cancelled orders, in the count too', async () => {
    await get('?assigned_to=me&open=true');
    const open = /wo\.status IN \('pending', 'assigned', 'in_progress'\)/;
    expect(listCall()[0]).toMatch(open);
    expect(db.query.mock.calls.find((c) => isCount(c[0]))[0]).toMatch(open);
  });

  test('without the filters the query is not narrowed', async () => {
    await get('');
    const [sql, params] = listCall();
    expect(sql).not.toMatch(/wo\.assigned_to = \?/);
    expect(sql).not.toMatch(/wo\.status IN/);
    expect(params).toEqual([42]);
  });

  test('returns where the visit is and whom to call, from the same organization', async () => {
    await get('');
    const sql = listCall()[0];
    expect(sql).toMatch(/c\.phone AS client_phone, c\.address AS client_address/);
    expect(sql).toMatch(/LEFT JOIN clients c ON c\.id = wo\.client_id AND c\.organization_id = wo\.organization_id/);
  });
});

describe('PATCH /work-orders/:id — when the work began and ended', () => {
  const isUpdate = (s) => typeof s === 'string' && /UPDATE work_orders SET/.test(s);
  const isSnapshot = (s) => typeof s === 'string' && /SELECT \* FROM work_orders WHERE id = \?/.test(s);
  const patch = (before, body) => {
    db.query.mockImplementation((sql) => {
      if (isUpdate(sql)) return Promise.resolve([{ affectedRows: 1 }]);
      if (isSnapshot(sql)) return Promise.resolve([[{ id: 10, work_type: 'repair', started_at: null, ...before }]]);
      if (/work_orders/.test(sql)) return Promise.resolve([[]]);
      return Promise.resolve(USER_ROW);
    });
    return request(app).patch('/api/v1/work-orders/10').set('Authorization', `Bearer ${TOKEN}`).send(body);
  };
  const updateSql = () => db.query.mock.calls.find((c) => isUpdate(c[0]))[0];

  test('starting stamps started_at', async () => {
    const res = await patch({ status: 'assigned' }, { status: 'in_progress' });
    expect(res.status).toBe(200);
    expect(updateSql()).toMatch(/status = \?, started_at = NOW\(\) WHERE/);
  });

  test('completing stamps completed_at and keeps the note', async () => {
    await patch({ status: 'in_progress', started_at: '2026-01-01 10:00:00' }, { status: 'completed', notes: 'done' });
    expect(updateSql()).toMatch(/status = \?, notes = \?, completed_at = NOW\(\) WHERE/);
    expect(updateSql()).not.toMatch(/started_at/);
  });

  test('a time stated in the request is kept', async () => {
    await patch({ status: 'assigned' }, { status: 'in_progress', started_at: '2026-01-01T10:00:00Z' });
    expect(updateSql()).not.toMatch(/NOW\(\)/);
  });

  test('a change that is not a start or a finish stamps nothing', async () => {
    await patch({ status: 'in_progress', started_at: '2026-01-01 10:00:00' }, { notes: 'still here' });
    expect(updateSql()).not.toMatch(/NOW\(\)/);
  });
});
