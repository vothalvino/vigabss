'use strict';
// =============================================================================
// VigaBSS 5.0 — what a contract will be billed next
// =============================================================================
// Read-only. It answers, for one contract: which period comes next, the day
// its invoice is made, and what that invoice will say, using the same pieces
// the invoice run uses (trial price, price override, the promotion of the
// contract, add-ons in force, the tax that applies). It writes nothing: it
// does not create the billing period or use a promotion month.
//
// Data overage is not included: the usage of a period that has not ended is
// not known. `includes_overage` says so, and the page tells the reader.
// =============================================================================
const db = require('../config/database');
const money = require('../utils/money');
const { addDays, addMonths, onDayOfMonth } = require('../utils/calendarDate');
const { NotFoundError } = require('../utils/errors');
const billingService = require('./billingService');
const promotionService = require('./promotionService');

const day = (d) => new Date(d).toISOString().slice(0, 10);

/** The next period of a contract: the pending one, or the one after the last invoiced. */
async function nextPeriod(contract) {
  const [pending] = await db.query(
    `/* org-scoped by: the caller loaded the contract inside its organization */
     SELECT period_start, period_end, scheduled_at FROM billing_periods
      WHERE contract_id = ? AND status = 'pending' ORDER BY period_end DESC LIMIT 1`,
    [contract.id],
  );
  const [last] = await db.query(
    `/* org-scoped by: the caller loaded the contract inside its organization */
     SELECT period_end FROM billing_periods
      WHERE contract_id = ? AND status = 'invoiced' ORDER BY period_end DESC LIMIT 1`,
    [contract.id],
  );
  const invoicedThrough = last[0] ? day(last[0].period_end) : null;
  if (pending[0]) {
    return {
      start: day(pending[0].period_start), end: day(pending[0].period_end),
      billOn: pending[0].scheduled_at ? day(pending[0].scheduled_at) : day(pending[0].period_start),
      invoicedThrough,
    };
  }
  const start = last[0] ? addDays(last[0].period_end, 1) : billingService.serviceStartDate(contract);
  const end = addDays(addMonths(start, 1), -1);
  return { start: day(start), end: day(end), billOn: day(onDayOfMonth(start, contract.billing_day || 1)), invoicedThrough };
}

/**
 * @returns {Promise<object>} { billed: false, reason } for a contract that is
 *   not being billed, or { billed: true, period_start, period_end, bill_on,
 *   invoiced_through, lines, subtotal, tax_amount, total, currency, includes_overage }
 */
async function forContract(orgId, contractId) {
  const [rows] = await db.query(
    'SELECT * FROM contracts WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL',
    [contractId, orgId ?? null],
  );
  const contract = rows[0];
  if (!contract) throw new NotFoundError('Contract');
  // Only an active contract is invoiced by the run; the others say why not.
  if (contract.status !== 'active') return { billed: false, reason: contract.status };

  const plan = await billingService.resolveFullPlan(contract, null, orgId);
  const period = await nextPeriod(contract);
  const exec = db.query.bind(db);

  const inTrial = billingService.isContractInTrial(contract, plan);
  const listPrice = inTrial ? parseFloat(plan.trial_price || 0) : parseFloat(contract.price_override || plan.price);
  const promo = inTrial
    ? { price: money.round(listPrice), discount: 0 }
    : await promotionService.previewMonthlyPrice(exec, contract.id, listPrice);
  const lines = [{
    description: plan.name,
    amount: promo.price,
    ...(promo.discount > 0 ? { promotion: { name: promo.name, discount: promo.discount, month: promo.month, months: promo.months } } : {}),
    ...(inTrial ? { trial: true } : {}),
  }];

  const [addons] = await db.query(
    `/* org-scoped by: the contract was loaded inside its organization above */
     SELECT ca.*, pa.name AS addon_name, pa.price AS addon_price, pa.billing_cycle AS addon_cycle
       FROM contract_addons ca
       JOIN plan_addons pa ON pa.id = ca.plan_addon_id
      WHERE ca.contract_id = ? AND ca.status = 'active' AND ca.deleted_at IS NULL AND pa.deleted_at IS NULL
        AND (ca.start_date IS NULL OR ca.start_date <= ?)
        AND (ca.end_date IS NULL OR ca.end_date >= ?)`,
    [contract.id, period.end, period.start],
  );
  const cycleMonths = billingService.CONTRACT_CYCLE_MONTHS[contract.billing_cycle || plan.billing_cycle] || 1;
  for (const addon of addons) {
    const line = billingService.addonLineForPeriod(addon, { period_start: period.start, period_end: period.end }, cycleMonths);
    if (line) lines.push({ description: line.description, amount: money.round(line.amount) });
  }

  const tax = await billingService.resolveTaxContext(exec, {
    orgId, clientId: contract.client_id, contractTaxRateId: contract.tax_rate_id,
  });
  const subtotal = lines.reduce((sum, l) => money.add(sum, l.amount), 0);
  const taxAmount = money.mul(subtotal, tax.rate);
  return {
    billed: true,
    period_start: period.start,
    period_end: period.end,
    bill_on: period.billOn,
    invoiced_through: period.invoicedThrough,
    lines,
    subtotal,
    tax_amount: taxAmount,
    total: money.add(subtotal, taxAmount),
    currency: plan.currency || null,
    includes_overage: !(plan.overage_mode === 'per_gb'),
  };
}

module.exports = { forContract, nextPeriod };
