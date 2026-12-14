// =============================================================================
// VigaBSS 5.0 — Billing Adjustment Routes
// =============================================================================

const { Router } = require('express');
const BillingAdjustment = require('../models/BillingAdjustment');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission, userHasPermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createBillingAdjustmentSchema } = require('../middleware/schemas/billingAdjustments');
const billingAdjustmentService = require('../services/billingAdjustmentService');
const db = require('../config/database');
const { ValidationError, ForbiddenError } = require('../utils/errors');
const { inPlaceholders } = require('../utils/sqlBuild');

const router = Router();
const ctrl = crudController(BillingAdjustment);

router.use(authenticate);
router.use(orgScope);

/**
 * The record an adjustment is about must be the client's own. Returns the id
 * to store: the client's for 'balance', else the checked record's.
 */
async function resolveSubject(orgId, clientId, entityType, entityId) {
  const [[client]] = await db.query(
    'SELECT c.id FROM clients c WHERE c.id = ? AND c.organization_id <=> ? AND c.deleted_at IS NULL',
    [clientId, orgId],
  );
  if (!client) throw new ValidationError('That client does not exist');
  if (entityType === 'balance') return client.id;
  if (!Number.isInteger(entityId) || entityId < 1) throw new ValidationError('Choose the record this adjustment is about');
  let rows;
  if (entityType === 'invoice') {
    [rows] = await db.query(
      'SELECT i.id FROM invoices i WHERE i.id = ? AND i.organization_id <=> ? AND i.client_id = ? AND i.deleted_at IS NULL',
      [entityId, orgId, clientId],
    );
  } else if (entityType === 'payment') {
    [rows] = await db.query(
      'SELECT p.id FROM payments p WHERE p.id = ? AND p.organization_id <=> ? AND p.client_id = ? AND p.deleted_at IS NULL',
      [entityId, orgId, clientId],
    );
  } else {
    [rows] = await db.query(
      'SELECT cn.id FROM credit_notes cn WHERE cn.id = ? AND cn.organization_id <=> ? AND cn.client_id = ? AND cn.deleted_at IS NULL',
      [entityId, orgId, clientId],
    );
  }
  if (!rows[0]) throw new ValidationError('That record does not belong to this client');
  return rows[0].id;
}

/** Add to each row who the client is, what the record is called and who approved it. */
async function addNames(rows, orgId) {
  if (rows.length === 0) return;
  const idsOf = (pick) => [...new Set(rows.map(pick).filter((id) => Number.isInteger(Number(id)) && Number(id) > 0).map(Number))];
  // `sql` ends with "IN (:ids)"; `scope` are the parameters before the ids.
  const lookup = async (ids, sql, scope = [orgId]) => {
    if (ids.length === 0) return new Map();
    const [found] = await db.query(sql.replace('(:ids)', `(${inPlaceholders(ids)})`), [...scope, ...ids]);
    return new Map(found.map((row) => [Number(row.id), row.label]));
  };
  const ofType = (type) => idsOf((row) => (row.entity_type === type ? row.entity_id : null));
  const [clients, invoices, payments, creditNotes, users] = await Promise.all([
    lookup(idsOf((row) => row.client_id),
      '/* includes deleted rows: an adjustment keeps naming its client after the client is archived */ SELECT c.id, c.name AS label FROM clients c WHERE c.organization_id <=> ? AND c.id IN (:ids)'),
    lookup(ofType('invoice'),
      '/* includes deleted rows: an adjustment keeps naming its invoice */ SELECT i.id, i.invoice_number AS label FROM invoices i WHERE i.organization_id <=> ? AND i.id IN (:ids)'),
    lookup(ofType('payment'),
      "/* includes deleted rows: an adjustment keeps naming its payment */ SELECT p.id, COALESCE(NULLIF(p.reference_number, ''), CONCAT('#', p.id)) AS label FROM payments p WHERE p.organization_id <=> ? AND p.id IN (:ids)"),
    lookup(ofType('credit_note'),
      '/* includes deleted rows: an adjustment keeps naming its credit note */ SELECT cn.id, cn.credit_note_number AS label FROM credit_notes cn WHERE cn.organization_id <=> ? AND cn.id IN (:ids)'),
    lookup(idsOf((row) => row.approved_by),
      `/* includes deleted rows: the approver stays named after the account is removed */
       SELECT u.id, TRIM(CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))) AS label FROM users u
        WHERE (u.organization_id <=> ? OR EXISTS (SELECT 1 FROM organization_users ou WHERE ou.user_id = u.id AND ou.organization_id <=> ? AND ou.deleted_at IS NULL))
          AND u.id IN (:ids)`, [orgId, orgId]),
  ]);
  // The document each adjustment issued, and where its egreso stands.
  const issuedNoteIds = idsOf((row) => row.credit_note_id);
  const issuedNotes = new Map();
  if (issuedNoteIds.length > 0) {
    const [found] = await db.query(
      `/* includes deleted rows: an adjustment keeps showing the credit note it issued */
       SELECT cn.id, cn.credit_note_number, cn.status, cn.deleted_at,
              (SELECT d.sat_status FROM cfdi_documents d
                WHERE d.credit_note_id = cn.id AND d.organization_id <=> cn.organization_id
                  AND d.sat_status IN ('draft', 'vigente', 'cancel_pending')
                ORDER BY d.id DESC LIMIT 1) AS cfdi_status,
              EXISTS (SELECT 1 FROM cfdi_documents i
                       WHERE i.invoice_id = cn.invoice_id AND i.organization_id <=> cn.organization_id
                         AND i.sat_status = 'vigente' AND i.tipo_comprobante = 'I') AS invoice_stamped
         FROM credit_notes cn WHERE cn.organization_id <=> ? AND cn.id IN (${inPlaceholders(issuedNoteIds)})`,
      [orgId, ...issuedNoteIds],
    );
    for (const note of found) issuedNotes.set(Number(note.id), note);
  }
  const issuedInvoices = await lookup(idsOf((row) => row.invoice_id),
    '/* includes deleted rows: an adjustment keeps showing the invoice it issued */ SELECT i.id, i.invoice_number AS label FROM invoices i WHERE i.organization_id <=> ? AND i.id IN (:ids)');
  const byType = { invoice: invoices, payment: payments, credit_note: creditNotes };
  for (const row of rows) {
    const note = issuedNotes.get(Number(row.credit_note_id));
    row.credit_note_number = note ? note.credit_note_number : null;
    // 'cancelled' also covers a deleted note: either way the credit no longer stands.
    row.credit_note_status = note ? (note.deleted_at ? 'cancelled' : note.status) : null;
    row.cfdi_status = note ? (note.cfdi_status || null) : null;
    row.invoice_stamped = note ? Boolean(note.invoice_stamped) : false;
    row.invoice_number = issuedInvoices.get(Number(row.invoice_id)) ?? null;
    row.client_name = clients.get(Number(row.client_id)) ?? null;
    row.entity_label = byType[row.entity_type]?.get(Number(row.entity_id)) ?? null;
    row.approved_by_name = users.get(Number(row.approved_by)) || null;
  }
}

