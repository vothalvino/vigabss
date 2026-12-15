// =============================================================================
// VigaBSS 5.0 — Asset Routes — §14.2 / §14.3
// =============================================================================

const { Router } = require('express');
const Asset = require('../models/Asset');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createAsset, updateAsset, assignAsset, disposeAsset, scanAsset } = require('../middleware/schemas/assets');
const svc = require('../services/assetService');
const db = require('../config/database');
const { assertOwnedReferences, ownedReferences } = require('../utils/ownedReferences');

// An asset's inventory/warehouse/vendor/PO links and an assignment's
// client/device must belong to the caller's org: the FKs only prove the row
// exists, and the assignment history joins the referenced client's name and
// email straight back to the caller (TNA-09/TNB-12).
const ASSET_REFS = {
  inventory_item_id: 'inventory_items',
  warehouse_id: 'warehouses',
  vendor_id: 'vendors',
  purchase_order_id: 'purchase_orders',
};
const ASSIGNMENT_REFS = { client_id: 'clients', device_id: 'devices' };

const router = Router();
const ctrl = crudController(Asset, {
  beforeCreate: (req) => assertOwnedReferences(req.body, req.orgId, ASSET_REFS),
  beforeUpdate: (_old, req) => assertOwnedReferences(req.body, req.orgId, ASSET_REFS),
});

router.use(authenticate);
router.use(orgScope);

// ---------------------------------------------------------------------------
// Static routes BEFORE param routes
// ---------------------------------------------------------------------------

// GET /assets/stats
router.get('/stats', requirePermission('assets.view'), async (req, res, next) => {
  try {
    const stats = await svc.getStats(req.orgId);
    res.json({ data: stats });
  } catch (err) { next(err); }
});

// GET /assets/low-stock
router.get('/low-stock', requirePermission('assets.view'), async (req, res, next) => {
  try {
    const items = await svc.getLowStockItems(req.orgId);
    res.json({ data: items });
  } catch (err) { next(err); }
});

// POST /assets/scan — lookup by barcode
router.post('/scan', requirePermission('assets.scan'), validate(scanAsset, { strip: false }), async (req, res, next) => {
  try {
    const asset = await svc.findByBarcode(req.orgId, req.body.barcode);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No asset found with that barcode' } });
    // Who holds it now: what someone scanning a label in the field asks first.
    await svc.addHolders([asset], req.orgId);
    res.json({ data: asset });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

/** Run the generic list and add who holds each asset to the rows it sends. */
function withHolders(handler) {
  return (req, res, next) => {
    const send = res.json.bind(res);
    res.json = (body) => {
      res.json = send;
      if (res.statusCode >= 400 || !body || !Array.isArray(body.data)) return send(body);
      svc.addHolders(body.data, req.orgId).then(() => send(body), next);
      return res;
    };
    return handler(req, res, next);
  };
}

// Each row says who holds the asset now (held_by_*) and names its inventory
// item (inventory_item_name). `inventory_item_id` lists one item's assets. With `search` (part of a
// name, tag, serial, barcode or model) or `held_by_client_id` (what a client
// has), the list is newest first and narrowed by category and
// lifecycle_status when given. With neither, the generic list.
router.get('/', requirePermission('assets.view'), async (req, res, next) => {
  const term = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const heldBy = req.query.held_by_client_id === undefined ? null : Number(req.query.held_by_client_id);
  if (heldBy !== null && !(Number.isInteger(heldBy) && heldBy > 0)) {
    return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'held_by_client_id must be a client id' } });
  }
  const itemId = req.query.inventory_item_id === undefined || req.query.inventory_item_id === '' ? null : Number(req.query.inventory_item_id);
  if (itemId !== null && !(Number.isInteger(itemId) && itemId > 0)) {
    return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'inventory_item_id must be an inventory item id' } });
  }
  if (!term && heldBy === null && itemId === null) {
    // The generic list would drop `search` anyway; an empty one is no filter.
    delete req.query.search;
    return withHolders(ctrl.list)(req, res, next);
  }
  try {
    const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 50), 100);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const one = (value) => (typeof value === 'string' && value ? value : null);
    const { rows, total } = await svc.search(req.orgId, {
      term, category: one(req.query.category), status: one(req.query.lifecycle_status), heldByClientId: heldBy, inventoryItemId: itemId, page, limit,
    });
    await svc.addHolders(rows, req.orgId);
    res.json({ data: rows, meta: { total, page, limit, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
});
router.get('/:id', requirePermission('assets.view'), ctrl.get);
router.post('/', requirePermission('assets.create'), validate(createAsset, { strip: false }), ctrl.create);
router.put('/:id', requirePermission('assets.update'), validate(updateAsset, { strip: false }), ctrl.update);
router.delete('/:id', requirePermission('assets.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('assets.update'), ctrl.restore);

// ---------------------------------------------------------------------------
// Asset-specific operations
// ---------------------------------------------------------------------------

// GET /assets/:id/barcode
router.get('/:id/barcode', requirePermission('assets.view'), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    const barcode = await svc.generateBarcode(asset);
    res.json({ data: barcode });
  } catch (err) { next(err); }
});

// GET /assets/:id/depreciation
router.get('/:id/depreciation', requirePermission('assets.view'), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    const depreciation = svc.calculateDepreciation(asset);
    res.json({ data: depreciation });
  } catch (err) { next(err); }
});

