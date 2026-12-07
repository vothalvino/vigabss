// Referrals: a personal link, a lead marked with the referrer, one credit.
jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/services/billingService', () => ({ resolveTaxContext: jest.fn(async () => ({ rate: 0.16, taxRateId: 3 })) }));
jest.mock('../src/services/creditNoteLedgerService', () => ({ syncCreditNoteLedger: jest.fn() }));

const db = require('../src/config/database');
const ledger = require('../src/services/creditNoteLedgerService');
const svc = require('../src/services/referralService');
const fs = require('fs');
const path = require('path');

const on = [{ setting_key: 'referrals_enabled', setting_value: 'true' }, { setting_key: 'referral_reward_amount', setting_value: '116.00' }];
const referrer = { id: 5, organization_id: 7, name: 'Ana López', email: 'ana@x.test', phone: '555 111 2222', organization_name: 'Red Uno' };

function answers({ config = on, client = referrer, today = 0 } = {}) {
  db.query.mockReset();
  db.query.mockImplementation(async (sql) => {
    if (/FROM organization_settings/.test(sql)) return [config];
    if (/c\.referral_code = \?/.test(sql)) return [client ? [client] : []];
    if (/COUNT\(\*\) AS total FROM leads/.test(sql)) return [[{ total: today }]];
    if (/INSERT INTO leads/.test(sql)) return [{ insertId: 1 }];
    throw new Error('unexpected SQL: ' + sql);
  });
}
beforeEach(() => jest.clearAllMocks());

describe('the public form', () => {
  it('answers like an unknown link when referrals are off, or the code is not a code', async () => {
    answers({ config: [] });
    await expect(svc.publicInfo('ABCDEFGHJK')).rejects.toThrow(/Referral link/);
    answers();
    await expect(svc.publicInfo('nope')).rejects.toThrow(/Referral link/);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('shows only the first name of who invites', async () => {
    answers();
    expect(await svc.publicInfo('ABCDEFGHJK')).toEqual({ referrer: 'Ana', organization: 'Red Uno' });
  });

  it('makes a lead marked with the referrer, in the referrer organization', async () => {
    answers();
    expect(await svc.submitLead('ABCDEFGHJK', { name: ' Beto ', phone: '555 999 0000', organization_id: 99, status: 'won' })).toEqual({ received: true });
    const insert = db.query.mock.calls.find(([s]) => /INSERT INTO leads/.test(s));
    expect(insert[0]).toMatch(/'referral', 'new'/);
    expect(insert[1].slice(0, 7)).toEqual([7, 'Beto', '555 999 0000', null, null, null, 5]);
  });

  it('needs a name and a way to reach the person, refuses a self referral and a link used too much', async () => {
    answers();
    await expect(svc.submitLead('ABCDEFGHJK', { phone: '1' })).rejects.toThrow(/Name is required/);
    await expect(svc.submitLead('ABCDEFGHJK', { name: 'Beto' })).rejects.toThrow(/phone or an email/);
    await expect(svc.submitLead('ABCDEFGHJK', { name: 'Beto', email: 'nope' })).rejects.toThrow(/not valid/);
    await expect(svc.submitLead('ABCDEFGHJK', { name: 'Ana', email: 'ANA@x.test' })).rejects.toThrow(/refer yourself/);
    await expect(svc.submitLead('ABCDEFGHJK', { name: 'Ana', phone: '(555) 111-2222' })).rejects.toThrow(/refer yourself/);
    answers({ today: svc.DAILY_LEADS_PER_REFERRER });
    await expect(svc.submitLead('ABCDEFGHJK', { name: 'Beto', phone: '555 999 0000' })).rejects.toMatchObject({ statusCode: 429 });
    expect(db.query.mock.calls.some(([s]) => /INSERT INTO leads/.test(s))).toBe(false);
  });
});

describe('the reward', () => {
  function exec({ invoice = { id: 40, client_id: 9, organization_id: 7, currency: 'MXN', client_name: 'Beto', referred_by_client_id: 5 }, config = on, claimed = 1 } = {}) {
    const calls = [];
    const fn = jest.fn(async (sql, params) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (/FROM invoices i/.test(sql)) return [invoice ? [invoice] : []];
      if (/FROM organization_settings/.test(sql)) return [config];
      if (/SELECT id FROM clients/.test(sql)) return [[{ id: 5 }]];
      if (/INSERT IGNORE INTO referral_rewards/.test(sql)) return [{ affectedRows: claimed, insertId: 12 }];
      if (/INSERT INTO credit_notes/.test(sql)) return [{ insertId: 77 }];
      return [{ affectedRows: 1 }];
    });
    return { fn, calls };
  }

  it('gives the referrer one issued credit note for the amount, tax included', async () => {
    const { fn, calls } = exec();
    expect(await svc.rewardForInvoice(fn, 40, 7)).toEqual({ referrer_client_id: 5, credit_note_id: 77, amount: 116 });
    expect(calls[0].sql).toMatch(/i\.status = 'paid'/);
    const note = calls.find(c => /INSERT INTO credit_notes/.test(c.sql));
    expect(note.sql).toMatch(/'promotional_credit'/);
    expect(note.params.slice(0, 3)).toEqual([7, 5, 'REF-12']);
    expect(note.params.slice(4, 8)).toEqual([100, 0.16, 16, 116]);
    expect(ledger.syncCreditNoteLedger).toHaveBeenCalledWith(fn, expect.objectContaining({ id: 77, client_id: 5, total: 116, status: 'issued' }), 7);
    expect(calls[calls.length - 1].params).toEqual([77, 12, 7]);
  });

  it('gives nothing twice, nothing while off or at zero, and nothing for a client nobody referred', async () => {
    for (const setup of [
      { claimed: 0 },
      { config: [] },
      { config: [on[0], { setting_key: 'referral_reward_amount', setting_value: '0.00' }] },
      { invoice: { id: 40, client_id: 9, organization_id: 7, currency: 'MXN', client_name: 'Beto', referred_by_client_id: null } },
      { invoice: null },
    ]) {
      const { fn, calls } = exec(setup);
      expect(await svc.rewardForInvoice(fn, 40, 7)).toBeNull();
      expect(calls.some(c => /INSERT INTO credit_notes/.test(c.sql))).toBe(false);
    }
  });

  it('never lets a failure reach the payment', async () => {
    const fn = jest.fn(async () => { throw new Error('boom'); });
    await expect(svc.rewardForInvoice(fn, 40, 7)).resolves.toBeNull();
  });

  it('is given wherever an invoice paid status is settled, and conversion keeps the referrer', () => {
    const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    expect(read('src/services/resellerCommissionService.js')).toContain("require('./referralService').rewardForInvoice(exec, invoiceId, orgId)");
    expect(read('src/services/lifecycleService.js')).toContain('referred_by_client_id: referredBy');
  });
});

describe('the portal', () => {
  it('says only that it is off while the organization has it off', async () => {
    answers({ config: [] });
    expect(await svc.portalInfo(7, 5)).toEqual({ enabled: false });
    expect(db.query).toHaveBeenCalledTimes(1);
  });
});
