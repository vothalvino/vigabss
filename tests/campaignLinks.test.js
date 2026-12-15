// =============================================================================
// VigaBSS 5.0 — Chargeback Routes Integration Tests
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

jest.mock('../src/models/User');

jest.mock('../src/utils/logger', () => {
  const mock = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    child: jest.fn(() => mock),
  };
  return mock;
});

jest.mock('../src/services/auditLog', () => ({
  log: jest.fn().mockResolvedValue(undefined),
}));

const request = require('supertest');
const jwt = require('./helpers/staffJwt');
const config = require('../src/config');
const db = require('../src/config/database');
const User = require('../src/models/User');
const app = require('../src/app');


const tokenFor = (role, sub) => jwt.sign({ sub, email: 'test@example.com', role, orgId: 1 }, config.jwt.secret, { expiresIn: '1h' });
const get = (path, token) => request(app).get(path).set('Authorization', `Bearer ${token}`).set('X-Org-Id', '1');

function mockTables(tables) {
  db.query.mockImplementation((sql) => {
    const text = String(sql);
    for (const [pattern, rows] of tables) if (pattern.test(text)) return Promise.resolve([rows]);
    if (/COUNT\(\*\)/.test(text)) return Promise.resolve([[{ total: 1 }]]);
    return Promise.resolve([[]]);
  });
}
const callFor = (pattern) => db.query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params })).find((c) => pattern.test(c.sql));

beforeEach(() => { jest.resetAllMocks(); });

describe('a win-back campaign says how its messages went', () => {
  test('counts over its message campaigns and names the newest, inside the organization', async () => {
    User.findById.mockResolvedValue({ id: 1, email: 'test@example.com', status: 'active', role: 'admin', organization_id: 1 });
    mockTables([
      [/SUM\(sent_count\)/, [{ winback_campaign_id: 4, campaign_id: 31, sent: '12', delivered: '9' }]],
      [/winback_campaigns/, [{ id: 4, organization_id: 1, name: 'Come back', status: 'active' }, { id: 5, organization_id: 1, name: 'Draft', status: 'draft' }]],
    ]);
    const res = await get('/api/v1/winback-campaigns', tokenFor('admin', 1));
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => [r.id, r.delivery_campaign_id, r.delivery_sent, r.delivery_delivered])).toEqual([[4, 31, 12, 9], [5, null, 0, 0]]);
    const sums = callFor(/SUM\(sent_count\)/);
    expect(sums.sql).toMatch(/organization_id <=> \?/);
    expect(sums.sql).toMatch(/deleted_at IS NULL/);
    expect(sums.params).toEqual([1, 4, 5]);
  });
});

describe('a campaign names the win-back campaign it was sent for', () => {
  const campaigns = [{ id: 31, organization_id: 1, name: 'Come back', channel: 'email', status: 'sent', winback_campaign_id: 4 }, { id: 32, organization_id: 1, name: 'Outage notice', channel: 'sms', status: 'sent', winback_campaign_id: null }];
  const tables = () => [[/FROM winback_campaigns/, [{ id: 4, name: 'Come back' }]], [/communication_campaigns/, campaigns.map((c) => ({ ...c }))]];

  test('for someone who may see win-back campaigns', async () => {
    User.findById.mockResolvedValue({ id: 2, email: 'test@example.com', status: 'active', role: 'support', organization_id: 1 });
    User.getPermissions.mockResolvedValue(['campaigns.view', 'winback.view']);
    mockTables(tables());
    const res = await get('/api/v1/communication-campaigns', tokenFor('support', 2));
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.winback_campaign_name)).toEqual(['Come back', null]);
    expect(callFor(/FROM winback_campaigns/).params).toEqual([1, 4]);
  });

  test('and not for someone who may not', async () => {
    User.findById.mockResolvedValue({ id: 3, email: 'test@example.com', status: 'active', role: 'support', organization_id: 1 });
    User.getPermissions.mockResolvedValue(['campaigns.view']);
    mockTables(tables());
    const res = await get('/api/v1/communication-campaigns', tokenFor('support', 3));
    expect(res.status).toBe(200);
    expect(res.body.data[0].winback_campaign_name).toBeUndefined();
    expect(callFor(/FROM winback_campaigns/)).toBeUndefined();
  });
});
