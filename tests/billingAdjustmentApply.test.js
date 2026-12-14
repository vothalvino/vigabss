// =============================================================================
// Billing adjustments that change what the client owes: a credit issues a
// credit note (and its egreso when the invoice is stamped), a charge issues an
// invoice.
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn(), getConnection: jest.fn() }));
jest.mock('../src/services/auditLog', () => ({ log: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/billingService', () => ({
  invoiceTaxFraction: (r) => { const n = parseFloat(r) || 0; return n > 1 ? n / 100 : n; },
  resolveTaxContext: jest.fn(),
  nextCreditNoteNumber: jest.fn(),
  createOneOffInvoice: jest.fn(),
}));
jest.mock('../src/services/businessEvents', () => ({ emitInvoiceCreated: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/clientBalanceService', () => ({ computeClientBalance: jest.fn() }));
jest.mock('../src/services/creditNoteApplicationService', () => ({ syncApplication: jest.fn().mockResolvedValue(0) }));
jest.mock('../src/services/creditNoteCfdiService', () => ({ stampCreditNote: jest.fn() }));
jest.mock('../src/services/creditNoteLedgerService', () => ({ syncCreditNoteLedger: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/models/Organization', () => ({ getCurrency: jest.fn().mockResolvedValue('MXN') }));

const db = require('../src/config/database');
const auditLog = require('../src/services/auditLog');
const billingService = require('../src/services/billingService');
const businessEvents = require('../src/services/businessEvents');
const clientBalanceService = require('../src/services/clientBalanceService');
const creditNoteApplicationService = require('../src/services/creditNoteApplicationService');
const creditNoteCfdiService = require('../src/services/creditNoteCfdiService');
const creditNoteLedgerService = require('../src/services/creditNoteLedgerService');
const service = require('../src/services/billingAdjustmentService');

const INVOICE = { id: 20, invoice_number: 'INV-0020', status: 'issued', total: '580.00', tax_rate: '0.1600', tax_rate_id: 3, currency: 'MXN', contract_id: 8, open_amount: '580.00' };
let conn;
let state;

/** One answer for both the connection and the pool, driven by `state`. */
function answer(sql, params) {
  if (/FROM organization_settings/.test(sql)) return [Object.entries(state.settings).map(([setting_key, setting_value]) => ({ setting_key, setting_value }))];
  if (/FROM invoices i\s+WHERE i\.id = \?/.test(sql)) return [state.invoice ? [state.invoice] : []];
  if (/AS credited FROM credit_notes cn/.test(sql)) return [[{ credited: state.credited }]];
  if (/FROM cfdi_documents d/.test(sql)) return [state.stamped ? [{ id: 1 }] : []];
  if (/INSERT INTO credit_notes/.test(sql)) { state.noteInsert = params; return [{ insertId: 31 }]; }
  if (/INSERT INTO billing_adjustments/.test(sql)) {
    const cols = sql.match(/\(([^)]+)\) VALUES/)[1].split(',').map((c) => c.trim().replace(/`/g, ''));
    state.adjustment = { id: 9, ...Object.fromEntries(cols.map((c, i) => [c, params[i]])) };
    return [{ insertId: 9 }];
  }
  if (/FROM billing_adjustments WHERE id = \?/.test(sql)) return [[state.adjustment]];
  throw new Error(`unexpected SQL: ${sql}`);
}

beforeEach(() => {
  jest.clearAllMocks();
  state = { settings: {}, invoice: { ...INVOICE }, credited: 0, stamped: false };
  conn = {
    beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn().mockResolvedValue(undefined), release: jest.fn(),
    query: jest.fn(async (sql, params) => answer(sql, params)),
  };
  db.getConnection.mockResolvedValue(conn);
  db.query.mockImplementation(async (sql, params) => answer(sql, params));
  billingService.nextCreditNoteNumber.mockResolvedValue('NC-000031');
  billingService.resolveTaxContext.mockResolvedValue({ rate: 0.16, taxRateId: 3 });
  billingService.createOneOffInvoice.mockResolvedValue({ id: 77, invoice_number: 'INV-0077', total: '116.00' });
  creditNoteCfdiService.stampCreditNote.mockResolvedValue({ stamped: true });
});

const credit = (over = {}) => service.apply({
  orgId: 42, clientId: 5, invoiceId: 20, adjustmentType: 'discount', amountDelta: 116, reason: 'Goodwill', userId: 1, ...over,
});

describe('a credit on an invoice', () => {
  test('issues a credit note at the invoice\'s tax rate, applies it and records the adjustment in one transaction', async () => {
    const result = await credit();
    // organization, client, invoice, contract, number, date, reason, subtotal, rate, rate id, tax, total, currency, notes, user
    const [org, client, invoice, contract, number, , reason, subtotal, rate, rateId, tax, total, currency, notes, user] = state.noteInsert;
    expect({ org, client, invoice, contract, number, reason, subtotal, rate, rateId, tax, total, currency, notes, user }).toEqual({
      org: 42, client: 5, invoice: 20, contract: 8, number: 'NC-000031', reason: 'promotional_credit',
      subtotal: 100, rate: 0.16, rateId: 3, tax: 16, total: 116, currency: 'MXN', notes: 'Goodwill', user: 1,
    });
    const note = expect.objectContaining({ id: 31, invoice_id: 20, total: 116, status: 'issued' });
    expect(creditNoteLedgerService.syncCreditNoteLedger).toHaveBeenCalledWith(expect.any(Function), note, 42);
    expect(creditNoteApplicationService.syncApplication).toHaveBeenCalledWith(expect.any(Function), note, 42);
    expect(state.adjustment).toMatchObject({
      organization_id: 42, client_id: 5, entity_type: 'invoice', entity_id: 20, adjustment_type: 'discount',
      amount_delta: 116, approved_by: 1, created_by: 1, credit_note_id: 31,
    });
    expect(conn.commit).toHaveBeenCalledTimes(1);
    expect(conn.release).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ credit_note: { id: 31, credit_note_number: 'NC-000031' }, invoice: null, cfdi: { state: 'not_needed' } });
    expect(auditLog.log).toHaveBeenCalledWith(expect.objectContaining({ tableName: 'billing_adjustments', recordId: 9 }));
  });

  test('locks the invoice, and reads it for this client and organization only', async () => {
    await credit();
    const [sql, params] = conn.query.mock.calls.find(([q]) => /FROM invoices i\s+WHERE i\.id = \?/.test(q));
    expect(sql).toMatch(/i\.organization_id <=> \? AND i\.client_id = \? AND i\.deleted_at IS NULL\s+FOR UPDATE/);
    expect(params).toEqual([20, 42, 5]);
  });

  test('subtotal and tax always add up to the amount', async () => {
    await credit({ amountDelta: 100 });
    const [, , , , , , , subtotal, , , tax, total] = state.noteInsert;
    expect(total).toBe(100);
    expect(Math.round((subtotal + tax) * 100)).toBe(10000);
  });

  test('refuses more than is left to credit on the invoice', async () => {
    state.credited = 500;
    await expect(credit()).rejects.toThrow(/more than what is left to credit on this invoice \(80\.00\)/);
    expect(state.noteInsert).toBeUndefined();
    expect(conn.rollback).toHaveBeenCalled();
    expect(conn.release).toHaveBeenCalled();
  });

  test.each(['draft', 'cancelled', 'void'])('refuses a %s invoice', async (status) => {
    state.invoice.status = status;
    await expect(credit()).rejects.toThrow(/Only an issued invoice can be credited/);
    expect(state.noteInsert).toBeUndefined();
  });

  test('refuses an invoice that is not this client\'s', async () => {
    state.invoice = null;
    await expect(credit()).rejects.toThrow(/does not belong to this client/);
  });

  test('a failed step rolls the whole adjustment back', async () => {
    creditNoteApplicationService.syncApplication.mockRejectedValueOnce(new Error('boom'));
    await expect(credit()).rejects.toThrow('boom');
    expect(conn.commit).not.toHaveBeenCalled();
    expect(conn.rollback).toHaveBeenCalled();
    expect(creditNoteCfdiService.stampCreditNote).not.toHaveBeenCalled();
    expect(auditLog.log).not.toHaveBeenCalled();
  });
});

describe('the CFDI de egreso', () => {
  beforeEach(() => { state.stamped = true; });

  test('is stamped after the commit when the invoice is stamped', async () => {
    const result = await credit();
    expect(creditNoteCfdiService.stampCreditNote).toHaveBeenCalledWith(31, 42, { forma_pago: undefined, userId: 1 });
    expect(conn.commit.mock.invocationCallOrder[0]).toBeLessThan(creditNoteCfdiService.stampCreditNote.mock.invocationCallOrder[0]);
    expect(result.cfdi).toEqual({ state: 'stamped', error: null });
  });

  test('a stamping failure leaves the credit in place, marked pending', async () => {
    creditNoteCfdiService.stampCreditNote.mockRejectedValueOnce(new Error('PAC unreachable'));
    const result = await credit();
    expect(conn.commit).toHaveBeenCalled();
    expect(result.cfdi).toEqual({ state: 'pending', error: 'PAC unreachable' });
  });

  test('a PAC refusal is reported as pending with its reason', async () => {
    creditNoteCfdiService.stampCreditNote.mockResolvedValueOnce({ stamped: false, stamp_error: 'CFDI40999' });
    expect((await credit()).cfdi).toEqual({ state: 'pending', error: 'CFDI40999' });
  });

  test('a write-off is not stamped by default, and is when the setting says so', async () => {
    expect((await credit({ adjustmentType: 'write_off' })).cfdi.state).toBe('not_stamped');
    expect(creditNoteCfdiService.stampCreditNote).not.toHaveBeenCalled();
    state.settings = { adjustment_stamp_write_off: 'true' };
    expect((await credit({ adjustmentType: 'write_off' })).cfdi.state).toBe('stamped');
  });

  test('nothing is stamped when automatic stamping is off', async () => {
    state.settings = { adjustment_stamp_egreso: 'false' };
    expect((await credit()).cfdi.state).toBe('not_stamped');
    expect(creditNoteCfdiService.stampCreditNote).not.toHaveBeenCalled();
  });

  test('a fixed forma de pago from the settings is passed on', async () => {
    state.settings = { adjustment_egreso_forma_pago: '15' };
    await credit();
    expect(creditNoteCfdiService.stampCreditNote).toHaveBeenCalledWith(31, 42, { forma_pago: '15', userId: 1 });
  });

  test('a stored value that is not valid falls back to the default', async () => {
    state.settings = { adjustment_egreso_forma_pago: 'cash', adjustment_stamp_egreso: 'maybe' };
    await credit();
    expect(creditNoteCfdiService.stampCreditNote).toHaveBeenCalledWith(31, 42, { forma_pago: undefined, userId: 1 });
  });
});

describe('a credit on the account', () => {
  test('issues a standing credit note with the client\'s tax rate and is never stamped', async () => {
    state.stamped = true;
    const result = await credit({ invoiceId: null, adjustmentType: 'outage_credit' });
    const [, , invoice, contract, , , reason, subtotal, , , tax, total] = state.noteInsert;
    expect({ invoice, contract, reason, subtotal, tax, total }).toEqual({
      invoice: null, contract: null, reason: 'service_interruption', subtotal: 100, tax: 16, total: 116,
    });
    expect(state.adjustment).toMatchObject({ entity_type: 'balance', entity_id: 5, credit_note_id: 31 });
    expect(creditNoteCfdiService.stampCreditNote).not.toHaveBeenCalled();
    expect(result.cfdi.state).toBe('not_needed');
  });
});

describe('a charge', () => {
  const charge = (over = {}) => service.apply({
    orgId: 42, clientId: 5, invoiceId: null, adjustmentType: 'correction', amountDelta: -116, reason: 'Missed fee', userId: 1, ...over,
  });

  test('issues a one-off invoice on the same transaction and records its total', async () => {
    const result = await charge();
    expect(billingService.createOneOffInvoice).toHaveBeenCalledWith({
      orgId: 42, clientId: 5, contractId: null, description: 'Missed fee', amount: 100, currency: null, conn, performedBy: 1,
    });
    expect(state.adjustment).toMatchObject({ entity_type: 'balance', entity_id: 5, amount_delta: -116, invoice_id: 77 });
    expect(state.noteInsert).toBeUndefined();
    expect(businessEvents.emitInvoiceCreated).toHaveBeenCalledWith(42, 77);
    expect(conn.commit.mock.invocationCallOrder[0]).toBeLessThan(businessEvents.emitInvoiceCreated.mock.invocationCallOrder[0]);
    expect(result).toMatchObject({ credit_note: null, invoice: { id: 77, invoice_number: 'INV-0077' } });
  });

  test('about an invoice, takes that invoice\'s contract and currency and leaves it untouched', async () => {
    await charge({ invoiceId: 20 });
    expect(billingService.createOneOffInvoice).toHaveBeenCalledWith(expect.objectContaining({ contractId: 8, currency: 'MXN' }));
    expect(conn.query.mock.calls.some(([sql]) => /UPDATE invoices/.test(sql))).toBe(false);
  });

  test.each(['write_off', 'outage_credit', 'late_fee_waiver', 'discount'])('a %s cannot be a charge', async (adjustmentType) => {
    await expect(charge({ adjustmentType })).rejects.toThrow(/is a credit to the client, not a charge/);
    expect(db.getConnection).not.toHaveBeenCalled();
  });

  test('a zero amount is refused', async () => {
    await expect(charge({ amountDelta: 0 })).rejects.toThrow(/more than zero/);
  });
});

describe('preview', () => {
  test('reports the balance, the invoice\'s figures and what would be stamped', async () => {
    clientBalanceService.computeClientBalance.mockResolvedValue({ balance: 580, currency: 'MXN', mixedCurrency: false });
    state.credited = 80;
    state.stamped = true;
    state.invoice.open_amount = '300.00';
    const data = await service.preview({ orgId: 42, clientId: 5, invoiceId: 20 });
    expect(data).toEqual({
      balance: 580, currency: 'MXN', mixed_currency: false, outage_bonus_percent: 20,
      invoice: {
        id: 20, invoice_number: 'INV-0020', status: 'issued', total: 580, open_amount: 300, creditable: 500, currency: 'MXN',
        stamped: true, will_stamp: true, will_stamp_write_off: false,
      },
    });
  });

  test('without an invoice, gives the balance only', async () => {
    clientBalanceService.computeClientBalance.mockResolvedValue({ balance: 0, currency: 'MXN', mixedCurrency: false });
    state.settings = { outage_credit_bonus_percent: '25' };
    const data = await service.preview({ orgId: 42, clientId: 5 });
    expect(data).toMatchObject({ balance: 0, invoice: null, outage_bonus_percent: 25 });
  });

  test('refuses an invoice that is not this client\'s', async () => {
    clientBalanceService.computeClientBalance.mockResolvedValue({ balance: 0, currency: 'MXN', mixedCurrency: false });
    state.invoice = null;
    await expect(service.preview({ orgId: 42, clientId: 5, invoiceId: 20 })).rejects.toThrow(/does not belong to this client/);
  });
});
