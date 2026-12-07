// Win-back campaigns: the list of clients, and sending through the message queue.
jest.mock('../src/config/database', () => ({ query: jest.fn(), getConnection: jest.fn(), queryReplica: jest.fn() }));
jest.mock('../src/models/WinbackCampaign', () => ({ findByIdOrFail: jest.fn() }));
jest.mock('../src/services/lifecycleService', () => ({ winbackTargets: jest.fn() }));
jest.mock('../src/services/campaignService', () => ({
  MARKETING_CONSENT_SQL: 'EXISTS (consent ?)', NOT_DND_SQL: 'NOT EXISTS (dnd ?)',
  assertUsableTemplate: jest.fn(), dispatchCampaign: jest.fn(),
}));

const db = require('../src/config/database');
const WinbackCampaign = require('../src/models/WinbackCampaign');
const lifecycleService = require('../src/services/lifecycleService');
const campaignService = require('../src/services/campaignService');
const svc = require('../src/services/winbackService');
const fs = require('fs');
const path = require('path');

const campaign = { id: 4, name: 'Vuelve', status: 'draft', target_segment: 'cancelled_90d', message_template_id: 9 };

function answers({ saved = [], channel = 'email', rows = [], contracts = [] } = {}) {
  db.query.mockReset();
  db.query.mockImplementation(async (sql) => {
    if (/FROM message_templates/.test(sql)) return [channel ? [{ channel }] : []];
    if (/FROM winback_campaign_recipients/.test(sql)) return [saved.map(id => ({ client_id: id }))];
    if (/FROM clients c/.test(sql)) return [rows];
    if (/FROM contracts co/.test(sql)) return [contracts];
    throw new Error('unexpected SQL: ' + sql);
  });
  WinbackCampaign.findByIdOrFail.mockResolvedValue(campaign);
}
function connection(answer) {
  const calls = [];
  const conn = {
    beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
    query: jest.fn(async (sql, params) => { calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params }); return answer(sql); }),
  };
  db.getConnection.mockResolvedValue(conn);
  return { conn, calls };
}

beforeEach(() => { jest.clearAllMocks(); });

describe('the list of a campaign', () => {
  it('is the campaign group until a choice is saved', async () => {
    answers({ rows: [{ client_id: 1, name: 'Ana', email: 'a@x.test', phone: null, can_contact: 1, contacted_at: null }] });
    lifecycleService.winbackTargets.mockResolvedValue([{ client_id: 1 }]);
    const out = await svc.recipients(7, 4);
    expect(lifecycleService.winbackTargets).toHaveBeenCalledWith('cancelled_90d', 7, { limit: svc.MAX_RECIPIENTS });
    expect(out).toMatchObject({ saved: false, channel: 'email', counts: { chosen: 1, can_contact: 1, contacted: 0, returned: 0 } });
  });

  it('is exactly the saved clients afterwards, and says who was contacted and who came back', async () => {
    answers({
      saved: [1, 2, 3],
      rows: [
        { client_id: 1, name: 'Ana', email: 'a@x.test', phone: null, can_contact: 1, contacted_at: '2026-11-01 10:00:00' },
        { client_id: 2, name: 'Beto', email: 'b@x.test', phone: null, can_contact: 0, contacted_at: null },
        { client_id: 3, name: 'Caro', email: null, phone: '555', can_contact: 1, contacted_at: '2026-11-01 10:00:00' },
      ],
      contracts: [{ client_id: 1, latest: '2026-11-20 09:00:00' }, { client_id: 3, latest: '2026-10-01 09:00:00' }],
    });
    const out = await svc.recipients(7, 4);
    expect(lifecycleService.winbackTargets).not.toHaveBeenCalled();
    expect(out.saved).toBe(true);
    expect(out.recipients.map(r => [r.client_id, r.can_contact, Boolean(r.contacted_at), r.returned])).toEqual([
      [1, true, true, true],     // contacted, then a new active contract
      [2, false, false, false],  // no marketing consent
      [3, false, true, false],   // an email campaign and no email on file; the contract is older than the contact
    ]);
    expect(out.counts).toEqual({ chosen: 3, can_contact: 1, contacted: 2, returned: 1 });
    const sql = db.query.mock.calls.find(([s]) => /FROM clients c/.test(s));
    expect(sql[0]).toMatch(/c\.organization_id <=> \? AND c\.deleted_at IS NULL/);
    expect(sql[1].slice(0, 4)).toEqual(['email', 'email', 4, 7]);
  });

  it('cannot say who can be contacted while the campaign has no message', async () => {
    answers({ saved: [1], channel: null, rows: [{ client_id: 1, name: 'Ana', email: 'a@x.test', phone: null, can_contact: null, contacted_at: null }] });
    WinbackCampaign.findByIdOrFail.mockResolvedValue({ ...campaign, message_template_id: null });
    const out = await svc.recipients(7, 4);
    expect(out.channel).toBeNull();
    expect(out.recipients[0].can_contact).toBeNull();
  });

  it('saves a chosen list in one transaction and refuses a client of another organization', async () => {
    answers({ saved: [1, 2], rows: [] });
    const { conn, calls } = connection((sql) => (/FROM clients/.test(sql) ? [[{ id: 1 }, { id: 2 }]] : [[{ id: 4 }]]));
    await svc.setRecipients(7, 4, [1, 2, 2]);
    expect(calls.filter(c => /^INSERT/.test(c.sql)).map(c => c.params)).toEqual([[4, 1, 7], [4, 2, 7]]);
    expect(conn.commit).toHaveBeenCalled();

    const second = connection((sql) => (/FROM clients/.test(sql) ? [[{ id: 1 }]] : [[{ id: 4 }]]));
    await expect(svc.setRecipients(7, 4, [1, 99])).rejects.toThrow(/does not exist in this organization/);
    expect(second.calls.some(c => /^DELETE|^INSERT/.test(c.sql))).toBe(false);
    expect(second.conn.rollback).toHaveBeenCalled();
    await expect(svc.setRecipients(7, 4, 'all')).rejects.toThrow(/must be a list/);
    await expect(svc.setRecipients(7, 4, ['x'])).rejects.toThrow(/client numbers/);
  });
});

