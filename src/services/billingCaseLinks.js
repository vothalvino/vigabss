// =============================================================================
// VigaBSS 5.0 — how disputes, refund requests and chargebacks point at
// each other
// =============================================================================
// A client's dispute, the refund that settles it and a bank's chargeback are
// kept on three pages. Their lists say which records belong to the same case:
//
//   refund request → `source_chargeback_id`: the chargeback that names it
//                    (chargebacks.linked_refund_request_id);
//                    `source_dispute_id`: the client's newest dispute about
//                    the same payment, or else the same invoice.
//   chargeback     → `dispute_id`: the newest dispute about the same payment.
//
// Every lookup stays inside the organization of the rows it is given.
// =============================================================================

const db = require('../config/database');

const marks = (ids) => ids.map(() => '?').join(', ');
const idsOf = (rows, field) => [...new Set(rows.map((r) => r && r[field]).filter((id) => Number.isInteger(id)))];
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : []);

/** Newest dispute per payment and per invoice, among the given ids. */
async function disputesFor(orgId, paymentIds, invoiceIds) {
  const parts = [];
  const params = [orgId];
  if (paymentIds.length) { parts.push(`payment_id IN (${marks(paymentIds)})`); params.push(...paymentIds); }
  if (invoiceIds.length) { parts.push(`invoice_id IN (${marks(invoiceIds)})`); params.push(...invoiceIds); }
  if (parts.length === 0) return [];
  return rowsOf(await db.query(
    `SELECT id, client_id, payment_id, invoice_id FROM billing_disputes
      WHERE organization_id <=> ? AND deleted_at IS NULL AND (${parts.join(' OR ')})
      ORDER BY id ASC`,
    params,
  ));
}

async function addRefundSources(rows, orgId) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const ids = idsOf(rows, 'id');
  const chargebacks = ids.length === 0 ? [] : rowsOf(await db.query(
    `SELECT id, linked_refund_request_id FROM chargebacks
      WHERE organization_id <=> ? AND deleted_at IS NULL AND linked_refund_request_id IN (${marks(ids)})
      ORDER BY id ASC`,
    [orgId, ...ids],
  ));
  const disputes = await disputesFor(orgId, idsOf(rows, 'payment_id'), idsOf(rows, 'invoice_id'));
  // Later rows win: the newest record is the one shown.
  const byRefund = new Map(chargebacks.map((c) => [c.linked_refund_request_id, c.id]));
  for (const row of rows) {
    const mine = disputes.filter((d) => d.client_id === row.client_id);
    const match = mine.filter((d) => Number.isInteger(row.payment_id) && d.payment_id === row.payment_id).pop()
      || mine.filter((d) => Number.isInteger(row.invoice_id) && d.invoice_id === row.invoice_id).pop();
    row.source_dispute_id = match ? match.id : null;
    row.source_chargeback_id = byRefund.get(row.id) ?? null;
  }
  return rows;
}

async function addChargebackDispute(rows, orgId) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const disputes = await disputesFor(orgId, idsOf(rows, 'payment_id'), []);
  const byPayment = new Map(disputes.map((d) => [d.payment_id, d.id]));
  for (const row of rows) row.dispute_id = (Number.isInteger(row.payment_id) && byPayment.get(row.payment_id)) || null;
  return rows;
}

/** True when the refund request exists in the organization. */
async function refundRequestExists(orgId, id) {
  const found = rowsOf(await db.query(
    'SELECT id FROM refund_requests WHERE organization_id <=> ? AND deleted_at IS NULL AND id = ?', [orgId, id],
  ));
  return found.length > 0;
}

// Express middleware: runs `add(rows, orgId, req)` on a list response's `data`.
// A failed lookup leaves the list as it was.
function withAdded(add) {
  return (req, res, next) => {
    const send = res.json.bind(res);
    res.json = (body) => {
      if (!body || !Array.isArray(body.data) || res.statusCode >= 400) return send(body);
      Promise.resolve().then(() => add(body.data, req.orgId ?? null, req)).catch(() => {}).then(() => send(body));
      return res;
    };
    next();
  };
}

module.exports = { addRefundSources, addChargebackDispute, refundRequestExists, withAdded };
