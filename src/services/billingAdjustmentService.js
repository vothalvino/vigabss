// =============================================================================
// VigaBSS 5.0 — Billing Adjustment Service
// =============================================================================
// Records billing adjustments and mirrors them into the audit log.
// =============================================================================

const BillingAdjustment = require('../models/BillingAdjustment');
const auditLog = require('./auditLog');
const db = require('../config/database');
const Organization = require('../models/Organization');
const billingService = require('./billingService');
const businessEvents = require('./businessEvents');
const clientBalanceService = require('./clientBalanceService');
const creditNoteApplicationService = require('./creditNoteApplicationService');
const creditNoteCfdiService = require('./creditNoteCfdiService');
const creditNoteLedgerService = require('./creditNoteLedgerService');
const { ORG_SETTING_DEFS } = require('./settingsCatalog');
const { ValidationError } = require('../utils/errors');
const { businessToday } = require('../utils/businessDate');
const { paidOrCreditedSql } = require('../utils/invoiceBalance');

/**
 * Record a billing adjustment.
 *
 * @param {object} params
 * @param {number} params.organizationId
 * @param {number} params.clientId
 * @param {string} params.entityType   - 'invoice'|'payment'|'credit_note'|'balance'
 * @param {number} params.entityId
 * @param {string} params.adjustmentType - 'late_fee_waiver'|'discount'|'correction'|'write_off'|'other'
 * @param {number} params.amountDelta  - Positive = credit to client, negative = debit
 * @param {string} params.reason
 * @param {number} [params.approvedBy]
 * @param {number} [params.createdBy]
 * @returns {Promise<object>} The inserted billing_adjustment row
 */
async function record({
  organizationId,
  clientId,
  entityType,
  entityId,
  adjustmentType,
  amountDelta,
  reason,
  approvedBy,
  createdBy,
}) {
  const adjustment = await BillingAdjustment.create({
    organization_id: organizationId || null,
    client_id: clientId,
    entity_type: entityType,
    entity_id: entityId,
    adjustment_type: adjustmentType,
    amount_delta: amountDelta,
    reason,
    approved_by: approvedBy || null,
    created_by: createdBy || null,
  });

  await auditLog.log({
    userId: createdBy || null,
    organizationId: organizationId || null,
    action: 'create',
    tableName: 'billing_adjustments',
    recordId: adjustment.id,
    newValues: {
      client_id: clientId,
      entity_type: entityType,
      entity_id: entityId,
      adjustment_type: adjustmentType,
      amount_delta: amountDelta,
      reason,
    },
  });

  return adjustment;
}

// ---------------------------------------------------------------------------
// Adjustments that change what the client owes
// ---------------------------------------------------------------------------
// A credit issues a credit note: against the invoice it is about (which then
// owes less, and gets a CFDI de egreso when it is stamped), or standing on the
// account. A charge issues a one-off invoice. A stamped invoice is never
// edited, and undoing an adjustment means cancelling the document it issued.

/** credit_notes.reason for each kind of adjustment. */
const NOTE_REASONS = {
  discount: 'promotional_credit',
  outage_credit: 'service_interruption',
  correction: 'billing_error',
  late_fee_waiver: 'billing_error',
  write_off: 'other',
  other: 'other',
};
const CREDITABLE_STATUSES = ['issued', 'sent', 'overdue', 'paid'];
const SETTING_KEYS = ['adjustment_stamp_egreso', 'adjustment_stamp_write_off', 'adjustment_egreso_forma_pago', 'outage_credit_bonus_percent'];

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/** The organization's adjustment settings, each falling back to its default. */
async function readSettings(orgId, exec = db.query.bind(db)) {
  const [rows] = await exec(
    `SELECT setting_key, setting_value FROM organization_settings
      WHERE organization_id <=> ? AND setting_key IN (${SETTING_KEYS.map(() => '?').join(', ')})`,
    [orgId, ...SETTING_KEYS],
  );
  const stored = new Map(rows.map((row) => [row.setting_key, row.setting_value]));
  const valueOf = (key) => {
    const def = ORG_SETTING_DEFS[key];
    const value = stored.get(key);
    return value !== null && value !== undefined && def.validate(String(value)) === null ? String(value) : def.default;
  };
  return {
    stampEgreso: valueOf('adjustment_stamp_egreso') === 'true',
    stampWriteOff: valueOf('adjustment_stamp_write_off') === 'true',
    formaPago: valueOf('adjustment_egreso_forma_pago'),
    outageBonusPercent: Number(valueOf('outage_credit_bonus_percent')),
  };
}

