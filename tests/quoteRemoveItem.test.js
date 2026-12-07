// Removing a line from a quote: the line and the quote's totals move together.
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '../src/routes/quotes.js'), 'utf8');
const start = src.indexOf("router.delete('/:id/items/:itemId'");
const route = src.slice(start, src.indexOf('// Generate a quote with line items', start));

describe('DELETE /quotes/:id/items/:itemId', () => {
  it('exists and needs quotes.update', () => {
    expect(start).toBeGreaterThan(-1);
    expect(route).toContain("requirePermission('quotes.update')");
  });

  it('proves the quote belongs to the caller before touching a line', () => {
    expect(route).toMatch(/FROM quotes WHERE id = \? AND organization_id = \? AND deleted_at IS NULL FOR UPDATE/);
    expect(route).toMatch(/FROM quote_items WHERE id = \? AND quote_id = \? AND deleted_at IS NULL/);
    expect(route.indexOf('FROM quotes WHERE')).toBeLessThan(route.indexOf('FROM quote_items WHERE'));
  });

  it('refuses a quote that already became an invoice', () => {
    expect(route).toContain('quote.converted_invoice_id');
    expect(route).toContain('ConflictError');
  });

  it('takes the line off the totals in the same transaction', () => {
    expect(route).toContain('beginTransaction');
    expect(route).toContain('UPDATE quote_items SET deleted_at = NOW()');
    expect(route).toContain('applyQuoteLineItemToTotals(exec, quote.id, quote.tax_rate, -Number(item.total))');
    expect(route.indexOf('applyQuoteLineItemToTotals')).toBeLessThan(route.indexOf('conn.commit()'));
  });
});

describe('applyQuoteLineItemToTotals with a removed line', () => {
  it('subtracts the line and its tax', async () => {
    const billingService = require('../src/services/billingService');
    const calls = [];
    const delta = await billingService.applyQuoteLineItemToTotals(async (sql, params) => { calls.push(params); return [{}]; }, 7, 0.16, -100);
    expect(calls[0]).toEqual([-100, -16, -116, 7]);
    expect(delta).toBe(-116);
  });
});