describe('sending', () => {
  it('needs a message template', async () => {
    answers({ channel: null });
    await expect(svc.send(7, 4, 1)).rejects.toThrow(/message template/);
    expect(campaignService.dispatchCampaign).not.toHaveBeenCalled();
  });

  it('makes a message campaign tied to this one and dispatches it', async () => {
    answers({});
    const { calls } = connection((sql) => {
      if (/COUNT\(\*\)/.test(sql)) return [[{ total: 0 }]];
      if (/FROM winback_campaign_recipients/.test(sql)) return [[{ client_id: 1 }, { client_id: 2 }]];
      if (/^\s*INSERT INTO communication_campaigns/.test(sql)) return [{ insertId: 55 }];
      return [[{ id: 4 }]];
    });
    campaignService.dispatchCampaign.mockResolvedValue({ queued: 1 });
    expect(await svc.send(7, 4, 3)).toEqual({ queued: 1, chosen: 2, channel: 'email', communication_campaign_id: 55 });
    expect(campaignService.assertUsableTemplate).toHaveBeenCalledWith(7, 'email', 9);
    const insert = calls.find(c => /^INSERT INTO communication_campaigns/.test(c.sql));
    expect(insert.params).toEqual([7, 'Vuelve', 'email', 9, 4, 3]);
    expect(calls.some(c => /UPDATE winback_campaigns SET status = 'active'/.test(c.sql))).toBe(true);
    expect(campaignService.dispatchCampaign).toHaveBeenCalledWith(55, 7);
  });

  it('with nobody chosen, the group becomes the list', async () => {
    answers({});
    lifecycleService.winbackTargets.mockResolvedValue([{ client_id: 5 }]);
    const { calls } = connection((sql) => {
      if (/COUNT\(\*\)/.test(sql)) return [[{ total: 0 }]];
      if (/FROM winback_campaign_recipients/.test(sql)) return [[]];
      if (/FROM clients/.test(sql)) return [[{ id: 5 }]];
      if (/^\s*INSERT INTO communication_campaigns/.test(sql)) return [{ insertId: 56 }];
      return [[{ id: 4 }]];
    });
    campaignService.dispatchCampaign.mockResolvedValue({ queued: 1 });
    await svc.send(7, 4, 3);
    expect(calls.find(c => /^INSERT INTO winback_campaign_recipients/.test(c.sql)).params).toEqual([4, 5, 7]);
  });

  it('refuses while an earlier send is still going, and with no clients at all', async () => {
    answers({});
    connection((sql) => (/COUNT\(\*\)/.test(sql) ? [[{ total: 1 }]] : [[{ id: 4 }]]));
    await expect(svc.send(7, 4, 3)).rejects.toThrow(/still sending/);
    lifecycleService.winbackTargets.mockResolvedValue([]);
    connection((sql) => (/COUNT\(\*\)/.test(sql) ? [[{ total: 0 }]] : /FROM winback_campaign_recipients/.test(sql) ? [[]] : [[{ id: 4 }]]));
    await expect(svc.send(7, 4, 3)).rejects.toThrow(/no clients/);
    expect(campaignService.dispatchCampaign).not.toHaveBeenCalled();
  });
});

describe('the message queue and the routes', () => {
  const queue = fs.readFileSync(path.join(__dirname, '../src/services/campaignService.js'), 'utf8');
  const routes = fs.readFileSync(path.join(__dirname, '../src/routes/winbackCampaigns.js'), 'utf8');
  it('a win-back send goes only to its chosen clients, once each, and still needs consent', () => {
    expect(queue).toContain('wr.campaign_id = ? AND wr.organization_id <=> c.organization_id');
    expect(queue).toContain("prior.status IN ('queued','sent','delivered','opened')");
    const body = queue.slice(queue.indexOf('async function buildRecipientList'), queue.indexOf('async function dispatchCampaign'));
    expect(body).toContain('conditions.push(MARKETING_CONSENT_SQL)');
    expect(body).toContain('conditions.push(NOT_DND_SQL)');
    expect(body.indexOf('conditions.push(MARKETING_CONSENT_SQL)')).toBeGreaterThan(body.indexOf('campaign.winback_campaign_id'));
  });
  it('sending needs both the win-back and the campaign permission', () => {
    expect(routes).toMatch(/router\.post\('\/:id\/send', requirePermission\('winback\.update'\), requirePermission\('campaigns\.update'\)/);
    expect((routes.match(/ownLinks, ctrl\./g) || []).length).toBe(3);
  });
});
