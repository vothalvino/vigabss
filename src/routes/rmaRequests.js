// =============================================================================
// VigaBSS 5.0 — RMA Request Routes — §14.2
// =============================================================================

const { Router } = require('express');
const RmaRequest = require('../models/RmaRequest');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createRmaRequest, updateRmaRequest, shipRma, receiveRma, closeRma } = require('../middleware/schemas/rmaRequests');
const db = require('../config/database');
const { assertOwnedReferences, ownedReferences } = require('../utils/ownedReferences');

// Ship/close flip the linked asset's lifecycle, so an RMA may only point at
// the caller's own assets and vendor (TNB-12).
const RMA_REFS = {
  asset_id: 'assets',
  replacement_asset_id: 'assets',
  vendor_id: 'vendors',
};

const router = Router();
const ctrl = crudController(RmaRequest, {
  beforeCreate: (req) => assertOwnedReferences(req.body, req.orgId, RMA_REFS),
  beforeUpdate: (_old, req) => assertOwnedReferences(req.body, req.orgId, RMA_REFS),
});

router.use(authenticate);
router.use(orgScope);

router.get('/', requirePermission('rma.view'), ctrl.list);
router.get('/:id', requirePermission('rma.view'), ctrl.get);
router.post('/', requirePermission('rma.create'), validate(createRmaRequest, { strip: false }), ctrl.create);
router.put('/:id', requirePermission('rma.update'), validate(updateRmaRequest, { strip: false }), ctrl.update);
router.delete('/:id', requirePermission('rma.close'), ctrl.destroy);
router.post('/:id/restore', requirePermission('rma.update'), ctrl.restore);

// ---------------------------------------------------------------------------
// State transitions
// ---------------------------------------------------------------------------

// POST /rma-requests/:id/ship
router.post('/:id/ship', requirePermission('rma.update'), validate(shipRma, { strip: false }), async (req, res, next) => {
  try {
    const rma = await RmaRequest.findById(parseInt(req.params.id, 10), req.orgId);
    if (!rma) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'RMA request not found' } });
    if (rma.status !== 'open') return res.status(400).json({ error: { code: 'INVALID_STATUS', message: `Cannot ship RMA in status: ${rma.status}` } });
    await db.query(
      'UPDATE rma_requests SET status = ?, shipped_at = NOW() WHERE id = ? AND organization_id <=> ?',
      ['shipped', rma.id, req.orgId],
    );
    // Update linked asset lifecycle to rma
    if (rma.asset_id) {
      // It has left whoever had it: an open assignment would keep naming a
      // holder for an asset that is at the vendor, and after it comes back.
      await db.query(
        `UPDATE asset_assignments SET returned_at = NOW(), returned_by = ?
         WHERE asset_id = ? AND organization_id <=> ? AND returned_at IS NULL`,
        [req.user?.id || null, rma.asset_id, req.orgId],
      );
      // Org-bound: a legacy RMA row may still carry a foreign asset_id.
      await db.query(
        "UPDATE assets SET lifecycle_status = 'rma' WHERE id = ? AND organization_id <=> ?",
        [rma.asset_id, req.orgId],
      );
    }
    const updated = await RmaRequest.findById(rma.id, req.orgId);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

// POST /rma-requests/:id/receive
router.post('/:id/receive', requirePermission('rma.update'), validate(receiveRma, { strip: false }), async (req, res, next) => {
  try {
    const rma = await RmaRequest.findById(parseInt(req.params.id, 10), req.orgId);
    if (!rma) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'RMA request not found' } });
    if (rma.status !== 'shipped') return res.status(400).json({ error: { code: 'INVALID_STATUS', message: `Cannot receive RMA in status: ${rma.status}` } });
    await db.query(
      'UPDATE rma_requests SET status = ?, received_at = NOW() WHERE id = ? AND organization_id <=> ?',
      ['received', rma.id, req.orgId],
    );
    const updated = await RmaRequest.findById(rma.id, req.orgId);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

// POST /rma-requests/:id/close
router.post('/:id/close', requirePermission('rma.close'), validate(closeRma, { strip: false }), ownedReferences({ replacement_asset_id: 'assets' }), async (req, res, next) => {
  try {
    const rma = await RmaRequest.findById(parseInt(req.params.id, 10), req.orgId);
    if (!rma) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'RMA request not found' } });
    if (['closed', 'denied'].includes(rma.status)) {
      return res.status(400).json({ error: { code: 'ALREADY_CLOSED', message: 'RMA request is already closed or denied' } });
    }
    const { status, replacement_asset_id, notes } = req.body;
    await db.query(
      'UPDATE rma_requests SET status = ?, resolved_at = NOW(), replacement_asset_id = COALESCE(?, replacement_asset_id), notes = COALESCE(?, notes) WHERE id = ? AND organization_id <=> ?',
      [status, replacement_asset_id || null, notes || null, rma.id, req.orgId],
    );
    // Restore asset lifecycle status if closed (not denied)
    if (status === 'closed' && rma.asset_id) {
      await db.query(
        "UPDATE assets SET lifecycle_status = 'in_stock' WHERE id = ? AND organization_id <=> ? AND lifecycle_status = 'rma'",
        [rma.asset_id, req.orgId],
      );
    }
    const updated = await RmaRequest.findById(rma.id, req.orgId);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

module.exports = router;