// List adjustments with filters; each row names its client, record and approver.
router.get('/', requirePermission('billing_adjustments.view'), (req, res, next) => {
  const send = res.json.bind(res);
  res.json = (body) => {
    res.json = send;
    if (res.statusCode >= 400 || !body || !Array.isArray(body.data)) return send(body);
    addNames(body.data, req.orgId).then(() => send(body), next);
    return res;
  };
  return ctrl.list(req, res, next);
});

// What the form shows before saving: the balance, the invoice's figures and
// the percentage added to a credit for time without service.
router.get('/preview', requirePermission('billing_adjustments.create'), async (req, res, next) => {
  try {
    const clientId = Number(req.query.client_id);
    const invoiceId = req.query.invoice_id === undefined || req.query.invoice_id === '' ? null : Number(req.query.invoice_id);
    if (!Number.isInteger(clientId) || clientId < 1 || (invoiceId !== null && (!Number.isInteger(invoiceId) || invoiceId < 1))) {
      throw new ValidationError('client_id, and invoice_id when given, must be ids');
    }
    await resolveSubject(req.orgId, clientId, 'balance');
    res.json({ data: await billingAdjustmentService.preview({ orgId: req.orgId, clientId, invoiceId }) });
  } catch (err) {
    next(err);
  }
});

// Get one adjustment
router.get('/:id', requirePermission('billing_adjustments.view'), ctrl.get);

// Make an adjustment. A credit issues a credit note and a charge issues an
// invoice, so each also needs the permission to create that document.
router.post('/', requirePermission('billing_adjustments.create'), validate(createBillingAdjustmentSchema, { strip: false }), async (req, res, next) => {
  try {
    const { client_id: clientId, entity_type: entityType, amount_delta: amountDelta } = req.body;
    if (entityType !== 'invoice' && entityType !== 'balance') {
      throw new ValidationError('An adjustment is about an invoice or the account balance. Correct a payment with a refund, and a credit note by cancelling it.');
    }
    const needed = amountDelta > 0 ? 'credit_notes.create' : 'invoices.create';
    if (!(await userHasPermission(req, needed))) {
      throw new ForbiddenError(`This adjustment needs the ${needed} permission`);
    }
    const entityId = await resolveSubject(req.orgId, clientId, entityType, req.body.entity_id);
    const result = await billingAdjustmentService.apply({
      orgId: req.orgId,
      clientId,
      invoiceId: entityType === 'invoice' ? entityId : null,
      adjustmentType: req.body.adjustment_type,
      amountDelta,
      reason: req.body.reason,
      // The approver is whoever records it; it used to be any user id from the body (TNA-29).
      userId: req.user.id,
    });
    res.status(201).json({
      data: { ...result.adjustment, credit_note: result.credit_note, invoice: result.invoice, cfdi: result.cfdi },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
