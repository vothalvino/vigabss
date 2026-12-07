// =============================================================================
// VigaBSS 5.0 — promotions
// =============================================================================
// An install promotion is chosen on a new contract. Its terms are copied onto
// the contract (contract_promotions) at that moment, so a promotion that is
// later edited or ended never changes a contract that already has it. The copy
// lowers the installation charge when it is invoiced, and the monthly price of
// the first invoices of the contract.
//
// A product promotion lowers the price of one inventory product while it is in
// force; the product pickers read them from inForceProductPromotions().
//
// Every function takes the exec of its caller, so it runs in that
// transaction: the discount and the invoice it lands on commit together.
// =============================================================================
const money = require('../utils/money');
const { ValidationError } = require('../utils/errors');

/** What a discount takes off an amount: never more than the amount itself. */
function discountOf(type, value, amount) {
  const base = money.round(Number(amount) || 0);
  const v = Number(value) || 0;
  if (!type || !(v > 0) || !(base > 0)) return 0;
  const off = type === 'percentage' ? money.mul(base, Math.min(v, 100) / 100) : money.round(v);
  return Math.min(off, base);
}

/** The terms a promotion must carry for its kind; throws a 422 otherwise. */
function assertCoherent(p) {
  const pair = (type, value, field) => {
    const has = type !== null && type !== undefined && type !== '';
    const v = Number(value);
    if (!has) return false;
    if (!(v > 0)) throw new ValidationError(`${field} must be greater than 0`, [{ field, message: 'Must be greater than 0' }]);
    if (type === 'percentage' && v > 100) throw new ValidationError(`${field} cannot be more than 100 percent`, [{ field, message: 'At most 100' }]);
    return true;
  };
  if (p.kind === 'product') {
    if (!p.inventory_item_id) throw new ValidationError('A product promotion needs a product', [{ field: 'inventory_item_id', message: 'Required' }]);
    if (!pair(p.discount_type, p.discount_value, 'discount_value')) {
      throw new ValidationError('A product promotion needs a discount', [{ field: 'discount_type', message: 'Required' }]);
    }
    return;
  }
  const install = pair(p.install_discount_type, p.install_discount_value, 'install_discount_value');
  const monthly = pair(p.monthly_discount_type, p.monthly_discount_value, 'monthly_discount_value');
  if (monthly && !(Number(p.monthly_discount_months) >= 1)) {
    throw new ValidationError('Say how many months the monthly discount lasts', [{ field: 'monthly_discount_months', message: 'At least 1' }]);
  }
  if (!install && !monthly) {
    throw new ValidationError('An install promotion must lower the installation charge, the monthly price, or both', [{ field: 'install_discount_type', message: 'Required' }]);
  }
}

/** An install promotion of this organization that can be given today. */
async function selectableInstallPromotion(exec, orgId, promotionId) {
  const [rows] = await exec(
    `SELECT p.* FROM promotions p
      WHERE p.id = ? AND p.organization_id <=> ? AND p.kind = 'install' AND p.is_active = 1 AND p.deleted_at IS NULL
        AND (p.starts_at IS NULL OR p.starts_at <= NOW()) AND (p.ends_at IS NULL OR p.ends_at >= NOW())`,
    [promotionId, orgId ?? null],
  );
  if (!rows[0]) {
    throw new ValidationError('promotion_id is not an install promotion in force for this organization', [
      { field: 'promotion_id', message: 'Not an install promotion in force' },
    ]);
  }
  return rows[0];
}

