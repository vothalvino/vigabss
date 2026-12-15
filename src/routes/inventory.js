// =============================================================================
// VigaBSS 5.0 — Inventory Routes
// =============================================================================

const { Router } = require('express');
const InventoryItem = require('../models/InventoryItem');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createInventoryItem, updateInventoryItem, createInventoryTransaction } = require('../middleware/schemas/inventory');
const { NotFoundError, ValidationError } = require('../utils/errors');
const db = require('../config/database');

const router = Router();
const ctrl = crudController(InventoryItem);

router.use(authenticate);
router.use(orgScope);

// Inventory items
//
// GET /items is hand-rolled instead of the generic crudController.list —
// the response is enriched with `quantity_on_hand` (SUM of stock across all
// warehouses via a single grouped LEFT JOIN, no N+1 — see
// InventoryItem.findAllWithStock) so items sell directly in the invoice/quote
// product picker and so InventoryManagement's Stock tab shows a real number
// instead of always "—". Filter/sort/pagination semantics and response shape
// are otherwise byte-identical to crudController.list.
router.get('/items', requirePermission('inventory.view'), async (req, res, next) => {
  try {
    const { page = 1, limit = 50, order_by, order, include_deleted, only_deleted, search, ...filters } = req.query;
    const term = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    // Cap ONCE and use the capped value for offset and meta too — mixing the
    // raw requested limit into offset/totalPages while querying with the cap
    // makes page math lie to paginating clients (the product picker pages
    // through this endpoint trusting meta.totalPages).
    const effectiveLimit = Math.min(Math.max(1, parseInt(limit) || 50), 100);
    const offset = (Math.max(1, parseInt(page, 10) || 1) - 1) * effectiveLimit;
    const withDeleted = include_deleted === 'true';
    const onlyDeleted = only_deleted === 'true';

    const [rows, total] = await Promise.all([
      InventoryItem.findAllWithStock({
        where: filters,
        orderBy: order_by || 'id',
        order: order || 'ASC',
        limit: effectiveLimit,
        offset,
        orgId: req.orgId,
        withDeleted,
        onlyDeleted,
        search: term,
      }),
      term
        ? InventoryItem.findAllWithStock({ where: filters, orgId: req.orgId, withDeleted, onlyDeleted, search: term, countOnly: true })
        : InventoryItem.count({ where: filters, orgId: req.orgId, withDeleted, onlyDeleted }),
    ]);

    res.json({
      data: rows,
      meta: {
        total,
        page: parseInt(page),
        limit: effectiveLimit,
        totalPages: Math.ceil(total / effectiveLimit),
      },
    });
  } catch (err) {
    next(err);
  }
});
router.get('/items/:id', requirePermission('inventory.view'), ctrl.get);
router.post('/items', requirePermission('inventory.create'), validate(createInventoryItem, { strip: false }), ctrl.create);
router.put('/items/:id', requirePermission('inventory.update'), validate(updateInventoryItem, { strip: false }), ctrl.update);
router.delete('/items/:id', requirePermission('inventory.delete'), ctrl.destroy);
router.post('/items/:id/restore', requirePermission('inventory.update'), ctrl.restore);

// Stock levels for an item
router.get('/items/:id/stock', requirePermission('inventory.view'), async (req, res, next) => {
  try {
    await InventoryItem.findByIdOrFail(req.params.id, req.orgId);
    const stock = await InventoryItem.getStock(req.params.id, req.orgId);
    res.json({ data: stock });
  } catch (err) {
    next(err);
  }
});

