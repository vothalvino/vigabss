// =============================================================================
// VigaBSS 5.0 — Promotion Routes
// =============================================================================

const { Router } = require('express');
const Promotion = require('../models/Promotion');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createPromotion, updatePromotion } = require('../middleware/schemas/promotions');
const promotionService = require('../services/promotionService');
const db = require('../config/database');
const { ValidationError } = require('../utils/errors');

const router = Router();
const ctrl = crudController(Promotion);

router.use(authenticate);
router.use(orgScope);

// A promotion is held to what its kind needs before it is saved: the stored
// row, with the request laid over it, has to make sense as a whole.
async function coherent(req, res, next) {
  try {
    let stored = {};
    if (req.params.id) {
      stored = await Promotion.findByIdOrFail(req.params.id, req.orgId);
    }
    const merged = { kind: 'install', ...stored, ...req.body };
    if (merged.kind === 'product') {
      const [[item]] = await db.query(
        'SELECT id FROM inventory_items WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL',
        [merged.inventory_item_id || 0, req.orgId],
      );
      if (!item) {
        throw new ValidationError('inventory_item_id does not reference a product of this organization', [
          { field: 'inventory_item_id', message: 'Invalid or cross-organization product' },
        ]);
      }
    }
    promotionService.assertCoherent(merged);
    next();
  } catch (err) { next(err); }
}

// What a new contract can be given today.
router.get('/install-options', requirePermission('contracts.view'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      `SELECT p.id, p.name, p.description, p.install_discount_type, p.install_discount_value,
              p.monthly_discount_type, p.monthly_discount_value, p.monthly_discount_months, p.ends_at
         FROM promotions p
        WHERE p.organization_id <=> ? AND p.kind = 'install' AND p.is_active = 1 AND p.deleted_at IS NULL
          AND (p.starts_at IS NULL OR p.starts_at <= NOW()) AND (p.ends_at IS NULL OR p.ends_at >= NOW())
        ORDER BY p.name`,
      [req.orgId ?? null],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Product prices lowered by a promotion in force, for the product pickers.
router.get('/product-prices', requirePermission('inventory.view'), async (req, res, next) => {
  try {
    res.json({ data: await promotionService.inForceProductPromotions(db.query.bind(db), req.orgId) });
  } catch (err) { next(err); }
});

router.get('/', requirePermission('promotions.view'), ctrl.list);
router.get('/:id', requirePermission('promotions.view'), ctrl.get);
router.post('/', requirePermission('promotions.create'), validate(createPromotion, { strip: false }), coherent, ctrl.create);
router.put('/:id', requirePermission('promotions.update'), validate(updatePromotion, { strip: false }), coherent, ctrl.update);
router.delete('/:id', requirePermission('promotions.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('promotions.update'), ctrl.restore);

module.exports = router;
