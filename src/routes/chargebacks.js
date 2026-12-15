// =============================================================================
// VigaBSS 5.0 — Chargeback Routes
// =============================================================================

const { Router } = require('express');
const Chargeback = require('../models/Chargeback');
const Organization = require('../models/Organization');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createChargebackSchema, updateChargebackSchema } = require('../middleware/schemas/chargebacks');

const db = require('../config/database');
const { addChargebackDispute, refundRequestExists, withAdded } = require('../services/billingCaseLinks');
const router = Router();
const ctrl = crudController(Chargeback);

router.use(authenticate);
router.use(orgScope);

// List chargebacks
// The list names the client of each chargeback: the client of its payment.
function withPaymentClient(req, res, next) {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (!body || !Array.isArray(body.data) || res.statusCode >= 400) return send(body);
    const ids = [...new Set(body.data.map((r) => r.payment_id).filter((id) => Number.isInteger(id)))];
    if (ids.length === 0) return send(body);
    Promise.resolve().then(() => db.query(
      `/* includes deleted rows: a chargeback keeps naming the client of a voided payment */
       SELECT id, client_id FROM payments WHERE organization_id = ? AND id IN (${ids.map(() => '?').join(', ')})`,
      [req.orgId, ...ids],
    )).then((result) => {
      const rows = Array.isArray(result) && Array.isArray(result[0]) ? result[0] : [];
      const clients = new Map(rows.map((r) => [r.id, r.client_id]));
      for (const row of body.data) row.client_id = clients.get(row.payment_id) ?? null;
    }).catch(() => {}).then(() => send(body));
    return res;
  };
  next();
}

// Each row also names a dispute about the same payment (dispute_id).
router.get('/', requirePermission('chargebacks.view'), withAdded(addChargebackDispute), withPaymentClient, ctrl.list);

// Get one chargeback
router.get('/:id', requirePermission('chargebacks.view'), ctrl.get);

// Manual create
router.post('/', requirePermission('chargebacks.create'), validate(createChargebackSchema, { strip: false }), async (req, res, next) => {
  try {
    // Default to the organization's currency (not a hardcoded 'USD') when the
    // caller omits one — an explicitly-set currency always wins.
    const currency = req.body.currency || await Organization.getCurrency(req.orgId);
    const chargeback = await Chargeback.create({
      organization_id: req.orgId || null,
      payment_id: req.body.payment_id || null,
      gateway: req.body.gateway || null,
      gateway_dispute_id: req.body.gateway_dispute_id || null,
      amount: req.body.amount,
      currency,
      reason_code: req.body.reason_code || null,
      status: req.body.status || 'received',
      due_by: req.body.due_by || null,
    });
    res.status(201).json({ data: chargeback });
  } catch (err) {
    next(err);
  }
});

// Update status/outcome
router.put('/:id', requirePermission('chargebacks.update'), validate(updateChargebackSchema, { strip: false }), async (req, res, next) => {
  try {
    // The refund request a chargeback is tied to must be one of this
    // organization's; null unties it.
    const refundId = req.body.linked_refund_request_id;
    if (refundId !== null && refundId !== undefined && !(await refundRequestExists(req.orgId ?? null, refundId))) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'That refund request does not exist.' } });
    }
    const updated = await Chargeback.update(req.params.id, req.body, req.orgId);
    res.json({ data: updated });
  } catch (err) {
    next(err);
  }
});

// Soft delete
router.delete('/:id', requirePermission('chargebacks.update'), ctrl.destroy);

module.exports = router;