/** The client's invoice, with what is still owed and still creditable on it. */
async function readInvoice(exec, orgId, clientId, invoiceId, forUpdate = false) {
  const [[invoice]] = await exec(
    `SELECT i.id, i.invoice_number, i.status, i.total, i.tax_rate, i.tax_rate_id, i.currency, i.contract_id,
            i.total - ${paidOrCreditedSql('i')} AS open_amount
       FROM invoices i
      WHERE i.id = ? AND i.organization_id <=> ? AND i.client_id = ? AND i.deleted_at IS NULL
      ${forUpdate ? 'FOR UPDATE' : ''}`,
    [invoiceId, orgId, clientId],
  );
  if (!invoice) return null;
  const [[{ credited }]] = await exec(
    `SELECT COALESCE(SUM(cn.total), 0) AS credited FROM credit_notes cn
      WHERE cn.invoice_id = ? AND cn.organization_id <=> ? AND cn.status IN ('issued', 'applied') AND cn.deleted_at IS NULL`,
    [invoiceId, orgId],
  );
  const [stamped] = await exec(
    `SELECT d.id FROM cfdi_documents d
      WHERE d.invoice_id = ? AND d.organization_id <=> ? AND d.sat_status = 'vigente' AND d.tipo_comprobante = 'I' LIMIT 1`,
    [invoiceId, orgId],
  );
  return {
    ...invoice,
    open_amount: Math.max(0, round2(invoice.open_amount)),
    creditable: Math.max(0, round2(Number(invoice.total) - Number(credited))),
    stamped: stamped.length > 0,
  };
}

/**
 * What the form shows before saving: the client's balance, the chosen
 * invoice's figures and the settings that shape an adjustment.
 */
async function preview({ orgId, clientId, invoiceId = null }) {
  const [balance, settings, invoice] = await Promise.all([
    clientBalanceService.computeClientBalance(orgId, clientId),
    readSettings(orgId),
    invoiceId ? readInvoice(db.query.bind(db), orgId, clientId, invoiceId) : null,
  ]);
  if (invoiceId && !invoice) throw new ValidationError('That record does not belong to this client');
  return {
    balance: balance.balance,
    currency: balance.currency,
    mixed_currency: balance.mixedCurrency,
    outage_bonus_percent: settings.outageBonusPercent,
    invoice: invoice && {
      id: invoice.id,
      invoice_number: invoice.invoice_number,
      status: invoice.status,
      total: round2(invoice.total),
      open_amount: invoice.open_amount,
      creditable: invoice.creditable,
      currency: invoice.currency,
      stamped: invoice.stamped,
      will_stamp: invoice.stamped && settings.stampEgreso,
      will_stamp_write_off: invoice.stamped && settings.stampEgreso && settings.stampWriteOff,
    },
  };
}

