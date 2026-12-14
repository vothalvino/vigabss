// =============================================================================
// VigaBSS 5.0 — Billing Adjustment Routes
// =============================================================================

const { Router } = require('express');
const BillingAdjustment = require('../models/BillingAdjustment');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createBillingAdjustmentSchema } = require('../middleware/schemas/billingAdjustments');
const billingAdjustmentService = require('../services/billingAdjustmentService');
const db = require('../config/database');
const { ValidationError } = require('../utils/errors');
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
  const byType = { invoice: invoices, payment: payments, credit_note: creditNotes };
  for (const row of rows) {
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

// Get one adjustment
router.get('/:id', requirePermission('billing_adjustments.view'), ctrl.get);

// Manual create — delegates to service so audit log is always written
router.post('/', requirePermission('billing_adjustments.create'), validate(createBillingAdjustmentSchema, { strip: false }), async (req, res, next) => {
  try {
    const entityId = await resolveSubject(req.orgId, req.body.client_id, req.body.entity_type, req.body.entity_id);
    const adjustment = await billingAdjustmentService.record({
      organizationId: req.orgId,
      clientId: req.body.client_id,
      entityType: req.body.entity_type,
      entityId,
      adjustmentType: req.body.adjustment_type,
      amountDelta: req.body.amount_delta,
      reason: req.body.reason,
      // The approver is whoever records it; it used to be any user id from the body (TNA-29).
      approvedBy: req.user.id,
      createdBy: req.user.id,
    });
    res.status(201).json({ data: adjustment });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
