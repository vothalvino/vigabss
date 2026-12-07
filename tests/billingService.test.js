// =============================================================================
// VigaBSS 5.0 — Billing Service Unit Tests
// =============================================================================

jest.mock('../src/services/promotionService', () => require('./helpers/noPromotions'));
jest.mock('../src/config/database', () => ({
  query: jest.fn(),
  execute: jest.fn(),
  getConnection: jest.fn(),
  close: jest.fn(),
  pool: { end: jest.fn() },
}));

const db = require('../src/config/database');
const Organization = require('../src/models/Organization');
const billingService = require('../src/services/billingService');

describe('billingService', () => {
  let mockConnection;

  beforeEach(() => {
    jest.clearAllMocks();
    // resolveTaxContext consults Organization.getLocale only when no rate is
    // found; default it to 'global' so it never consumes a db.query mock.
    jest.spyOn(Organization, 'getLocale').mockResolvedValue('global');
    mockConnection = {
      beginTransaction: jest.fn(),
      execute: jest.fn(),
      // nextInvoiceNumber() reads back LAST_INSERT_ID() via conn.query()
      // (a plain query, not a prepared .execute()) — separate mock queue
      // from mockConnection.execute.
      query: jest.fn().mockResolvedValue([[{ id: 1 }]]),
      commit: jest.fn(),
      rollback: jest.fn(),
      release: jest.fn(),
    };
    db.getConnection.mockResolvedValue(mockConnection);
  });

  // =========================================================================
  // generateBillingPeriod
  // =========================================================================
  describe('generateBillingPeriod', () => {
    const contract = {
      id: 1,
      start_date: '2026-01-01',
      billing_day: 15,
    };

    test('returns existing pending period if one exists', async () => {
      const pendingPeriod = { id: 10, contract_id: 1, status: 'pending', period_start: '2026-03-01', period_end: '2026-03-31' };
      db.query.mockResolvedValueOnce([[pendingPeriod]]);

      const result = await billingService.generateBillingPeriod(contract);
      expect(result).toEqual(pendingPeriod);
      expect(db.query).toHaveBeenCalledTimes(1);
    });

    test('creates new period when no pending period exists', async () => {
      const insertedPeriod = { id: 11, contract_id: 1, status: 'pending', period_start: '2026-01-01', period_end: '2026-01-31' };
      db.query
        .mockResolvedValueOnce([[]])  // no pending
        .mockResolvedValueOnce([[]])  // no last invoiced
        .mockResolvedValueOnce([{ insertId: 11 }])  // INSERT
        .mockResolvedValueOnce([[insertedPeriod]]);  // SELECT

      const result = await billingService.generateBillingPeriod(contract);
      expect(result).toEqual(insertedPeriod);
      expect(db.query).toHaveBeenCalledTimes(4);
    });

    test('creates next period based on last invoiced period', async () => {
      const lastPeriod = { id: 9, period_end: '2026-02-28', status: 'invoiced' };
      const newPeriod = { id: 12, status: 'pending' };

      db.query
        .mockResolvedValueOnce([[]])  // no pending
        .mockResolvedValueOnce([[lastPeriod]])  // last invoiced
        .mockResolvedValueOnce([{ insertId: 12 }])  // INSERT
        .mockResolvedValueOnce([[newPeriod]]);  // SELECT

      const result = await billingService.generateBillingPeriod(contract);
      expect(result).toEqual(newPeriod);

      // Check the INSERT call uses period_start after last period_end
      const insertCall = db.query.mock.calls[2];
      expect(insertCall[0]).toContain('INSERT INTO billing_periods');
    });
  });

  // =========================================================================
  // nextInvoiceNumber (migration 381 — atomic per-org sequence)
  // =========================================================================
  describe('nextInvoiceNumber', () => {
    test('first-ever call for an org: one upsert seeds and advances the row, returns INV-000001', async () => {
      mockConnection.execute.mockResolvedValueOnce([{ affectedRows: 1 }]); // the upsert inserted the row
      mockConnection.query.mockResolvedValueOnce([[{ id: 1 }]]);

      const result = await billingService.nextInvoiceNumber(mockConnection, 42);

      expect(result).toBe('INV-000001');
      // One upsert that takes the exclusive lock at once. INSERT IGNORE then
      // UPDATE took a shared lock first and deadlocked under concurrency
      // (OPS-20, seen on a real database).
      expect(mockConnection.execute).toHaveBeenCalledTimes(1);
      const [sql, params] = mockConnection.execute.mock.calls[0];
      expect(sql).toMatch(/INSERT INTO organization_invoice_sequences \(organization_id, next_number\) VALUES \(\?, LAST_INSERT_ID\(1\) \+ 1\)/);
      expect(sql).toMatch(/ON DUPLICATE KEY UPDATE next_number = LAST_INSERT_ID\(next_number\) \+ 1/);
      expect(sql).not.toMatch(/INSERT IGNORE/);
      expect(params).toEqual([42]);

      expect(mockConnection.query).toHaveBeenCalledWith('SELECT LAST_INSERT_ID() AS id');
    });

    test('increments across repeated calls for the same org (no gaps, no reuse)', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query
        .mockResolvedValueOnce([[{ id: 1 }]])
        .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]) // the organization's number prefix
        .mockResolvedValueOnce([[{ id: 2 }]])
        .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]) // the organization's number prefix
        .mockResolvedValueOnce([[{ id: 3 }]])
        .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]); // the organization's number prefix

      const first = await billingService.nextInvoiceNumber(mockConnection, 42);
      const second = await billingService.nextInvoiceNumber(mockConnection, 42);
      const third = await billingService.nextInvoiceNumber(mockConnection, 42);

      expect([first, second, third]).toEqual(['INV-000001', 'INV-000002', 'INV-000003']);
    });

    test('uses sentinel 0 (not NULL) for a null orgId — single-tenant deployment bucket', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 7 }]]);

      const result = await billingService.nextInvoiceNumber(mockConnection, null);

      expect(result).toBe('INV-000007');
      // Both statements must target the sentinel bucket 0, never NULL — a
      // NULL primary key wouldn't de-duplicate against itself in MySQL.
      expect(mockConnection.execute.mock.calls[0][1]).toEqual([0]);
    });

    test('numbers beyond 999999 grow longer instead of truncating', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 1000000 }]]);

      const result = await billingService.nextInvoiceNumber(mockConnection, 1);

      expect(result).toBe('INV-1000000');
    });

    // Regression test for the bug this migration fixes: the OLD algorithm
    // (`SELECT COUNT(*) FROM invoices WHERE organization_id = ?` then +1)
    // could hand out an already-used number whenever the row count didn't
    // track the highest issued sequence value — e.g. two concurrent callers
    // reading the same COUNT(*) before either INSERT committed, or the count
    // otherwise diverging from the true max in use. nextInvoiceNumber() is
    // structurally immune: it never reads the `invoices` table at all, so
    // nothing about invoices — soft-deleted, voided, or concurrently
    // in-flight — can influence the number it hands out. Two consecutive
    // calls always advance, never repeat.
    test('never queries the invoices table — immune to the COUNT(*)-based reuse bug', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query
        .mockResolvedValueOnce([[{ id: 4 }]])
        .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]) // the organization's number prefix
        .mockResolvedValueOnce([[{ id: 5 }]])
        .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]); // the organization's number prefix

      // Simulates: invoice #4 generated, then (soft-)deleted, then another
      // invoice generated for the same org right after — a COUNT(*)-based
      // scheme reading a post-delete count could have handed out 4 again.
      const afterFirstInvoice = await billingService.nextInvoiceNumber(mockConnection, 9);
      const afterSoftDeleteAndSecondInvoice = await billingService.nextInvoiceNumber(mockConnection, 9);

      expect(afterFirstInvoice).toBe('INV-000004');
      expect(afterSoftDeleteAndSecondInvoice).toBe('INV-000005'); // NOT reused as INV-000004
      expect(afterFirstInvoice).not.toBe(afterSoftDeleteAndSecondInvoice);

      for (const call of mockConnection.execute.mock.calls) {
        expect(call[0]).not.toMatch(/FROM invoices/i);
        expect(call[0]).toContain('organization_invoice_sequences');
      }
    });
  });

  // =========================================================================
  // nextQuoteNumber (migration 389 — atomic per-org sequence, mirrors
  // nextInvoiceNumber/migration 381 exactly; quotes had NO auto-numbering at
  // all before this)
  // =========================================================================
  describe('nextQuoteNumber', () => {
    test('first-ever call for an org: one upsert seeds and advances the row, returns QUO-000001', async () => {
      mockConnection.execute.mockResolvedValueOnce([{ affectedRows: 1 }]); // the upsert inserted the row
      mockConnection.query.mockResolvedValueOnce([[{ id: 1 }]]);

      const result = await billingService.nextQuoteNumber(mockConnection, 42);

      expect(result).toBe('QUO-000001');
      // One upsert, as for invoices (OPS-20).
      expect(mockConnection.execute).toHaveBeenCalledTimes(1);
      const [sql, params] = mockConnection.execute.mock.calls[0];
      expect(sql).toMatch(/INSERT INTO organization_quote_sequences \(organization_id, next_number\) VALUES \(\?, LAST_INSERT_ID\(1\) \+ 1\)/);
      expect(sql).toMatch(/ON DUPLICATE KEY UPDATE next_number = LAST_INSERT_ID\(next_number\) \+ 1/);
      expect(params).toEqual([42]);

      expect(mockConnection.query).toHaveBeenCalledWith('SELECT LAST_INSERT_ID() AS id');
    });

    test('increments across repeated calls for the same org (no gaps, no reuse)', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query
        .mockResolvedValueOnce([[{ id: 1 }]])
        .mockResolvedValueOnce([[{ id: 2 }]])
        .mockResolvedValueOnce([[{ id: 3 }]]);

      const first = await billingService.nextQuoteNumber(mockConnection, 42);
      const second = await billingService.nextQuoteNumber(mockConnection, 42);
      const third = await billingService.nextQuoteNumber(mockConnection, 42);

      expect([first, second, third]).toEqual(['QUO-000001', 'QUO-000002', 'QUO-000003']);
    });

    test('uses sentinel 0 (not NULL) for a null orgId — single-tenant deployment bucket', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 7 }]]);

      const result = await billingService.nextQuoteNumber(mockConnection, null);

      expect(result).toBe('QUO-000007');
      expect(mockConnection.execute.mock.calls[0][1]).toEqual([0]);
    });

    test('numbers beyond 999999 grow longer instead of truncating', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 1000000 }]]);

      const result = await billingService.nextQuoteNumber(mockConnection, 1);

      expect(result).toBe('QUO-1000000');
    });

    test('never queries the quotes table — immune to the COUNT(*)-based reuse bug', async () => {
      mockConnection.execute.mockResolvedValue([{ affectedRows: 1 }]);
      mockConnection.query
        .mockResolvedValueOnce([[{ id: 4 }]])
        .mockResolvedValueOnce([[{ id: 5 }]]);

      const afterFirstQuote = await billingService.nextQuoteNumber(mockConnection, 9);
      const afterSoftDeleteAndSecondQuote = await billingService.nextQuoteNumber(mockConnection, 9);

      expect(afterFirstQuote).toBe('QUO-000004');
      expect(afterSoftDeleteAndSecondQuote).toBe('QUO-000005'); // NOT reused as QUO-000004
      expect(afterFirstQuote).not.toBe(afterSoftDeleteAndSecondQuote);

      for (const call of mockConnection.execute.mock.calls) {
        expect(call[0]).not.toMatch(/FROM quotes/i);
        expect(call[0]).toContain('organization_quote_sequences');
      }
    });
  });

  // =========================================================================
  // resolveLineItemPricing — flexible-generate item shapes (invoices + quotes)
  // =========================================================================
  describe('resolveLineItemPricing (utils/lineItemPricing)', () => {
    const { resolveLineItemPricing } = require('../src/utils/lineItemPricing');
    test('classic unit_price shape', () => {
      expect(resolveLineItemPricing({ quantity: 2, unit_price: 500 }))
        .toEqual({ qty: 2, unitPrice: 500, amount: 1000 });
    });

    test('amount-only shape derives unit_price (regression: was silently a 0.00 line)', () => {
      expect(resolveLineItemPricing({ amount: 100 }))
        .toEqual({ qty: 1, unitPrice: 100, amount: 100 });
      expect(resolveLineItemPricing({ quantity: 4, amount: 100 }))
        .toEqual({ qty: 4, unitPrice: 25, amount: 100 });
    });

    test('both present must agree (±1¢)', () => {
      expect(resolveLineItemPricing({ quantity: 2, unit_price: 500, amount: 1000 }))
        .toEqual({ qty: 2, unitPrice: 500, amount: 1000 });
      expect(() => resolveLineItemPricing({ quantity: 1, unit_price: 1, amount: 999999 }))
        .toThrow(/amount must equal quantity/);
    });

    test('neither unit_price nor amount → validation error', () => {
      expect(() => resolveLineItemPricing({ quantity: 1 }))
        .toThrow(/unit_price \(or amount\) is required/);
    });

    test('an explicit zero stays legal (intentional free line)', () => {
      expect(resolveLineItemPricing({ unit_price: 0 }))
        .toEqual({ qty: 1, unitPrice: 0, amount: 0 });
      expect(resolveLineItemPricing({ amount: 0 }))
        .toEqual({ qty: 1, unitPrice: 0, amount: 0 });
    });
  });

  // =========================================================================
  // applyLineItemToTotals — delta applied when POST /invoices/:id/items adds
  // a line (never a recompute-from-lines: manual invoices have no lines)
  // =========================================================================
  describe('applyLineItemToTotals', () => {
    test('adds the line amount + its tax as SQL-side deltas and returns the total delta', async () => {
      const exec = jest.fn().mockResolvedValue([{ affectedRows: 1 }]);
      const delta = await billingService.applyLineItemToTotals(exec, 42, '0.1600', 50);
      expect(delta).toBe(58); // 50 + 16% tax
      const [sql, params] = exec.mock.calls[0];
      expect(sql).toContain('subtotal = subtotal + ?');
      expect(sql).toContain('tax_amount = tax_amount + ?');
      expect(sql).toContain('total = total + ?');
      expect(params).toEqual([50, 8, 58, 42]);
    });

    test('treats a percent-style tax_rate (manual invoices) as percent, never 100x', async () => {
      // POST /invoices allows tax_rate up to 100; a user entering "8" means
      // 8%, and DECIMAL(5,4) can store it. 50 × 8 as a FRACTION would be 400
      // of tax — the normalization makes it 4.
      const exec = jest.fn().mockResolvedValue([{ affectedRows: 1 }]);
      const delta = await billingService.applyLineItemToTotals(exec, 42, '8.0000', 50);
      expect(delta).toBe(54);
      expect(exec.mock.calls[0][1]).toEqual([50, 4, 54, 42]);
    });

    test('NULL/zero tax_rate adds the bare amount', async () => {
      const exec = jest.fn().mockResolvedValue([{ affectedRows: 1 }]);
      const delta = await billingService.applyLineItemToTotals(exec, 42, null, 25.5);
      expect(delta).toBe(25.5);
      expect(exec.mock.calls[0][1]).toEqual([25.5, 0, 25.5, 42]);
    });
  });

  // =========================================================================
  // generateInvoice
  // =========================================================================
  describe('generateInvoice', () => {
    const billingPeriod = { id: 10, period_start: '2026-03-01', period_end: '2026-03-31' };
    const contract = { id: 1, client_id: 100, price_override: null, tax_rate_id: null };
    const plan = { id: 7, name: 'Basic 50Mbps', price: '500.00', currency: 'MXN', trial_days: null, overage_mode: 'none' }; // a plans row
    const orgId = 42;

    test('creates invoice with correct totals inside a transaction', async () => {
      // Billing period lock (FOR UPDATE) + Tax rate lookup
      // rate = 0.1600 (16%) — DECIMAL(5,4) per schema/migration 121 seed; a
      // realistic rate is essential here: an old test mocking rate '16.00'
      // (a whole percent, impossible per the column's 0-1 validation range) let
      // the pre-fix `subtotal * taxPct` formula coincidentally produce the
      // same 80.00 this test expects, masking a 100x tax-amount bug.
      mockConnection.execute
        .mockResolvedValueOnce([[{ id: 10, status: 'pending' }]])  // FOR UPDATE lock
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        .mockResolvedValueOnce([[{ id: 1, rate: '0.1600', is_default: true }]])  // tax rate
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 50 }])  // INSERT invoice
        .mockResolvedValueOnce([])  // INSERT line item
        .mockResolvedValueOnce([[]])  // contract addons (none)
        .mockResolvedValueOnce([])  // UPDATE billing_period
        .mockResolvedValueOnce([]);  // INSERT ledger debit
      mockConnection.query.mockResolvedValueOnce([[{ id: 6 }]]);  // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      db.query.mockResolvedValueOnce([[{ id: 50, total: '580.00', status: 'issued' }]]);  // findById

      const result = await billingService.generateInvoice(billingPeriod, contract, plan, orgId);

      expect(mockConnection.beginTransaction).toHaveBeenCalled();
      expect(mockConnection.commit).toHaveBeenCalled();
      expect(mockConnection.release).toHaveBeenCalled();
      expect(result).toEqual({ id: 50, total: '580.00', status: 'issued' });

      // 500 subtotal @ 16% -> 80.00 tax, 580.00 total. Assert directly on the
      // INSERT INTO invoices params (found by SQL, robust to query-count changes)
      // so this fails if the tax formula regresses.
      const invoiceInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoices/.test(sql))[1];
      expect(invoiceInsert[3]).toBe('INV-000006'); // invoice_number from nextInvoiceNumber()
      expect(invoiceInsert[4]).toBe(500);   // subtotal
      expect(invoiceInsert[5]).toBe(80);    // tax_amount
      expect(invoiceInsert[6]).toBe(580);   // total
    });

    test('line description formats DATE-column Date objects as YYYY-MM-DD (never raw)', async () => {
      // mysql2 returns DATE columns as JS Date objects — interpolated raw they
      // print "Wed Aug 12 2026 00:00:00 GMT+0000 (…)" on the invoice/PDF.
      const datePeriod = {
        id: 10,
        period_start: new Date('2026-08-12T00:00:00Z'),
        period_end: new Date('2026-09-11T00:00:00Z'),
      };
      mockConnection.execute
        .mockResolvedValueOnce([[{ id: 10, status: 'pending' }]])
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        .mockResolvedValueOnce([[]])  // no tax rate
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 52 }])
        .mockResolvedValueOnce([])  // INSERT line item
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 7 }]]);
      db.query.mockResolvedValueOnce([[{ id: 52, total: '500.00' }]]);

      await billingService.generateInvoice(datePeriod, contract, plan, orgId);

      const itemInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoice_items/.test(sql))[1];
      expect(itemInsert[1]).toBe('Basic 50Mbps — 2026-08-12 to 2026-09-11');
      expect(itemInsert[1]).not.toMatch(/GMT|Coordinated/);
    });

    test('rolls back transaction on error', async () => {
      // FOR UPDATE lock succeeds, then next call fails
      mockConnection.execute
        .mockResolvedValueOnce([[{ id: 10, status: 'pending' }]])  // FOR UPDATE lock
        .mockRejectedValueOnce(new Error('DB error'));

      await expect(
        billingService.generateInvoice(billingPeriod, contract, plan, orgId),
      ).rejects.toThrow('DB error');

      expect(mockConnection.rollback).toHaveBeenCalled();
      expect(mockConnection.release).toHaveBeenCalled();
    });

    test('uses price_override when set', async () => {
      const overrideContract = { ...contract, price_override: '450.00' };

      mockConnection.execute
        .mockResolvedValueOnce([[{ id: 10, status: 'pending' }]])  // FOR UPDATE lock
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        .mockResolvedValueOnce([[]])  // no tax rate
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 51 }])  // INSERT invoice
        .mockResolvedValueOnce([])  // INSERT line item
        .mockResolvedValueOnce([[]])  // contract addons
        .mockResolvedValueOnce([])  // UPDATE billing_period
        .mockResolvedValueOnce([]);  // INSERT ledger debit
      mockConnection.query.mockResolvedValueOnce([[{ id: 1 }]]);  // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      db.query.mockResolvedValueOnce([[{ id: 51, total: '450.00' }]]);

      await billingService.generateInvoice(billingPeriod, overrideContract, plan, orgId);

      // Verify the invoice INSERT used the override price
      const invoiceInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoices/.test(sql));
      expect(invoiceInsert[1]).toContain(450);
    });

    test('adds contract addon line items AND folds them into totals + ledger', async () => {
      const addon = { plan_addon_id: 5, addon_name: 'Static IP', addon_price: '100.00', unit_price: null, quantity: 2 };

      mockConnection.execute
        .mockResolvedValueOnce([[{ id: 10, status: 'pending' }]])  // FOR UPDATE lock
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        .mockResolvedValueOnce([[]])  // no tax rate
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 52 }])  // INSERT invoice
        .mockResolvedValueOnce([])  // INSERT plan line item
        .mockResolvedValueOnce([[addon]])  // contract addons
        .mockResolvedValueOnce([])  // INSERT addon line item
        .mockResolvedValueOnce([])  // UPDATE invoices totals (fold in addons)
        .mockResolvedValueOnce([])  // UPDATE billing_period
        .mockResolvedValueOnce([]);  // INSERT ledger debit
      mockConnection.query.mockResolvedValueOnce([[{ id: 1 }]]);  // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      db.query.mockResolvedValueOnce([[{ id: 52, total: '700.00' }]]);

      await billingService.generateInvoice(billingPeriod, contract, plan, orgId);

      // 11 = the 11 original conn.execute calls + the client-exemption lookup,
      // less one now that the invoice number is a single upsert (OPS-20).
      expect(mockConnection.execute).toHaveBeenCalledTimes(11);
      // Regression (DR-drill finding): addon lines used to be inserted WITHOUT
      // ever reaching the stored totals or the ledger — every contract with an
      // active addon under-billed. Plan 500 + addon 2×100 = 700, no tax rate.
      const totalsCall = mockConnection.execute.mock.calls.find(
        ([sql]) => sql.includes('UPDATE invoices SET subtotal'),
      );
      expect(totalsCall[1]).toEqual([700, 0, 700, 52]);
      const ledgerCall = mockConnection.execute.mock.calls.find(
        ([sql]) => sql.includes('client_balance_ledger'),
      );
      expect(ledgerCall[1][2]).toBe(700); // debit = FINAL total incl. addons
    });
  });

  // =========================================================================
  // resolveTaxContext — the shared IVA/exemption resolver
  // =========================================================================
  describe('resolveTaxContext', () => {
    test('exempt client → 0% / Exento, and no rate lookup happens', async () => {
      const exec = jest.fn().mockResolvedValueOnce([[{ tax_exempt: 1 }]]);
      const r = await billingService.resolveTaxContext(exec, { orgId: 5, clientId: 100 });
      expect(r).toEqual({ rate: 0, taxRateId: null, exempt: true });
      expect(exec).toHaveBeenCalledTimes(1); // client lookup only
    });

    test('non-exempt client uses the org default rate', async () => {
      const exec = jest.fn()
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])        // client
        .mockResolvedValueOnce([[{ id: 3, rate: '0.1600' }]]); // default rate
      const r = await billingService.resolveTaxContext(exec, { orgId: 5, clientId: 100 });
      expect(r).toEqual({ rate: 0.16, taxRateId: 3, exempt: false });
    });

    test('honors an explicit contract tax_rate_id', async () => {
      const exec = jest.fn()
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])
        .mockResolvedValueOnce([[{ id: 9, rate: '0.0800' }]]);
      const r = await billingService.resolveTaxContext(exec, { orgId: 5, clientId: 100, contractTaxRateId: 9 });
      expect(r).toEqual({ rate: 0.08, taxRateId: 9, exempt: false });
      // id, org (explicit-id branch), org (default branch), id (ORDER BY).
      // The org now appears TWICE: the explicit-id branch used to be a bare
      // `WHERE id = ?` with no org, status or soft-delete predicate, so a
      // caller-supplied tax_rate_id resolved across tenants.
      expect(exec.mock.calls[1][1]).toEqual([9, 5, 5, 9]);
    });

    test('MX org with no configured rate → 16% IVA safety net (never silently 0%)', async () => {
      jest.spyOn(Organization, 'getLocale').mockResolvedValue('MX');
      const exec = jest.fn()
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])
        .mockResolvedValueOnce([[]]); // no rate
      const r = await billingService.resolveTaxContext(exec, { orgId: 5, clientId: 100 });
      expect(r).toEqual({ rate: 0.16, taxRateId: null, exempt: false });
    });

    test('non-MX org with no rate → 0% (unchanged behavior)', async () => {
      jest.spyOn(Organization, 'getLocale').mockResolvedValue('global');
      const exec = jest.fn()
        .mockResolvedValueOnce([[{ tax_exempt: 0, locale: 'global' }]])
        .mockResolvedValueOnce([[]]);
      const r = await billingService.resolveTaxContext(exec, { orgId: 5, clientId: 100 });
      expect(r).toEqual({ rate: 0, taxRateId: null, exempt: false });
    });

    test('single-tenant / MX client: client.locale=MX with no rate → 16%, even when org locale is not MX or org is NULL', async () => {
      // getLocale is never consulted when orgId is null (short-circuited).
      const exec = jest.fn()
        .mockResolvedValueOnce([[{ tax_exempt: 0, locale: 'MX' }]])  // client is MX
        .mockResolvedValueOnce([[]]);                                 // no configured rate
      const r = await billingService.resolveTaxContext(exec, { orgId: null, clientId: 100 });
      expect(r).toEqual({ rate: 0.16, taxRateId: null, exempt: false });
    });

    test('no clientId → skips the exemption lookup entirely', async () => {
      const exec = jest.fn().mockResolvedValueOnce([[{ id: 3, rate: '0.1600' }]]);
      const r = await billingService.resolveTaxContext(exec, { orgId: 5 });
      expect(r).toEqual({ rate: 0.16, taxRateId: 3, exempt: false });
      expect(exec).toHaveBeenCalledTimes(1); // rate lookup only
    });
  });

  // =========================================================================
  // createOneOffInvoice
  // =========================================================================
  describe('createOneOffInvoice', () => {
    test('creates a one-off issued invoice inside a transaction (tax_rates.rate is a FRACTION, not a whole percent)', async () => {
      db.query
        .mockResolvedValueOnce([[{ currency: 'MXN' }]])  // Organization.getCurrency
        .mockResolvedValueOnce([[{ id: 60, total: '580.00', status: 'issued' }]]);  // Invoice.findById

      mockConnection.execute
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        // rate = 0.1600 (16%) — DECIMAL(5,4) per schema/migration 121 seed; a
        // realistic rate is essential here: an old test mocking rate '16.00'
        // (an impossible 1600%, DECIMAL(5,4) tops out at 9.9999) combined with
        // the pre-fix `subtotal * taxPct` formula coincidentally produced the
        // same 80.00 this test expects, masking a 100x tax-amount bug.
        .mockResolvedValueOnce([[{ id: 1, rate: '0.1600', is_default: true }]])  // tax rate
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 60 }])  // INSERT invoice
        .mockResolvedValueOnce([])  // INSERT invoice_items
        .mockResolvedValueOnce([]);  // INSERT ledger debit
      mockConnection.query.mockResolvedValueOnce([[{ id: 6 }]]);  // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      const result = await billingService.createOneOffInvoice({
        orgId: 42, clientId: 100, contractId: 900, description: 'Installation fee', amount: 500,
      });

      expect(mockConnection.beginTransaction).toHaveBeenCalled();
      expect(mockConnection.commit).toHaveBeenCalled();
      expect(mockConnection.release).toHaveBeenCalled();
      expect(result).toEqual({ id: 60, total: '580.00', status: 'issued' });

      const invoiceInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoices/.test(sql));
      expect(invoiceInsert[0]).toContain('INSERT INTO invoices');
      // 500 subtotal @ 16% -> 80.00 tax, 580.00 total. tax_rate column stores
      // the fraction (0.16), matching what the frontend renders as rate*100.
      expect(invoiceInsert[1]).toEqual([42, 100, 900, 'INV-000006', 500, 80, 580, 'MXN', 0.16, 1, expect.any(Date), expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);

      const itemInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoice_items/.test(sql));
      expect(itemInsert[0]).toContain('INSERT INTO invoice_items');
      // Trailing null = inventory_item_id (Inventory Phase 3, migration 391)
      // — this call didn't pass inventoryItemId, so the line isn't product-linked.
      expect(itemInsert[1]).toEqual([60, 'Installation fee', 500, 500, null]);
    });

    test('defaults contract_id to null and 0% tax when the org has no default tax rate', async () => {
      db.query
        .mockResolvedValueOnce([[{ currency: 'USD' }]])
        .mockResolvedValueOnce([[{ id: 61, total: '500.00' }]]);

      mockConnection.execute
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        .mockResolvedValueOnce([[]])  // no default tax rate
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 61 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 1 }]]);  // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      await billingService.createOneOffInvoice({
        orgId: 7, clientId: 200, description: 'Installation fee', amount: 500,
      });

      // Non-MX org (getLocale spied 'global') with no default rate → 0% tax, unchanged.
      const invoiceInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoices/.test(sql));
      expect(invoiceInsert[1]).toEqual([7, 200, null, 'INV-000001', 500, 0, 500, 'USD', 0, null, expect.any(Date), expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
    });

    test('uses the currency override instead of Organization.getCurrency when provided', async () => {
      db.query.mockResolvedValueOnce([[{ id: 62, total: '116.00' }]]);  // Invoice.findById (no getCurrency call expected)

      mockConnection.execute
        .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
        .mockResolvedValueOnce([[{ id: 1, rate: '0.1600' }]])
        .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
        .mockResolvedValueOnce([{ insertId: 62 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]);
      mockConnection.query.mockResolvedValueOnce([[{ id: 1 }]]);  // nextInvoiceNumber: SELECT LAST_INSERT_ID()

      await billingService.createOneOffInvoice({
        orgId: 7, clientId: 200, description: 'Installation fee', amount: 100, currency: 'GTQ',
        // Credit is covered by tests/clientCredit.test.js; off here so the
        // only db.query is the read-back.
        applyCredit: false,
      });

      // Only ONE db.query call (Invoice.findById) — Organization.getCurrency
      // was never invoked because a currency override was supplied, and the
      // client-exemption + tax-rate reads go through conn.execute, not db.query.
      expect(db.query).toHaveBeenCalledTimes(1);
      const invoiceInsert = mockConnection.execute.mock.calls.find(([sql]) => /INSERT INTO invoices/.test(sql));
      expect(invoiceInsert[1]).toEqual([7, 200, null, 'INV-000001', 100, 16, 116, 'GTQ', 0.16, 1, expect.any(Date), expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
    });

    test('external-conn mode reuses the caller-owned connection: no begin/commit/release, reads back via the same conn', async () => {
      const externalConn = {
        beginTransaction: jest.fn(),
        execute: jest.fn()
          .mockResolvedValueOnce([[{ tax_exempt: 0 }]])  // resolveTaxContext: client exemption
          .mockResolvedValueOnce([[{ id: 1, rate: '0.1600' }]])
          .mockResolvedValueOnce([{ affectedRows: 0 }])  // nextInvoiceNumber: the sequence upsert
          .mockResolvedValueOnce([{ insertId: 70 }])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]),
        // Two conn.query() calls happen on this connection: first
        // nextInvoiceNumber's SELECT LAST_INSERT_ID(), then the "read back
        // through the same conn" SELECT once the invoice row exists.
        query: jest.fn()
          .mockResolvedValueOnce([[{ id: 1 }]])
          .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]) // the organization's number prefix
          .mockResolvedValueOnce([[{ id: 70, total: '580.00', status: 'issued' }]]),
        commit: jest.fn(),
        rollback: jest.fn(),
        release: jest.fn(),
      };

      const result = await billingService.createOneOffInvoice({
        orgId: 42, clientId: 100, description: 'Installation fee', amount: 500, currency: 'MXN', conn: externalConn,
      });

      expect(db.getConnection).not.toHaveBeenCalled();
      expect(externalConn.beginTransaction).not.toHaveBeenCalled();
      expect(externalConn.commit).not.toHaveBeenCalled();
      expect(externalConn.release).not.toHaveBeenCalled();
      // Read back through the SAME connection (not db.query/Invoice.findById)
      // so an uncommitted row the caller hasn't committed yet is visible.
      expect(externalConn.query).toHaveBeenCalledWith('SELECT * FROM invoices WHERE id = ?', [70]);
      expect(result).toEqual({ id: 70, total: '580.00', status: 'issued' });
    });

    test('inventoryItemId (Inventory Phase 3, migration 391): invoice_items carries it AND drawdownForSale decrements stock exactly once, inside the same transaction', async () => {
      const externalConn = {
        beginTransaction: jest.fn(),
        execute: jest.fn()
          .mockResolvedValueOnce([[{ tax_exempt: 0 }]])            // resolveTaxContext: client exemption
          .mockResolvedValueOnce([[{ id: 1, rate: '0.1600' }]])   // tax rate
          .mockResolvedValueOnce([{ affectedRows: 0 }])            // nextInvoiceNumber: the sequence upsert
          .mockResolvedValueOnce([{ insertId: 80 }])               // INSERT invoice
          .mockResolvedValueOnce([])                               // INSERT invoice_items
          .mockResolvedValueOnce([[{ id: 500 }]])                  // drawdownForSale: resolveOrCreateStockRow (existing row found)
          .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]) // the organization's number prefix
          .mockResolvedValueOnce([{ affectedRows: 1 }])            // drawdownForSale: UPDATE inventory_stock (decrement)
          .mockResolvedValueOnce([{ insertId: 900 }])              // drawdownForSale: INSERT inventory_transactions
          .mockResolvedValueOnce([]),                              // INSERT client_balance_ledger
        query: jest.fn()
          .mockResolvedValueOnce([[{ id: 1 }]])                    // nextInvoiceNumber: SELECT LAST_INSERT_ID()
          .mockResolvedValueOnce([[{ number_prefix: null, locale: 'global' }]]) // the organization's number prefix
          .mockResolvedValueOnce([[{ id: 80, total: '150.00', status: 'issued' }]]), // read back
        commit: jest.fn(),
        rollback: jest.fn(),
        release: jest.fn(),
      };

      const result = await billingService.createOneOffInvoice({
        orgId: 42, clientId: 100, contractId: 900, description: 'Equipment sale: ONU-X (SN ABC123)',
        amount: 150, currency: 'MXN', conn: externalConn, inventoryItemId: 7, performedBy: 5,
      });

      expect(result).toEqual({ id: 80, total: '150.00', status: 'issued' });

      const itemInsert = externalConn.execute.mock.calls.find(([sql]) => /INSERT INTO invoice_items/.test(sql));
      expect(itemInsert[1]).toEqual([80, 'Equipment sale: ONU-X (SN ABC123)', 150, 150, 7]);

      const drawdownUpdate = externalConn.execute.mock.calls.find(([sql]) => /UPDATE inventory_stock SET quantity = quantity - \?/.test(sql));
      expect(drawdownUpdate[1]).toEqual([1, 500]);

      const ledgerInsert = externalConn.execute.mock.calls.find(([sql]) => /INSERT INTO inventory_transactions/.test(sql));
      expect(ledgerInsert[0]).toContain("'sell_to_client'");
      expect(ledgerInsert[1]).toEqual([500, 1, 150, 100, 80, 5, 'INV-000001']);

      // Exactly ONE stock decrement — proves installEquipment's "buy" path
      // (which composes createOneOffInvoice with inventoryItemId) never
      // double-decrements: this is the ONLY place stock moves.
      const stockUpdateCalls = externalConn.execute.mock.calls.filter(
        c => typeof c[0] === 'string' && c[0].includes('UPDATE inventory_stock'),
      );
      expect(stockUpdateCalls).toHaveLength(1);
    });

    test('external-conn mode propagates the raw error without rollback/release (caller owns the transaction)', async () => {
      const externalConn = {
        beginTransaction: jest.fn(),
        execute: jest.fn().mockRejectedValueOnce(new Error('trigger SIGNAL 45000')),
        query: jest.fn(),
        commit: jest.fn(),
        rollback: jest.fn(),
        release: jest.fn(),
      };

      await expect(billingService.createOneOffInvoice({
        orgId: 42, clientId: 100, description: 'fee', amount: 100, currency: 'MXN', conn: externalConn,
      })).rejects.toThrow('trigger SIGNAL 45000'); // raw error, NOT wrapped in InvoiceGenerationError

      expect(externalConn.rollback).not.toHaveBeenCalled();
      expect(externalConn.release).not.toHaveBeenCalled();
    });

    test('rolls back and wraps the error on failure (own-connection mode)', async () => {
      db.query.mockResolvedValueOnce([[{ currency: 'MXN' }]]);
      mockConnection.execute.mockRejectedValueOnce(new Error('DB error'));

      await expect(billingService.createOneOffInvoice({
        orgId: 42, clientId: 100, description: 'Installation fee', amount: 100,
      })).rejects.toThrow(/Failed to create one-off invoice/);

      expect(mockConnection.rollback).toHaveBeenCalled();
      expect(mockConnection.release).toHaveBeenCalled();
    });
  });

  // =========================================================================
  // recordPaymentCredit
  // =========================================================================
  describe('recordPaymentCredit', () => {
    test('inserts credit entry into client_balance_ledger', async () => {
      const payment = { id: 77, client_id: 100, amount: '500.00', currency: 'MXN', reference_number: 'PAY-001' };
      db.query.mockResolvedValueOnce([{ insertId: 1 }]);

      await billingService.recordPaymentCredit(payment, 42);

      expect(db.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO client_balance_ledger'),
        expect.arrayContaining([100, 42, '500.00', 'MXN', 77]),
      );
    });

    test('falls back to the organization currency (not a hardcoded USD) when payment has no currency', async () => {
      const payment = { id: 78, client_id: 101, amount: '100.00', reference_number: null };
      db.query
        .mockResolvedValueOnce([[{ currency: 'MXN' }]]) // Organization.getCurrency
        .mockResolvedValueOnce([{ insertId: 2 }]);       // INSERT INTO client_balance_ledger

      await billingService.recordPaymentCredit(payment, 42);

      expect(db.query).toHaveBeenLastCalledWith(
        expect.stringContaining('INSERT INTO client_balance_ledger'),
        expect.arrayContaining(['MXN']),
      );
    });
  });

  // =========================================================================
  // reversePaymentCredit
  // =========================================================================
  describe('reversePaymentCredit', () => {
    test('deletes the payment credit entry from client_balance_ledger', async () => {
      db.query.mockResolvedValueOnce([{ affectedRows: 1 }]);

      await billingService.reversePaymentCredit(77);

      expect(db.query).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM client_balance_ledger'),
        [77],
      );
      const sql = db.query.mock.calls[0][0];
      expect(sql).toContain("reference_type = 'payment'");
      expect(sql).toContain('reference_id = ?');
    });
  });

  // =========================================================================
  // reversePaymentAllocations
  // =========================================================================
  describe('reversePaymentAllocations', () => {
    test('soft-deletes allocations and reverts an over-covered invoice to issued', async () => {
      db.query
        .mockResolvedValueOnce([[{ invoice_id: 5 }]])                       // distinct invoice ids
        .mockResolvedValueOnce([{ affectedRows: 1 }])                       // soft-delete allocations
        .mockResolvedValueOnce([[{ total: '580.00', allocated: '0.00' }]])  // refreshInvoicePaidStatus SELECT
        .mockResolvedValueOnce([{ affectedRows: 1 }]);                      // UPDATE invoices -> issued

      await billingService.reversePaymentAllocations(99);

      expect(db.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE payment_allocations SET deleted_at = NOW()'),
        [99],
      );
      const updateInvoiceSql = db.query.mock.calls[3][0];
      expect(updateInvoiceSql).toContain("status = 'issued'");
      expect(updateInvoiceSql).toContain('paid_at = NULL');
    });

    test('no-ops when the payment has no live allocations', async () => {
      db.query.mockResolvedValueOnce([[]]);
      await billingService.reversePaymentAllocations(99);
      expect(db.query).toHaveBeenCalledTimes(1);
    });
  });

  // =========================================================================
  // calculateProration
  // =========================================================================
  describe('calculateProration', () => {
    test('calculates proration for upgrade mid-cycle', () => {
      const result = billingService.calculateProration({
        oldPrice: 500,
        newPrice: 800,
        changeDate: '2026-01-16',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
      });

      expect(result.totalDays).toBe(31);
      expect(result.daysRemaining).toBe(16);
      expect(result.credit).toBeGreaterThan(0);
      expect(result.charge).toBeGreaterThan(0);
      expect(result.net).toBeGreaterThan(0);  // Upgrade → net positive
    });

    test('calculates proration for downgrade mid-cycle', () => {
      const result = billingService.calculateProration({
        oldPrice: 800,
        newPrice: 500,
        changeDate: '2026-01-16',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
      });

      expect(result.net).toBeLessThan(0);  // Downgrade → net negative (credit)
    });

    test('returns zero proration at end of period', () => {
      const result = billingService.calculateProration({
        oldPrice: 500,
        newPrice: 800,
        changeDate: '2026-02-01',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
      });

      expect(result.daysRemaining).toBe(0);
      expect(result.credit).toBe(0);
      expect(result.charge).toBe(0);
      expect(result.net).toBe(0);
    });

    test('handles same price (no net change)', () => {
      const result = billingService.calculateProration({
        oldPrice: 500,
        newPrice: 500,
        changeDate: '2026-01-16',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
      });

      expect(result.net).toBe(0);
    });

    test('handles change on first day of period', () => {
      const result = billingService.calculateProration({
        oldPrice: 500,
        newPrice: 800,
        changeDate: '2026-01-01',
        periodStart: '2026-01-01',
        periodEnd: '2026-01-31',
      });

      expect(result.daysRemaining).toBe(31);
      // Full month: credit=500, charge=800, net=300
      expect(result.credit).toBeCloseTo(500, 0);
      expect(result.charge).toBeCloseTo(800, 0);
      expect(result.net).toBeCloseTo(300, 0);
    });
  });
});
