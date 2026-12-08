// The client ledger carries a charge equal to the total of every live invoice.
const fs = require('fs');
const path = require('path');
const { syncInvoiceLedger } = require('../src/services/invoiceLedgerService');

function run(invoice, posted) {
  const inserts = [];
  const exec = jest.fn(async (sql, params) => {
    if (sql.includes('FROM invoices')) return [invoice ? [invoice] : []];
    if (sql.includes('SUM(')) return [[posted]];
    if (sql.startsWith('INSERT INTO client_balance_ledger')) { inserts.push(params); return [{ insertId: 1 }]; }
    throw new Error('unexpected: ' + sql);
  });
  return syncInvoiceLedger(exec, 9, 1, { label: 'edited' }).then((diff) => ({ diff, inserts }));
}
const inv = (over = {}) => ({ id: 9, client_id: 5, invoice_number: 'INV-9', status: 'issued', total: '232.00', currency: 'MXN', ...over });

describe('syncInvoiceLedger', () => {
  it('charges an issued invoice that has nothing in the ledger', async () => {
    const { diff, inserts } = await run(inv(), { n: 0, net: '0' });
    expect(diff).toBe(232);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].slice(0, 7)).toEqual([5, 1, 'debit', 232, 'MXN', 9, 'Invoice INV-9']);
  });

  it('posts nothing when the charge is already there', async () => {
    const { diff, inserts } = await run(inv({ status: 'paid' }), { n: 1, net: '232.00' });
    expect(diff).toBe(0);
    expect(inserts).toEqual([]);
  });

  it('moves the charge when the total was edited, up or down', async () => {
    const up = await run(inv({ total: '300.00' }), { n: 1, net: '232.00' });
    expect(up.inserts[0].slice(2, 4)).toEqual(['debit', 68]);
    expect(up.inserts[0][6]).toBe('Invoice INV-9 — edited');
    const down = await run(inv({ total: '200.00' }), { n: 1, net: '232.00' });
    expect(down.inserts[0].slice(2, 4)).toEqual(['credit', 32]);
  });

  it('leaves drafts, void and cancelled invoices and unknown ids alone', async () => {
    for (const status of ['draft', 'void', 'cancelled']) {
      expect((await run(inv({ status }), { n: 0, net: '0' })).inserts).toEqual([]);
    }
    expect((await run(null, { n: 0, net: '0' })).inserts).toEqual([]);
  });
});

describe('every way of making an issued invoice charges the ledger', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  it('creating one directly, issuing a draft, and converting a quote', () => {
    const invoices = read('src/routes/invoices.js');
    expect(invoices).toContain('await invoiceLedger.syncInvoiceLedger(conn.execute.bind(conn), invoiceId, req.orgId);');
    expect(invoices).toContain("await invoiceLedger.syncInvoiceLedger(exec, record.id, req.orgId, { label: 'edited' });");
    expect(read('src/routes/quotes.js')).toContain("syncInvoiceLedger(conn.execute.bind(conn), invoiceId, req.orgId);");
  });
  it('the migration charges only what is missing', () => {
    const sql = read('database/migrations/064_invoice_ledger_charges.sql');
    expect(sql).toContain("i.status IN ('issued', 'sent', 'overdue', 'paid')");
    expect(sql).toContain('i.total - COALESCE(l.net, 0) > 0.005');
    expect(sql).toContain('WHERE NOT EXISTS');
  });
});
