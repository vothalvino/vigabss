// Discounts on invoices and quotes: a negative line with a reason and a giver.
const fs = require('fs');
const path = require('path');
const { resolve, describe: describeLine, foldDiscountLines } = require('../src/services/documentDiscount');

describe('working out a discount', () => {
  it('takes an amount, or a percent of the subtotal', () => {
    expect(resolve({ amount: 50, reason: 'Cliente frecuente' }, '500.00')).toEqual({ amount: 50, reason: 'Cliente frecuente', percent: null });
    expect(resolve({ percent: 10, reason: 'Cliente frecuente' }, '333.33')).toEqual({ amount: 33.33, reason: 'Cliente frecuente', percent: 10 });
  });

  it('needs a reason', () => {
    expect(() => resolve({ amount: 50 }, 500)).toThrow(/needs a reason/);
    expect(() => resolve({ amount: 50, reason: ' x ' }, 500)).toThrow(/needs a reason/);
  });

  it('refuses both or neither, zero, and a discount that leaves nothing', () => {
    expect(() => resolve({ reason: 'porque sí' }, 500)).toThrow(/one of the two/);
    expect(() => resolve({ amount: 5, percent: 5, reason: 'porque sí' }, 500)).toThrow(/one of the two/);
    expect(() => resolve({ amount: 0, reason: 'porque sí' }, 500)).toThrow(/more than zero/);
    expect(() => resolve({ amount: 500, reason: 'porque sí' }, 500)).toThrow(/less than the subtotal/);
    expect(() => resolve({ percent: 100, reason: 'porque sí' }, 500)).toThrow(/less than 100/);
  });

  it('names the line with the translated word', () => {
    expect(describeLine('Descuento', 'Cliente frecuente', 255)).toBe('Descuento: Cliente frecuente');
    expect(describeLine(undefined, 'Loyal', 255)).toBe('Discount: Loyal');
  });
});

describe('a discount on a CFDI', () => {
  const line = (id, quantity, unitPrice) => ({ id, quantity, unit_price: unitPrice, amount: quantity * unitPrice });
  const cents = (n) => Math.round(n * 100);

  it('leaves an invoice without a discount exactly as it is', () => {
    const items = [line(1, 1, 500), line(2, 2, 100)];
    expect(foldDiscountLines(items)).toBe(items);
  });

  it('takes the discount off the other lines so they still add up to the subtotal', () => {
    const folded = foldDiscountLines([line(1, 1, 500), line(2, 3, 100), { id: 3, quantity: 1, unit_price: -100, amount: -100, discount_reason: 'x' }]);
    expect(folded.map(i => i.id)).toEqual([1, 2]);
    expect(folded.map(i => i.amount)).toEqual([437.5, 262.5]);
    expect(cents(folded.reduce((s, i) => s + i.amount, 0))).toBe(70000);
    expect(folded[1].unit_price).toBe(87.5);
  });

  it('adds up to the cent for awkward amounts, each price within a ten-thousandth per unit', () => {
    for (const off of [0.01, 33.33, 99.99, 250.07]) {
      const items = [line(1, 3, 33.33), line(2, 7, 19.99), line(3, 1, 400), { id: 9, quantity: 1, unit_price: -off, amount: -off }];
      const folded = foldDiscountLines(items);
      const gross = cents(3 * 33.33) + cents(7 * 19.99) + 40000;
      expect(folded.reduce((s, i) => s + cents(i.amount), 0)).toBe(gross - cents(off));
      for (const i of folded) expect(Math.abs(i.unit_price * i.quantity - i.amount)).toBeLessThan(0.0005 * i.quantity);
    }
  });

  it('refuses to stamp when the discounts leave nothing', () => {
    expect(() => foldDiscountLines([line(1, 1, 100), { id: 2, quantity: 1, unit_price: -100, amount: -100 }])).toThrow(/nothing to bill/);
  });

  it('stamping reads the lines through the fold', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/services/invoiceCfdiService.js'), 'utf8');
    expect(src).toContain("require('./documentDiscount').foldDiscountLines(storedItems)");
  });
});

describe('the routes', () => {
  const invoices = fs.readFileSync(path.join(__dirname, '../src/routes/invoices.js'), 'utf8');
  const quotes = fs.readFileSync(path.join(__dirname, '../src/routes/quotes.js'), 'utf8');
  const invoiceRoute = invoices.slice(invoices.indexOf("router.post('/:id/discounts'"), invoices.indexOf("router.delete('/:id/discounts/:itemId'"));
  const quoteRoute = quotes.slice(quotes.indexOf("router.post('/:id/discounts'"), quotes.indexOf("router.delete('/:id/items/:itemId'"));

  it('an invoice discount records who and why, on the line and in the audit log', () => {
    expect(invoiceRoute).toContain('discount.reason, req.user?.id ?? null');
    expect(invoiceRoute).toMatch(/auditLog\.log\(\{[\s\S]*reason: discount\.reason/);
    expect(invoiceRoute).toContain("requirePermission('invoices.update')");
  });

  it('an invoice discount is refused once a CFDI exists, on a closed invoice, and below what is already paid', () => {
    expect(invoiceRoute).toContain('assertInvoiceNotTerminal(invoice.status)');
    expect(invoiceRoute).toContain('await assertNoLiveCfdi(exec, invoice.id');
    expect(invoiceRoute).toContain('Number(invoice.total) + delta < Number(invoice.covered)');
    expect(invoiceRoute).toContain("'credit', ?, ?, 'invoice'");
  });

  it('only a discount line can be removed through the discount route', () => {
    const remove = invoices.slice(invoices.indexOf("router.delete('/:id/discounts/:itemId'"), invoices.indexOf("router.post('/:id/items'"));
    expect(remove).toContain('discount_reason IS NOT NULL');
    expect(remove).toContain("action: 'delete'");
  });

  it('a quote discount records who and why and follows the quote onto its invoice', () => {
    expect(quoteRoute).toContain('discount.reason, req.user?.id ?? null');
    expect(quoteRoute).toMatch(/auditLog\.log\(\{[\s\S]*reason: discount\.reason/);
    expect(quoteRoute).toContain('converted_invoice_id');
    expect(quotes).toContain('item.discount_reason || null, item.discount_by || null');
  });
});