async function insertAdjustment(exec, row) {
  const cols = Object.keys(row);
  const [result] = await exec(
    `INSERT INTO billing_adjustments (${cols.map((c) => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
    Object.values(row),
  );
  const [[adjustment]] = await exec(
    'SELECT * FROM billing_adjustments WHERE id = ? AND organization_id <=> ?', [result.insertId, row.organization_id],
  );
  return adjustment;
}

/** A credit: issue the credit note, apply it to its invoice, record the adjustment. */
async function applyCredit({ orgId, clientId, invoiceId, adjustmentType, gross, reason, userId }) {
  const conn = await db.getConnection();
  let adjustment;
  let note;
  let invoice = null;
  try {
    await conn.beginTransaction();
    const exec = conn.query.bind(conn);
    let rate;
    let taxRateId = null;
    let currency;
    if (invoiceId) {
      invoice = await readInvoice(exec, orgId, clientId, invoiceId, true);
      if (!invoice) throw new ValidationError('That record does not belong to this client');
      if (!CREDITABLE_STATUSES.includes(invoice.status)) {
        throw new ValidationError('Only an issued invoice can be credited');
      }
      if (gross > invoice.creditable + 0.005) {
        throw new ValidationError(`The credit is more than what is left to credit on this invoice (${invoice.creditable.toFixed(2)})`);
      }
      rate = billingService.invoiceTaxFraction(invoice.tax_rate);
      taxRateId = invoice.tax_rate_id || null;
      currency = invoice.currency;
    } else {
      const tax = await billingService.resolveTaxContext(exec, { orgId, clientId });
      rate = billingService.invoiceTaxFraction(tax.rate);
      taxRateId = tax.taxRateId || null;
      currency = await Organization.getCurrency(orgId);
    }
    // The amount includes tax. The subtotal is derived from the tax so the two
    // add up to it exactly, at the invoice's own rate.
    const taxAmount = round2(gross - gross / (1 + rate));
    const subtotal = round2(gross - taxAmount);
    const number = await billingService.nextCreditNoteNumber(conn, orgId);
    const [inserted] = await exec(
      `INSERT INTO credit_notes
         (organization_id, client_id, invoice_id, contract_id, credit_note_number, issue_date, reason,
          subtotal, tax_rate, tax_rate_id, tax_amount, total, currency, status, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?)`,
      [orgId || null, clientId, invoiceId || null, invoice ? invoice.contract_id : null, number, businessToday(),
        NOTE_REASONS[adjustmentType] || 'other', subtotal, rate, taxRateId, taxAmount, gross, currency, reason, userId || null],
    );
    note = {
      id: inserted.insertId, client_id: clientId, invoice_id: invoiceId || null, credit_note_number: number,
      total: gross, currency, status: 'issued', deleted_at: null,
    };
    await creditNoteLedgerService.syncCreditNoteLedger(exec, note, orgId || null);
    await creditNoteApplicationService.syncApplication(exec, note, orgId || null);
    adjustment = await insertAdjustment(exec, {
      organization_id: orgId || null,
      client_id: clientId,
      entity_type: invoiceId ? 'invoice' : 'balance',
      entity_id: invoiceId || clientId,
      adjustment_type: adjustmentType,
      amount_delta: gross,
      reason,
      approved_by: userId || null,
      created_by: userId || null,
      credit_note_id: note.id,
    });
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  // The egreso is stamped after the credit is committed: the credit stands
  // even when the PAC is unreachable, and the egreso can be stamped again
  // from the credit note.
  const cfdi = { state: 'not_needed', error: null };
  if (invoice && invoice.stamped) {
    const settings = await readSettings(orgId);
    const wanted = settings.stampEgreso && (adjustmentType !== 'write_off' || settings.stampWriteOff);
    if (!wanted) {
      cfdi.state = 'not_stamped';
    } else {
      try {
        const result = await creditNoteCfdiService.stampCreditNote(note.id, orgId, {
          forma_pago: settings.formaPago === 'auto' ? undefined : settings.formaPago,
          userId,
        });
        cfdi.state = result.stamped ? 'stamped' : 'pending';
        cfdi.error = result.stamped ? null : (result.stamp_error || null);
      } catch (err) {
        cfdi.state = 'pending';
        cfdi.error = err.message;
      }
    }
  }
  return { adjustment, credit_note: { id: note.id, credit_note_number: note.credit_note_number }, invoice: null, cfdi };
}

/** A charge: issue a one-off invoice for it and record the adjustment. */
async function applyCharge({ orgId, clientId, invoiceId, adjustmentType, gross, reason, userId }) {
  const conn = await db.getConnection();
  let adjustment;
  let charged;
  try {
    await conn.beginTransaction();
    const exec = conn.query.bind(conn);
    let contractId = null;
    let currency = null;
    if (invoiceId) {
      const about = await readInvoice(exec, orgId, clientId, invoiceId);
      if (!about) throw new ValidationError('That record does not belong to this client');
      contractId = about.contract_id || null;
      currency = about.currency;
    }
    // The amount includes tax; the invoice is built from the amount before tax.
    const tax = await billingService.resolveTaxContext(exec, { orgId, clientId });
    const subtotal = round2(gross / (1 + billingService.invoiceTaxFraction(tax.rate)));
    charged = await billingService.createOneOffInvoice({
      orgId, clientId, contractId, description: reason, amount: subtotal, currency, conn, performedBy: userId,
    });
    adjustment = await insertAdjustment(exec, {
      organization_id: orgId || null,
      client_id: clientId,
      entity_type: invoiceId ? 'invoice' : 'balance',
      entity_id: invoiceId || clientId,
      adjustment_type: adjustmentType,
      amount_delta: -round2(charged.total),
      reason,
      approved_by: userId || null,
      created_by: userId || null,
      invoice_id: charged.id,
    });
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  await businessEvents.emitInvoiceCreated(orgId, charged.id);
  return {
    adjustment, credit_note: null, invoice: { id: charged.id, invoice_number: charged.invoice_number }, cfdi: { state: 'not_needed', error: null },
  };
}

/**
 * Make an adjustment that changes what the client owes.
 *
 * @param {object} params
 * @param {number} params.orgId
 * @param {number} params.clientId
 * @param {number|null} params.invoiceId the invoice it is about; null = the account
 * @param {string} params.adjustmentType
 * @param {number} params.amountDelta positive = credit to the client, negative = charge; tax included
 * @param {string} params.reason
 * @param {number} [params.userId]
 */
async function apply({ orgId, clientId, invoiceId = null, adjustmentType, amountDelta, reason, userId }) {
  const gross = round2(Math.abs(amountDelta));
  if (!(gross > 0)) throw new ValidationError('The amount must be more than zero');
  if (amountDelta < 0 && ['write_off', 'outage_credit', 'late_fee_waiver', 'discount'].includes(adjustmentType)) {
    throw new ValidationError('This kind of adjustment is a credit to the client, not a charge');
  }
  const args = { orgId, clientId, invoiceId, adjustmentType, gross, reason, userId };
  const result = amountDelta > 0 ? await applyCredit(args) : await applyCharge(args);
  await auditLog.log({
    userId: userId || null,
    organizationId: orgId || null,
    action: 'create',
    tableName: 'billing_adjustments',
    recordId: result.adjustment.id,
    newValues: {
      client_id: clientId,
      entity_type: result.adjustment.entity_type,
      entity_id: result.adjustment.entity_id,
      adjustment_type: adjustmentType,
      amount_delta: result.adjustment.amount_delta,
      reason,
      credit_note_id: result.credit_note ? result.credit_note.id : null,
      invoice_id: result.invoice ? result.invoice.id : null,
      cfdi: result.cfdi.state,
    },
  });
  return result;
}

module.exports = { record, apply, preview, readSettings };