// Ledger read API (Inventory Phase 2, §14.2) — org-scoped via the item's
// organization_id (matching every other org check in this file), paginated
// newest-first, each row enriched with item name/sku + warehouse name so the
// frontend Movements view needs no follow-up lookups. Declared before the
// POST of the same path only for readability — there is no /:id route on
// this router to collide with.
router.get('/transactions', requirePermission('inventory.view'), async (req, res, next) => {
  try {
    const { item_id, stock_id, transaction_type } = req.query;
    const limit = Math.max(1, Math.min(parseInt(req.query.limit, 10) || 50, 500));
    const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);

    const conditions = ['(i.organization_id = ? OR i.organization_id IS NULL)'];
    const params = [req.orgId];
    if (item_id) { conditions.push('s.item_id = ?'); params.push(item_id); }
    if (stock_id) { conditions.push('t.stock_id = ?'); params.push(stock_id); }
    if (transaction_type) { conditions.push('t.transaction_type = ?'); params.push(transaction_type); }
    const where = conditions.join(' AND ');

    const [rows] = await db.query(
      `SELECT t.*, i.name AS item_name, i.sku AS item_sku, w.name AS warehouse_name
       FROM inventory_transactions t
       JOIN inventory_stock s ON s.id = t.stock_id
       JOIN inventory_items i ON i.id = s.item_id
       JOIN warehouses w ON w.id = s.warehouse_id
       WHERE ${where}
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    const [countRows] = await db.query(
      `SELECT COUNT(*) AS total
       FROM inventory_transactions t
       JOIN inventory_stock s ON s.id = t.stock_id
       JOIN inventory_items i ON i.id = s.item_id
       WHERE ${where}`,
      params,
    );

    res.json({ data: rows, meta: { total: countRows[0].total, limit, offset } });
  } catch (err) {
    next(err);
  }
});

// Record inventory transaction (receive, assign, transfer, etc.)
//
// stock_id is normally required, but for transaction_type 'receive' or
// 'adjustment' the caller may instead pass item_id + warehouse_id: if no
// inventory_stock row exists yet for that item/warehouse pair, one is created
// (starting at 0) before the transaction is applied. This is what lets a
// brand-new inventory item receive its FIRST stock through this endpoint
// instead of only ever being creatable via a Purchase Order receive.
// Other transaction types (assign_to_job, sell_to_client, transfer_out, ...)
// still require an existing stock_id — there is nothing sensible to "create"
// when moving stock OUT of a location that never had any.
router.post('/transactions', requirePermission('inventory.create'), validate(createInventoryTransaction, { strip: false }), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    let { stock_id } = req.body;
    const { transaction_type, quantity, unit_price, job_id, client_id, invoice_id, reference, notes, item_id, warehouse_id } = req.body;

    if (transaction_type === 'adjustment' && !(Number(quantity) !== 0 && Number.isInteger(Number(quantity)))) {
      throw new ValidationError('An adjustment needs a non-zero whole quantity: positive to add stock, negative to remove it', [
        { field: 'quantity', message: 'Must be a non-zero integer' },
      ]);
    }

    await conn.beginTransaction();

    if (!stock_id) {
      if (!item_id || !warehouse_id) {
        throw new ValidationError(
          'stock_id is required, or provide item_id and warehouse_id to receive stock into a new location',
          [{ field: 'stock_id', message: 'stock_id is required unless item_id and warehouse_id are both provided' }],
        );
      }
      if (!['receive', 'adjustment'].includes(transaction_type)) {
        throw new ValidationError(
          `stock_id is required for transaction_type "${transaction_type}" — that item has no stock at this location yet`,
          [{ field: 'stock_id', message: 'stock_id is required for this transaction type' }],
        );
      }

      const [[item]] = await conn.query(
        'SELECT id FROM inventory_items WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL',
        [item_id, req.orgId],
      );
      if (!item) throw new NotFoundError('Inventory item');

      const [[warehouse]] = await conn.query(
        'SELECT id FROM warehouses WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL',
        [warehouse_id, req.orgId],
      );
      if (!warehouse) throw new NotFoundError('Warehouse');

      const [existing] = await conn.query(
        'SELECT id FROM inventory_stock WHERE item_id = ? AND warehouse_id = ? AND aisle IS NULL AND col IS NULL AND shelf IS NULL AND deleted_at IS NULL',
        [item_id, warehouse_id],
      );
      if (existing.length > 0) {
        stock_id = existing[0].id;
      } else {
        const [ins] = await conn.query(
          'INSERT INTO inventory_stock (item_id, warehouse_id, quantity) VALUES (?, ?, 0)',
          [item_id, warehouse_id],
        );
        stock_id = ins.insertId;
      }
    } else {
      // FK-safe existence check, org-scoped through the item — without this, a
      // non-existent or cross-org stock_id would only surface as a raw MySQL
      // FK-violation 500 from the INSERT below.
      const [[stockRow]] = await conn.query(
        `SELECT s.id FROM inventory_stock s
         JOIN inventory_items i ON i.id = s.item_id
         WHERE s.id = ? AND s.deleted_at IS NULL AND (i.organization_id = ? OR i.organization_id IS NULL)`,
        [stock_id, req.orgId],
      );
      if (!stockRow) throw new NotFoundError('Stock location');
    }

    // Typed movements carry their direction in the type, so the magnitude is
    // used; an adjustment is a correction whose sign is the direction (+N found
    // in a count, -N missing). It used to subtract |N| whatever the sign, so a
    // positive correction lowered stock while the ledger recorded +N (TNA-34).
    const isInbound = ['receive', 'transfer_in', 'return'].includes(transaction_type);
    const quantityChange = transaction_type === 'adjustment'
      ? Number(quantity)
      : (isInbound ? Math.abs(quantity) : -Math.abs(quantity));
    const ledgerQuantity = transaction_type === 'adjustment' ? quantityChange : quantity;

    const [result] = await conn.query(
      `INSERT INTO inventory_transactions (stock_id, transaction_type, quantity, unit_price, job_id, client_id, invoice_id, performed_by, reference, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [stock_id, transaction_type, ledgerQuantity, unit_price || null, job_id || null,
        client_id || null, invoice_id || null, req.user?.id || null, reference || null, notes || null],
    );

    // Update stock quantity

    await conn.query(
      'UPDATE inventory_stock SET quantity = quantity + ? WHERE id = ?',
      [quantityChange, stock_id],
    );

    await conn.commit();

    const [rows] = await db.query('SELECT * FROM inventory_transactions WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

module.exports = router;
