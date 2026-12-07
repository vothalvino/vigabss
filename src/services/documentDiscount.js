'use strict';
// =============================================================================
// VigaBSS 5.0 — discounts on invoices and quotes
// =============================================================================
// A discount is a line of the document with a negative price, carrying why it
// was given and who gave it (migration 063). The document's stored totals move
// by the same delta as for any other line. On a CFDI a negative concept is not
// allowed, so stamping folds the discount into the prices of the other lines
// (foldDiscountLines): the tax receipt shows the net prices.
// =============================================================================
const money = require('../utils/money');
const { ValidationError, AppError } = require('../utils/errors');

const round4 = (n) => Math.round(Number(n) * 10000) / 10000;

/**
 * The discount in money, before tax, from { amount } or { percent } of the
 * document's subtotal. It has a reason and leaves the document above zero.
 */
function resolve({ amount, percent, reason }, subtotal) {
  const why = String(reason ?? '').trim();
  if (why.length < 3) {
    throw new ValidationError('A discount needs a reason', [{ field: 'reason', message: 'Say why the discount is given' }]);
  }
  const hasAmount = amount !== undefined && amount !== null && amount !== '';
  const hasPercent = percent !== undefined && percent !== null && percent !== '';
  if (hasAmount === hasPercent) {
    throw new ValidationError('Give the discount as an amount or as a percent, one of the two');
  }
  const base = money.round(subtotal);
  let value;
  if (hasPercent) {
    const pct = Number(percent);
    if (!Number.isFinite(pct) || pct <= 0 || pct >= 100) {
      throw new ValidationError('percent must be more than 0 and less than 100', [{ field: 'percent', message: 'Out of range' }]);
    }
    value = money.round(base * pct / 100);
  } else {
    value = money.round(Number(amount));
  }
  if (!Number.isFinite(value) || value <= 0) {
    throw new ValidationError('The discount must be more than zero', [{ field: 'amount', message: 'Must be more than zero' }]);
  }
  if (value >= base) {
    throw new ValidationError('The discount must be less than the subtotal of the document', [{ field: 'amount', message: 'Too large' }]);
  }
  return { amount: value, reason: why.slice(0, 255), percent: hasPercent ? Number(percent) : null };
}

/** The text of the discount line: "Discount: reason" (label comes translated). */
function describe(label, reason, max) {
  const name = String(label ?? '').trim().slice(0, 30) || 'Discount';
  return (name + ': ' + reason).slice(0, max);
}

/**
 * For a CFDI: take the discount lines out and lower the other lines by the
 * same money, in proportion, the last one absorbing the cents. Each line's
 * unit price becomes its net amount over its quantity, to four decimals.
 * Lines without a discount come back untouched.
 */
function foldDiscountLines(items) {
  const discounts = items.filter((i) => Number(i.amount) < 0);
  if (!discounts.length) return items;
  const lines = items.filter((i) => Number(i.amount) > 0);
  const gross = lines.reduce((sum, i) => money.add(sum, Number(i.amount)), 0);
  const off = -discounts.reduce((sum, i) => money.add(sum, Number(i.amount)), 0);
  if (!lines.length || off >= gross) {
    throw new AppError('The discounts on this invoice leave nothing to bill, so it cannot be stamped.', 422, 'CFDI_DISCOUNT_TOO_LARGE');
  }
  let left = off;
  return lines.map((line, index) => {
    const share = index === lines.length - 1 ? left : money.round(off * Number(line.amount) / gross);
    left = money.sub(left, share);
    const net = money.sub(Number(line.amount), share);
    const quantity = Number(line.quantity) || 1;
    return { ...line, amount: net, unit_price: round4(net / quantity) };
  });
}

module.exports = { resolve, describe, foldDiscountLines };