// GET /assets/:id/assignments
router.get('/:id/assignments', requirePermission('assets.view'), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    const assignments = await Asset.getAssignments(asset.id, req.orgId);
    res.json({ data: assignments });
  } catch (err) { next(err); }
});

// GET /assets/:id/rma
router.get('/:id/rma', requirePermission('assets.view'), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    const rmaList = await Asset.getRmaRequests(asset.id, req.orgId);
    res.json({ data: rmaList });
  } catch (err) { next(err); }
});

// POST /assets/:id/assign
router.post('/:id/assign', requirePermission('assets.assign'), validate(assignAsset, { strip: false }), ownedReferences(ASSIGNMENT_REFS), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    if (asset.lifecycle_status === 'disposed') {
      return res.status(400).json({ error: { code: 'INVALID_STATUS', message: 'Cannot assign a disposed asset' } });
    }
    const { client_id, device_id, port_name, notes } = req.body;
    const [result] = await db.query(
      `INSERT INTO asset_assignments (asset_id, organization_id, client_id, device_id, port_name, assigned_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [asset.id, req.orgId, client_id || null, device_id || null, port_name || null, req.user?.id || null, notes || null],
    );
    await db.query('UPDATE assets SET lifecycle_status = ? WHERE id = ? AND organization_id <=> ?', ['assigned', asset.id, req.orgId]);
    const [rows] = await db.query('SELECT * FROM asset_assignments WHERE id = ? AND organization_id <=> ?', [result.insertId, req.orgId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) { next(err); }
});

// POST /assets/:id/unassign
router.post('/:id/unassign', requirePermission('assets.assign'), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    // Close the latest open assignment
    await db.query(
      `UPDATE asset_assignments
       SET returned_at = NOW(), returned_by = ?
       WHERE asset_id = ? AND organization_id = ? AND returned_at IS NULL
       ORDER BY assigned_at DESC
       LIMIT 1`,
      [req.user?.id || null, asset.id, req.orgId],
    );
    await db.query('UPDATE assets SET lifecycle_status = ? WHERE id = ? AND organization_id <=> ?', ['in_stock', asset.id, req.orgId]);
    const updated = await Asset.findById(asset.id, req.orgId);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

// POST /assets/:id/swap — swap asset to a new assignment (unassign current, assign new)
router.post('/:id/swap', requirePermission('assets.assign'), validate(assignAsset, { strip: false }), ownedReferences(ASSIGNMENT_REFS), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    // Close existing open assignment
    await db.query(
      `UPDATE asset_assignments
       SET returned_at = NOW(), returned_by = ?
       WHERE asset_id = ? AND organization_id = ? AND returned_at IS NULL`,
      [req.user?.id || null, asset.id, req.orgId],
    );
    // Create new assignment
    const { client_id, device_id, port_name, notes } = req.body;
    const [result] = await db.query(
      `INSERT INTO asset_assignments (asset_id, organization_id, client_id, device_id, port_name, assigned_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [asset.id, req.orgId, client_id || null, device_id || null, port_name || null, req.user?.id || null, notes || null],
    );
    await db.query('UPDATE assets SET lifecycle_status = ? WHERE id = ? AND organization_id <=> ?', ['assigned', asset.id, req.orgId]);
    const [rows] = await db.query('SELECT * FROM asset_assignments WHERE id = ? AND organization_id <=> ?', [result.insertId, req.orgId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) { next(err); }
});

// POST /assets/:id/dispose
router.post('/:id/dispose', requirePermission('assets.dispose'), validate(disposeAsset, { strip: false }), async (req, res, next) => {
  try {
    const asset = await Asset.findById(parseInt(req.params.id, 10), req.orgId);
    if (!asset) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Asset not found' } });
    if (asset.lifecycle_status === 'disposed') {
      return res.status(400).json({ error: { code: 'ALREADY_DISPOSED', message: 'Asset is already disposed' } });
    }
    const { disposal_reason, disposal_notes } = req.body;
    // Nobody holds a disposed asset: close the assignment it may still have.
    await db.query(
      `UPDATE asset_assignments SET returned_at = NOW(), returned_by = ?
       WHERE asset_id = ? AND organization_id <=> ? AND returned_at IS NULL`,
      [req.user?.id || null, asset.id, req.orgId],
    );
    await db.query(
      'UPDATE assets SET lifecycle_status = ?, disposed_at = NOW(), disposal_reason = ?, disposal_notes = ? WHERE id = ? AND organization_id <=> ?',
      ['disposed', disposal_reason, disposal_notes || null, asset.id, req.orgId],
    );
    const updated = await Asset.findById(asset.id, req.orgId);
    res.json({ data: updated });
  } catch (err) { next(err); }
});

module.exports = router;
