'use strict';
// =============================================================================
// VigaBSS 5.0 — Invoice Ledger Service
// =============================================================================
// One rule for every path that creates or changes an invoice:
//
//   while an invoice is issued, sent, overdue or paid (and not deleted), the
//   client ledger carries a net charge for it equal to its total.
//
// The account balance is computed from invoices and payments; the ledger is the
// history the client page and the statement show. An invoice written without
// its charge made the two disagree by exactly that invoice. Every writer calls
// syncInvoiceLedger after its change; it appends one row for the difference and
// nothing when the charge already matches, so calling it twice is harmless.
//
// Drafts, void and cancelled invoices are left alone: voiding has its own
// ledger handling (billingService.voidInvoice).
// =============================================================================
const ClientBalanceLedger = require('../models/ClientBalanceLedger');
const { businessToday } = require('../utils/businessDate');

const CHARGED_STATUSES = new Set(['issued', 'sent', 'overdue', 'paid']);
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * @param {Function} exec  executor bound to the caller's transaction
 * @param {number|string} invoiceId
 * @param {number|null} orgId
 * @param {{label?: string}} [opts] short reason for a later adjustment row
 * @returns {Promise<number>} the signed charge appended (0 when nothing posted)
 */
async function syncInvoiceLedger(exec, invoiceId, orgId, opts = {}) {
  const read = await exec(
    `SELECT id, client_id, invoice_number, status, total, currency
       FROM invoices WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL`,
    [invoiceId, orgId],
  );
  const invoice = read?.[0]?.[0];
  if (!invoice || !invoice.client_id || !CHARGED_STATUSES.has(invoice.status)) return 0;
  const summed = await exec(
    `SELECT COUNT(*) AS n, COALESCE(SUM(${ClientBalanceLedger.signedAmountSql}), 0) AS net
       FROM client_balance_ledger
      WHERE reference_type = 'invoice' AND reference_id = ?
        AND client_id = ? AND organization_id <=> ?`,
    [invoice.id, invoice.client_id, orgId],
  );
  const sums = summed?.[0];
  const diff = round2(round2(invoice.total) - round2(sums?.[0]?.net));
  if (Math.abs(diff) < 0.005) return 0;
  const name = `Invoice ${invoice.invoice_number || invoice.id}`;
  const first = Number(sums?.[0]?.n) === 0;
  const description = first ? name : `${name} — ${opts.label || 'adjustment'}`;
  await exec(
    `INSERT INTO client_balance_ledger
       (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
     VALUES (?, ?, ?, ?, ?, 'invoice', ?, ?, ?)`,
    [invoice.client_id, orgId, diff > 0 ? 'debit' : 'credit', Math.abs(diff), invoice.currency || null,
      invoice.id, description.slice(0, 255), businessToday()],
  );
  return diff;
}

module.exports = { CHARGED_STATUSES, syncInvoiceLedger };
