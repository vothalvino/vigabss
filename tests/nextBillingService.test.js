// What a contract will be billed next: read-only, built from the same pieces
// the invoice run uses.
jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/services/promotionService', () => ({ previewMonthlyPrice: jest.fn() }));
jest.mock('../src/services/billingService', () => {
  const actual = jest.requireActual('../src/services/billingService');
  return {
    ...actual,
    resolveFullPlan: jest.fn(),
    resolveTaxContext: jest.fn(async () => ({ rate: 0.16, taxRateId: 1 })),
    isContractInTrial: jest.fn(() => false),
  };
});

const db = require('../src/config/database');
const promotionService = require('../src/services/promotionService');
const billingService = require('../src/services/billingService');
const svc = require('../src/services/nextBillingService');

const contract = { id: 9, client_id: 3, plan_id: 2, status: 'active', billing_day: 5, price_override: null, start_date: '2026-11-10', first_activated_at: null, tax_rate_id: null };
const plan = { id: 2, name: 'Hogar 50', price: '500.00', currency: 'MXN', trial_days: 0, overage_mode: 'none', billing_cycle: 'monthly' };

function answers({ contractRow = contract, pending = [], last = [], addons = [] } = {}) {
  db.query.mockReset();
  db.query.mockImplementation(async (sql) => {
    if (/FROM contracts WHERE id/.test(sql)) return [contractRow ? [contractRow] : []];
    if (/status = 'pending'/.test(sql)) return [pending];
    if (/status = 'invoiced'/.test(sql)) return [last];
    if (/FROM contract_addons/.test(sql)) return [addons];
    throw new Error(`unexpected SQL: ${sql}`);
  });
  billingService.resolveFullPlan.mockResolvedValue(plan);
  billingService.isContractInTrial.mockReturnValue(false);
  promotionService.previewMonthlyPrice.mockReset();
  promotionService.previewMonthlyPrice.mockImplementation(async (_e, _id, price) => ({ price: Number(price), discount: 0 }));
}

describe('nextBillingService.forContract', () => {
  it('continues from the last invoiced period and bills on the billing day', async () => {
    answers({ last: [{ period_end: '2026-12-31' }] });
    const next = await svc.forContract(1, 9);
    expect(next).toMatchObject({
      billed: true, period_start: '2027-01-01', period_end: '2027-01-31', bill_on: '2027-01-05',
      invoiced_through: '2026-12-31', subtotal: 500, tax_amount: 80, total: 580, currency: 'MXN', includes_overage: true,
    });
    expect(next.lines).toEqual([{ description: 'Hogar 50', amount: 500 }]);
  });

  it('uses the pending period when there is one', async () => {
    answers({ pending: [{ period_start: '2026-12-01', period_end: '2026-12-31', scheduled_at: '2026-12-05' }] });
    expect(await svc.forContract(1, 9)).toMatchObject({ period_start: '2026-12-01', period_end: '2026-12-31', bill_on: '2026-12-05', invoiced_through: null });
  });

  it('starts from when service started for a contract never invoiced', async () => {
    answers();
    expect(await svc.forContract(1, 9)).toMatchObject({ period_start: '2026-11-10', period_end: '2026-12-09' });
  });

  it('shows the promotion price without using a month', async () => {
    answers({ last: [{ period_end: '2026-12-31' }] });
    promotionService.previewMonthlyPrice.mockResolvedValue({ price: 250, discount: 250, name: 'Verano', month: 2, months: 3 });
    const next = await svc.forContract(1, 9);
    expect(next.lines[0]).toEqual({ description: 'Hogar 50', amount: 250, promotion: { name: 'Verano', discount: 250, month: 2, months: 3 } });
    expect(next.total).toBe(290);
    expect(Object.keys(promotionService)).toEqual(['previewMonthlyPrice']);
  });

  it('adds the add-ons in force and the price override', async () => {
    answers({ contractRow: { ...contract, price_override: '450.00' }, last: [{ period_end: '2026-12-31' }], addons: [{ addon_name: 'IP fija', addon_price: '100.00', addon_cycle: 'monthly', quantity: 1 }] });
    const next = await svc.forContract(1, 9);
    expect(next.lines).toEqual([{ description: 'Hogar 50', amount: 450 }, { description: 'IP fija', amount: 100 }]);
    expect(next).toMatchObject({ subtotal: 550, tax_amount: 88, total: 638 });
  });

  it('a trial is billed at the trial price and leaves the promotion alone', async () => {
    answers({ last: [{ period_end: '2026-12-31' }] });
    billingService.resolveFullPlan.mockResolvedValue({ ...plan, trial_price: '0.00' });
    billingService.isContractInTrial.mockReturnValue(true);
    const next = await svc.forContract(1, 9);
    expect(next.lines[0]).toEqual({ description: 'Hogar 50', amount: 0, trial: true });
    expect(promotionService.previewMonthlyPrice).not.toHaveBeenCalled();
  });

  it('says a contract that is not active is not billed, and writes nothing', async () => {
    answers({ contractRow: { ...contract, status: 'suspended' } });
    expect(await svc.forContract(1, 9)).toEqual({ billed: false, reason: 'suspended' });
    answers({ last: [{ period_end: '2026-12-31' }] });
    await svc.forContract(1, 9);
    expect(db.query.mock.calls.every(([sql]) => /^\s*(\/\*.*?\*\/\s*)?SELECT/s.test(sql))).toBe(true);
  });

  it('is held to the organization and answers 404 for an unknown contract', async () => {
    answers({ contractRow: null });
    await expect(svc.forContract(1, 9)).rejects.toThrow(/Contract/);
    expect(db.query.mock.calls[0][0]).toMatch(/organization_id <=> \?/);
    expect(db.query.mock.calls[0][1]).toEqual([9, 1]);
  });
});