/** Copy the terms of a promotion onto a contract. */
async function attachToContract(exec, { orgId, contractId, promotion, userId = null }) {
  await exec(
    `INSERT INTO contract_promotions
       (organization_id, contract_id, promotion_id, name, install_discount_type, install_discount_value,
        monthly_discount_type, monthly_discount_value, monthly_discount_months, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId ?? null, contractId, promotion.id, promotion.name,
      promotion.install_discount_type || null, promotion.install_discount_value ?? null,
      promotion.monthly_discount_type || null, promotion.monthly_discount_value ?? null,
      promotion.monthly_discount_type ? Number(promotion.monthly_discount_months) || 0 : 0, userId],
  );
  await exec('/* org-scoped by: selectableInstallPromotion read this row inside the organization */ UPDATE promotions SET times_used = times_used + 1 WHERE id = ?', [promotion.id]);
}

/** The terms a contract was given, or null. Pass lock to hold the row. */
async function forContract(exec, contractId, { lock = false } = {}) {
  const [rows] = await exec(
    `/* org-scoped by: the caller loaded the contract inside its organization */ SELECT * FROM contract_promotions WHERE contract_id = ?${lock ? ' FOR UPDATE' : ''}`,
    [contractId],
  );
  return rows[0] || null;
}

/**
 * The installation charge after the promotion of the contract, recorded as used.
 * It applies once: a second installation invoice pays the full charge.
 * @returns {Promise<{ fee: number, discount: number, name: string|null }>}
 */
async function applyToInstallFee(exec, contractId, fee) {
  const full = money.round(fee);
  const promo = contractId ? await forContract(exec, contractId, { lock: true }) : null;
  if (!promo || !promo.install_discount_type || promo.install_discount_amount !== null) {
    return { fee: full, discount: 0, name: null };
  }
  const discount = discountOf(promo.install_discount_type, promo.install_discount_value, full);
  await exec('/* org-scoped by: the row was read through its contract just above */ UPDATE contract_promotions SET install_discount_amount = ? WHERE id = ?', [discount, promo.id]);
  return { fee: money.sub(full, discount), discount, name: promo.name };
}

/**
 * The monthly price after the promotion of the contract, counted as one more
 * month used. Nothing changes once its months are spent.
 * @returns {Promise<{ price: number, discount: number, name: string|null, month: number, months: number }>}
 */
async function applyToMonthlyPrice(exec, contractId, price) {
  const result = await previewMonthlyPrice(exec, contractId, price, { lock: true });
  if (result.discount > 0) await useMonth(exec, contractId);
  return result;
}

/** What applyToMonthlyPrice would give, without using a month. */
async function previewMonthlyPrice(exec, contractId, price, { lock = false } = {}) {
  const full = money.round(price);
  const none = { price: full, discount: 0, name: null, month: 0, months: 0 };
  const promo = await forContract(exec, contractId, { lock });
  if (!promo || !promo.monthly_discount_type || promo.months_applied >= promo.monthly_discount_months) return none;
  const discount = discountOf(promo.monthly_discount_type, promo.monthly_discount_value, full);
  if (!(discount > 0)) return none;
  return {
    price: money.sub(full, discount), discount, name: promo.name,
    month: promo.months_applied + 1, months: promo.monthly_discount_months,
  };
}

/** Count one more invoice against the monthly discount of the contract; false when none was left. */
async function useMonth(exec, contractId) {
  const [res] = await exec(
    '/* org-scoped by: the caller loaded the contract inside its organization */ UPDATE contract_promotions SET months_applied = months_applied + 1 WHERE contract_id = ? AND months_applied < monthly_discount_months',
    [contractId],
  );
  return res.affectedRows === 1;
}

/** Product promotions in force, with the price of the product before and after. */
async function inForceProductPromotions(exec, orgId) {
  const [rows] = await exec(
    `SELECT p.id, p.name, p.inventory_item_id, p.discount_type, p.discount_value, p.ends_at,
            i.name AS item_name, i.sale_price
       FROM promotions p
       JOIN inventory_items i ON i.id = p.inventory_item_id AND i.deleted_at IS NULL
        AND (i.organization_id <=> p.organization_id OR i.organization_id IS NULL)
      WHERE p.organization_id <=> ? AND p.kind = 'product' AND p.is_active = 1 AND p.deleted_at IS NULL
        AND (p.starts_at IS NULL OR p.starts_at <= NOW()) AND (p.ends_at IS NULL OR p.ends_at >= NOW())
      ORDER BY p.id`,
    [orgId ?? null],
  );
  return rows.map((r) => {
    const price = r.sale_price === null ? null : money.round(r.sale_price);
    const discount = price === null ? 0 : discountOf(r.discount_type, r.discount_value, price);
    return { ...r, sale_price: price, promo_price: price === null ? null : money.sub(price, discount) };
  });
}

module.exports = {
  discountOf, assertCoherent, selectableInstallPromotion, attachToContract, forContract,
  applyToInstallFee, applyToMonthlyPrice, previewMonthlyPrice, useMonth, inForceProductPromotions,
};
