// Promotions: what a discount takes off, and how a contract uses its terms.
const svc = require('../src/services/promotionService');

// A tiny stand-in for the database: one contract_promotions row.
function store(row) {
  const calls = [];
  const exec = async (sql, params) => {
    calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    if (/SELECT \* FROM contract_promotions/.test(sql)) return [row ? [row] : []];
    if (/SET install_discount_amount/.test(sql)) { row.install_discount_amount = params[0]; return [{ affectedRows: 1 }]; }
    if (/SET months_applied = months_applied \+ 1/.test(sql)) {
      if (row.months_applied < row.monthly_discount_months) { row.months_applied += 1; return [{ affectedRows: 1 }]; }
      return [{ affectedRows: 0 }];
    }
    return [{ affectedRows: 1 }];
  };
  return { exec, calls };
}
const terms = (over = {}) => ({
  id: 1, name: 'Verano', install_discount_type: null, install_discount_value: null, install_discount_amount: null,
  monthly_discount_type: null, monthly_discount_value: null, monthly_discount_months: 0, months_applied: 0, ...over,
});

describe('discountOf', () => {
  it('takes a percentage or an amount, never more than the amount itself', () => {
    expect(svc.discountOf('percentage', 50, 300)).toBe(150);
    expect(svc.discountOf('percentage', 100, 499.99)).toBe(499.99);
    expect(svc.discountOf('percentage', 250, 100)).toBe(100);
    expect(svc.discountOf('fixed_amount', 80, 300)).toBe(80);
    expect(svc.discountOf('fixed_amount', 800, 300)).toBe(300);
    expect(svc.discountOf('percentage', 33.33, 100)).toBe(33.33);
  });
  it('takes nothing without a type, a value or an amount', () => {
    expect(svc.discountOf(null, 50, 300)).toBe(0);
    expect(svc.discountOf('percentage', 0, 300)).toBe(0);
    expect(svc.discountOf('percentage', 50, 0)).toBe(0);
  });
});

describe('assertCoherent', () => {
  const ok = (p) => expect(() => svc.assertCoherent(p)).not.toThrow();
  const bad = (p) => expect(() => svc.assertCoherent(p)).toThrow();
  it('an install promotion lowers the installation charge, the monthly price, or both', () => {
    ok({ kind: 'install', install_discount_type: 'percentage', install_discount_value: 100 });
    ok({ kind: 'install', monthly_discount_type: 'fixed_amount', monthly_discount_value: 50, monthly_discount_months: 3 });
    bad({ kind: 'install' });
    bad({ kind: 'install', monthly_discount_type: 'percentage', monthly_discount_value: 50 });
    bad({ kind: 'install', install_discount_type: 'percentage', install_discount_value: 120 });
    bad({ kind: 'install', install_discount_type: 'fixed_amount', install_discount_value: 0 });
  });
  it('a product promotion needs a product and a discount', () => {
    ok({ kind: 'product', inventory_item_id: 4, discount_type: 'percentage', discount_value: 10 });
    bad({ kind: 'product', discount_type: 'percentage', discount_value: 10 });
    bad({ kind: 'product', inventory_item_id: 4 });
  });
});

describe('the installation charge', () => {
  it('is lowered once, and the amount taken off is kept', async () => {
    const row = terms({ install_discount_type: 'percentage', install_discount_value: 50 });
    const { exec } = store(row);
    expect(await svc.applyToInstallFee(exec, 9, 1000)).toEqual({ fee: 500, discount: 500, name: 'Verano' });
    expect(row.install_discount_amount).toBe(500);
    expect(await svc.applyToInstallFee(exec, 9, 1000)).toEqual({ fee: 1000, discount: 0, name: null });
  });
  it('can come down to nothing', async () => {
    const { exec } = store(terms({ install_discount_type: 'percentage', install_discount_value: 100 }));
    expect((await svc.applyToInstallFee(exec, 9, 800)).fee).toBe(0);
  });
  it('is untouched without a promotion, or without a contract', async () => {
    expect(await svc.applyToInstallFee(store(null).exec, 9, 800)).toEqual({ fee: 800, discount: 0, name: null });
    const { exec, calls } = store(terms());
    expect((await svc.applyToInstallFee(exec, null, 800)).fee).toBe(800);
    expect(calls).toHaveLength(0);
  });
});

describe('the monthly price', () => {
  it('is lowered for the promotion\'s months and then goes back', async () => {
    const row = terms({ monthly_discount_type: 'percentage', monthly_discount_value: 50, monthly_discount_months: 2 });
    const { exec } = store(row);
    expect(await svc.applyToMonthlyPrice(exec, 9, 400)).toEqual({ price: 200, discount: 200, name: 'Verano', month: 1, months: 2 });
    expect((await svc.applyToMonthlyPrice(exec, 9, 400)).month).toBe(2);
    expect(await svc.applyToMonthlyPrice(exec, 9, 400)).toEqual({ price: 400, discount: 0, name: null, month: 0, months: 0 });
    expect(row.months_applied).toBe(2);
  });
  it('a preview uses no month, and useMonth refuses when none is left', async () => {
    const row = terms({ monthly_discount_type: 'fixed_amount', monthly_discount_value: 100, monthly_discount_months: 1 });
    const { exec } = store(row);
    expect((await svc.previewMonthlyPrice(exec, 9, 400)).price).toBe(300);
    expect(row.months_applied).toBe(0);
    expect(await svc.useMonth(exec, 9)).toBe(true);
    expect(await svc.useMonth(exec, 9)).toBe(false);
  });
});

describe('giving a promotion to a contract', () => {
  it('copies the terms and counts the use', async () => {
    const { exec, calls } = store(null);
    await svc.attachToContract(exec, {
      orgId: 3, contractId: 9, userId: 2,
      promotion: { id: 5, name: 'Verano', install_discount_type: 'percentage', install_discount_value: 100, monthly_discount_type: null, monthly_discount_months: 6 },
    });
    expect(calls[0].sql).toMatch(/^INSERT INTO contract_promotions/);
    expect(calls[0].params).toEqual([3, 9, 5, 'Verano', 'percentage', 100, null, null, 0, 2]);
    expect(calls[1].sql).toMatch(/times_used = times_used \+ 1/);
  });
  it('only takes an install promotion in force, of the same organization', async () => {
    const calls = [];
    const exec = async (sql, params) => { calls.push({ sql, params }); return [[]]; };
    await expect(svc.selectableInstallPromotion(exec, 3, 5)).rejects.toThrow(/install promotion in force/);
    expect(calls[0].sql).toMatch(/p\.organization_id <=> \?/);
    expect(calls[0].sql).toMatch(/p\.kind = 'install'/);
    expect(calls[0].sql).toMatch(/p\.is_active = 1 AND p\.deleted_at IS NULL/);
    expect(calls[0].params).toEqual([5, 3]);
  });
});
