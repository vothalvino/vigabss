// =============================================================================
// VigaBSS 5.0 — Service Order Routes (workflow) — §1.2
// =============================================================================
// Simplified lifecycle (migration 380): new → in_process → done, or cancelled
// (reachable from new/in_process). Each new order is seeded with a default
// onboarding checklist. "Start" auto-creates + provisions the contract for
// new_install orders; "Complete" activates it and optionally raises an
// installation-fee invoice.
// =============================================================================

const { Router } = require('express');
const ServiceOrder = require('../models/ServiceOrder');
const Client = require('../models/Client');
const Lead = require('../models/Lead');
const Contract = require('../models/Contract');
const User = require('../models/User');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission, userHasPermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const {
  createServiceOrder, updateServiceOrder, patchServiceOrder, completeServiceOrder,
  createServiceOrderTask, updateServiceOrderTask,
} = require('../middleware/schemas/serviceOrders');
const lifecycleService = require('../services/lifecycleService');
const { assertPlanSelectable } = require('../services/planAvailability');
const auditLog = require('../services/auditLog');
const documentSigningLinkService = require('../services/documentSigningLinkService');
const db = require('../config/database');
const { NotFoundError, ValidationError, ForbiddenError, ConflictError } = require('../utils/errors');

const router = Router();

// A service order's client_id/lead_id/plan_id/contract_id are all foreign
// keys into other org-scoped tables. The validate() DSL only checks type/min
// (see middleware/schemas/serviceOrders.js) — without this, a cross-org id
// would be accepted and stored verbatim on create, and PATCH could link an
// arbitrary OTHER organization's contract onto this order (lifecycleService's
// startOrder/completeOrder re-verify the client at start/complete time, but
// the write path itself must reject a cross-org id up front). Only checks
// whichever of the four FK fields is actually present in `body`.
async function assertServiceOrderFks(body, orgId) {
  if (body.client_id !== undefined) {
    const client = await Client.findById(body.client_id, orgId);
    if (!client) throw new ValidationError('client_id does not belong to this organization');
  }
  if (body.lead_id !== undefined) {
    const lead = await Lead.findById(body.lead_id, orgId);
    if (!lead) throw new ValidationError('lead_id does not belong to this organization');
  }
  if (body.plan_id !== undefined) {
    // Same org-or-global live-plan check as routes/contracts.js — a service
    // order may only be linked to a live plan (a fresh AppError so its
    // PLAN_ARCHIVED code is preserved rather than being flattened to
    // VALIDATION_ERROR).
    await assertPlanSelectable(db, body.plan_id, orgId);
  }
  if (body.contract_id !== undefined) {
    const contract = await Contract.findById(body.contract_id, orgId);
    if (!contract) throw new ValidationError('contract_id does not belong to this organization');
  }
  // The assignee becomes the install work order's technician on start, and
  // that dispatch notifies them: any user id reached another tenant's staff
  // (RTE-04). Same rule as a work order's assigned_to.
  if (body.assigned_to) {
    const ok = await User.hasEffectivePermission(body.assigned_to, orgId, 'work_orders.update');
    if (!ok) throw new ValidationError('Assigned user is not authorized to work with work orders');
  }
}

// RTE-03: PUT/PATCH (service_orders.update) could relabel order_type or link
// a contract_id, and cancel then cancelled whatever pending contract was
// linked. Once an order has left 'new' the fields that decide what start and
// cancel act on are frozen, and only someone who may run an installation
// (installations.start) or change contracts (contracts.update) may make an
// order a new installation, or stop it being one.
const FROZEN_AFTER_START = ['order_type', 'contract_id', 'client_id', 'lead_id'];
async function assertServiceOrderUpdate(old, req) {
  const body = req.body || {};
  const changes = f => body[f] !== undefined && String(body[f] ?? '') !== String(old[f] ?? '');
  if (old.status !== 'new') {
    const frozen = FROZEN_AFTER_START.filter(changes);
    if (frozen.length) {
      throw new ValidationError(`${frozen.join(', ')} cannot change once the order has started (status ${old.status})`);
    }
  }
  if (changes('order_type') && (old.order_type === 'new_install' || body.order_type === 'new_install')
      && !(await userHasPermission(req, 'installations.start') || await userHasPermission(req, 'contracts.update'))) {
    throw new ForbiddenError('Making an order a new installation, or changing one, requires installations.start or contracts.update');
  }
  await assertServiceOrderFks(body, req.orgId);
}

const ctrl = crudController(ServiceOrder, {
  cacheResource: 'service-orders',
  beforeUpdate: assertServiceOrderUpdate,
});

router.use(authenticate);
router.use(orgScope);

// List service orders with the same pagination/meta/filters/include_deleted
// semantics as crudController.list (see BaseModel.findAll/count), but LEFT
// JOINs clients/leads so the response carries client_name/lead_name directly
// — the frontend table used to depend on a separate, page-capped client
// lookup just to resolve a name for the client column (and had no way at all
// to identify a lead-sourced order); this removes that dependency.
router.get('/', requirePermission('service_orders.view'), async (req, res, next) => {
  try {
    const { page = 1, limit = 50, order_by, order, include_deleted, only_deleted, search, ...filters } = req.query;
    const conditions = [];
    const params = [];

    if (req.orgId) { conditions.push('so.organization_id = ?'); params.push(req.orgId); }

    // search: part of the order number or of the client's or prospect's name,
    // or the exact number of the order.
    const term = typeof search === 'string' ? search.trim().slice(0, 100) : '';
    if (term) {
      conditions.push(`(so.order_number LIKE ? OR CAST(so.id AS CHAR) = ?
        OR EXISTS (SELECT 1 FROM clients sc WHERE sc.id = so.client_id AND sc.organization_id = so.organization_id AND sc.deleted_at IS NULL AND sc.name LIKE ?)
        OR EXISTS (SELECT 1 FROM leads sl WHERE sl.id = so.lead_id AND sl.organization_id = so.organization_id AND sl.deleted_at IS NULL AND sl.name LIKE ?))`);
      params.push(`%${term}%`, term, `%${term}%`, `%${term}%`);
    }

    const withDeleted = include_deleted === 'true';
    const onlyDeleted = only_deleted === 'true';
    if (onlyDeleted) {
      conditions.push('so.deleted_at IS NOT NULL');
    } else if (!withDeleted) {
      conditions.push('so.deleted_at IS NULL');
    }

    // Generic column filters — same allowlist crudController/BaseModel.findAll
    // uses (fillable columns, plus id/status/organization_id/order_number).
    for (const [col, val] of Object.entries(filters)) {
      if (ServiceOrder.fillable.includes(col) || ['id', 'status', 'organization_id', 'order_number'].includes(col)) {
        conditions.push(`so.\`${col}\` = ?`);
        params.push(val);
      }
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 50), 100);
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeOffset = (safePage - 1) * safeLimit;
    const safeOrderBy = ServiceOrder.sortable.includes(order_by) ? order_by : 'id';
    const safeOrder = order === 'DESC' ? 'DESC' : 'ASC';

    const [rows] = await db.query(
      `SELECT so.*, c.name AS client_name, l.name AS lead_name
         FROM service_orders so
         LEFT JOIN clients c ON c.id = so.client_id
         LEFT JOIN leads l ON l.id = so.lead_id
         ${where} ORDER BY so.${safeOrderBy} ${safeOrder} LIMIT ${safeLimit} OFFSET ${safeOffset}`,
      params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM service_orders so ${where}`,
      params,
    );

    res.json({
      data: rows,
      meta: { total, page: safePage, limit: safeLimit, totalPages: Math.ceil(total / safeLimit) },
    });
  } catch (err) { next(err); }
});
router.get('/:id', requirePermission('service_orders.view'), ctrl.get);

// The installation charge on an order is an invoice agreed in advance: whoever
// activates the service may invoice exactly that amount. So setting or
// changing it needs invoices.create, whatever else the caller may edit.
async function requireFeeAuthority(req, _res, next) {
  try {
    if (req.body && req.body.installation_fee !== undefined
        && !(await userHasPermission(req, 'invoices.create'))) {
      throw new ForbiddenError('Setting the installation charge of an order requires invoices.create');
    }
    next();
  } catch (err) { next(err); }
}

// Create a service order: generate an order number and seed the onboarding
// checklist inside a single transaction.
router.post('/', requirePermission('service_orders.create'), validate(createServiceOrder, { strip: false }), requireFeeAuthority, async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // Reject a cross-org client/lead/plan/contract before writing anything.
    await assertServiceOrderFks(req.body, req.orgId);

    // A caller-chosen number that a live order holds is a 409 naming that
    // order, not a bare duplicate-key error.
    if (req.body.order_number) {
      const [[held]] = await conn.query(
        'SELECT id FROM service_orders WHERE organization_id <=> ? AND order_number = ? AND deleted_at IS NULL LIMIT 1',
        [req.orgId ?? null, req.body.order_number],
      );
      if (held) throw new ConflictError(`Order number ${req.body.order_number} is already used by service order #${held.id}`);
    }
    const orderNumber = req.body.order_number || await lifecycleService.nextOrderNumber(conn, req.orgId);

    const filtered = {};
    for (const key of ServiceOrder.fillable) {
      if (req.body[key] !== undefined) filtered[key] = req.body[key];
    }
    filtered.order_number = orderNumber;
    if (req.orgId) filtered.organization_id = req.orgId;

    const cols = Object.keys(filtered);
    const [ins] = await conn.query(
      `INSERT INTO service_orders (${cols.map(c => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      cols.map(c => filtered[c]),
    );
    const orderId = ins.insertId;

    await lifecycleService.seedDefaultTasks(conn, orderId);

    await conn.commit();

    const record = await ServiceOrder.findById(orderId, req.orgId);
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'create',
      tableName: ServiceOrder.tableName,
      recordId: orderId,
      newValues: filtered,
    }).catch(() => {});

    res.status(201).json({ data: record });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});

router.put('/:id', requirePermission('service_orders.update'), validate(updateServiceOrder, { strip: false }), requireFeeAuthority, ctrl.update);
router.patch('/:id', requirePermission('service_orders.update'), validate(patchServiceOrder, { strip: false }), requireFeeAuthority, ctrl.partialUpdate);
router.delete('/:id', requirePermission('service_orders.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('service_orders.update'), ctrl.restore);

// ---------------------------------------------------------------------------
// Status transitions
// ---------------------------------------------------------------------------

// Start: new -> in_process. Auto-creates + provisions the contract for
// new_install orders (and auto-converts an unconverted lead, if needed).
router.post('/:id/start', requirePermission('service_orders.update'), async (req, res, next) => {
  try {
    const candidate = await ServiceOrder.findByIdOrFail(req.params.id, req.orgId);
    let canStartInstallation = true;
    if (candidate.order_type === 'new_install') {
      canStartInstallation = await userHasPermission(req, 'installations.start');
      if (!canStartInstallation) {
        throw new ForbiddenError('Starting a new installation requires installations.start');
      }
    }
    const { order, contract, provisioning, workOrder } = await lifecycleService.startOrder(req.params.id, {
      orgId: req.orgId,
      userId: req.user?.id,
      canStartInstallation,
    });
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'transition:in_process',
      tableName: ServiceOrder.tableName,
      recordId: parseInt(req.params.id, 10),
      newValues: {
        status: 'in_process',
        contract_id: contract?.id || order.contract_id || null,
        work_order_id: workOrder?.id || null,
      },
    }).catch(() => {});
    res.json({ data: { ...order, contract: contract || undefined, provisioning: provisioning || undefined, work_order: workOrder || undefined } });
  } catch (err) { next(err); }
});

// Complete: in_process -> done. Activates the linked contract and either
// leaves the install as already-paid or raises an installation-fee invoice.
router.post('/:id/complete', requirePermission('service_orders.update'), validate(completeServiceOrder, { strip: false }), async (req, res, next) => {
  try {
    const { billing, installation_fee: installationFee, description } = req.body;
    // Ordinary operational orders remain completable with
    // service_orders.update. A new_install is different: completing it is the
    // permanent contract-activation action, so it also needs contracts.update
    // or installations.activate (the narrow grant a technician holds: it
    // activates the service they installed and edits no contract).
    // Pass the resolved capability through to completeOrder, which re-checks
    // it against the transaction-locked order and closes an order_type race.
    const candidate = await ServiceOrder.findByIdOrFail(req.params.id, req.orgId);
    let canActivateContract = false;
    if (candidate.order_type === 'new_install') {
      canActivateContract = await userHasPermission(req, 'contracts.update');
      if (!canActivateContract) {
        if (!(await userHasPermission(req, 'installations.activate'))) {
          throw new ForbiddenError('Completing a new installation requires installations.activate or contracts.update');
        }
        // installations.activate covers the caller's own installation only:
        // the newest installation visit of this order must be assigned to them.
        const [visits] = await db.query(
          `SELECT assigned_to FROM work_orders
            WHERE service_order_id = ? AND organization_id = ?
              AND work_type = 'installation' AND deleted_at IS NULL
            ORDER BY id DESC LIMIT 1`,
          [candidate.id, req.orgId],
        );
        if (!visits[0] || Number(visits[0].assigned_to) !== Number(req.user?.id)) {
          throw new ForbiddenError('Only the technician assigned to this installation, or a contract administrator, may activate it');
        }
        canActivateContract = true;
      }
    }

    // The charge agreed on the order can be invoiced by whoever activates it,
    // for exactly that amount. Any other amount, and skipping an agreed
    // charge, needs invoices.create.
    const agreedFee = Number(candidate.installation_fee) > 0 ? Number(candidate.installation_fee) : null;
    const mayInvoice = await userHasPermission(req, 'invoices.create');
    const canCreateInvoice = true;
    if (!mayInvoice && billing === 'create_invoice'
        && (agreedFee === null || Math.round(Number(installationFee) * 100) !== Math.round(agreedFee * 100))) {
      throw new ForbiddenError(
        'Creating an installation invoice requires invoices.create, unless it is for the charge agreed on the order',
      );
    }
    if (!mayInvoice && billing === 'already_paid' && agreedFee !== null) {
      throw new ForbiddenError(
        'This order has an agreed installation charge; activating without invoicing it requires invoices.create',
      );
    }

    const { order, invoice, activation } = await lifecycleService.completeOrder(req.params.id, {
      orgId: req.orgId,
      userId: req.user?.id,
      billing,
      installationFee,
      description,
      canActivateContract,
      canCreateInvoice,
    });
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'transition:done',
      tableName: ServiceOrder.tableName,
      recordId: parseInt(req.params.id, 10),
      newValues: {
        status: 'done',
        billing,
        invoice_id: invoice?.id || null,
        activation: activation || null,
      },
    }).catch(() => {});
    res.json({
      data: {
        ...order,
        invoice: invoice || undefined,
        activation: activation || undefined,
      },
    });
  } catch (err) { next(err); }
});

// Cancel: new/in_process -> cancelled. Deprovisions (cancels + deactivates
// RADIUS on) a still-pending auto-created contract; leaves a manually-linked
// contract in any other status untouched.
router.post('/:id/cancel', requirePermission('service_orders.update'), async (req, res, next) => {
  try {
    const candidate = await ServiceOrder.findByIdOrFail(req.params.id, req.orgId);
    // Any contract mutation needs contracts.update, whatever the order type.
    const canCancelContract = await userHasPermission(req, 'contracts.update');
    if (candidate.order_type === 'new_install' && !canCancelContract) {
      throw new ForbiddenError('Cancelling a new installation requires contracts.update');
    }
    const { order, contractCancelled } = await lifecycleService.cancelOrder(req.params.id, {
      orgId: req.orgId,
      userId: req.user?.id,
      canCancelContract,
    });
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'transition:cancelled',
      tableName: ServiceOrder.tableName,
      recordId: parseInt(req.params.id, 10),
      newValues: { status: 'cancelled', contract_cancelled: contractCancelled },
    }).catch(() => {});
    res.json({ data: order });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Onboarding checklist tasks
// ---------------------------------------------------------------------------
router.get('/:id/tasks', requirePermission('service_orders.view'), async (req, res, next) => {
  try {
    await ServiceOrder.findByIdOrFail(req.params.id, req.orgId);
    const tasks = await ServiceOrder.getTasks(req.params.id, req.orgId);
    res.json({ data: tasks });
  } catch (err) { next(err); }
});

router.post('/:id/tasks', requirePermission('service_orders.update'), validate(createServiceOrderTask, { strip: false }), async (req, res, next) => {
  try {
    await ServiceOrder.findByIdOrFail(req.params.id, req.orgId);
    const { task_key, label, sort_order, notes } = req.body;
    const [result] = await db.query(
      `INSERT INTO service_order_tasks (service_order_id, task_key, label, sort_order, notes)
       VALUES (?, ?, ?, ?, ?)`,
      [req.params.id, task_key, label, sort_order ?? 0, notes ?? null],
    );
    const [rows] = await db.query('SELECT * FROM service_order_tasks WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) { next(err); }
});

router.patch('/:id/tasks/:taskId', requirePermission('service_orders.update'), validate(updateServiceOrderTask, { strip: false }), async (req, res, next) => {
  try {
    await ServiceOrder.findByIdOrFail(req.params.id, req.orgId);
    const updates = [];
    const params = [];
    if (req.body.label !== undefined) { updates.push('label = ?'); params.push(req.body.label); }
    if (req.body.sort_order !== undefined) { updates.push('sort_order = ?'); params.push(req.body.sort_order); }
    if (req.body.notes !== undefined) { updates.push('notes = ?'); params.push(req.body.notes); }
    if (req.body.is_done !== undefined) {
      updates.push('is_done = ?'); params.push(req.body.is_done ? 1 : 0);
      if (req.body.is_done) {
        updates.push('completed_at = NOW()'); updates.push('completed_by = ?'); params.push(req.user?.id || null);
      } else {
        updates.push('completed_at = NULL'); updates.push('completed_by = NULL');
      }
    }
    if (updates.length === 0) {
      const [existing] = await db.query('SELECT * FROM service_order_tasks WHERE id = ? AND service_order_id = ?', [req.params.taskId, req.params.id]);
      if (!existing[0]) throw new NotFoundError('Service order task');
      return res.json({ data: existing[0] });
    }
    params.push(req.params.taskId, req.params.id);
    const [result] = await db.query(
      `UPDATE service_order_tasks SET ${updates.join(', ')} WHERE id = ? AND service_order_id = ?`,
      params,
    );
    if (result.affectedRows === 0) throw new NotFoundError('Service order task');
    const [rows] = await db.query('SELECT * FROM service_order_tasks WHERE id = ?', [req.params.taskId]);
    res.json({ data: rows[0] });
  } catch (err) { next(err); }
});

// =============================================================================
// Remote signing links (reseller program phase 5b, migration 009;
// services/documentSigningLinkService.js)
// =============================================================================
// The ISP sends the customer of a new installation in process a link to read
// and sign its pending documents on its own device: to the email or phone on
// file, or as a copy staff hand over. A new link replaces the order's earlier
// ones. The on-site signing rules still hold.

const signingLinkSchema = {
  channel: { type: 'string', required: true, enum: documentSigningLinkService.CHANNELS },
};

// GET /service-orders/:id/signing-links — the order's links, without tokens
router.get('/:id/signing-links', requirePermission('signed_documents.view'), async (req, res, next) => {
  try {
    const order = await ServiceOrder.findById(req.params.id, req.orgId);
    if (!order) throw new NotFoundError('Service order');
    res.json({ data: await documentSigningLinkService.listForOrder(req.orgId, order.id) });
  } catch (err) { next(err); }
});

// POST /service-orders/:id/signing-links — create and send (or copy) a link
router.post(
  '/:id/signing-links',
  requirePermission('signed_documents.create'),
  validate(signingLinkSchema),
  async (req, res, next) => {
    try {
      const order = await ServiceOrder.findById(req.params.id, req.orgId);
      if (!order) throw new NotFoundError('Service order');
      const result = await documentSigningLinkService.create({
        orgId: req.orgId, serviceOrderId: order.id, channel: req.body.channel, requestedBy: req.user.id,
      });
      await auditLog.log({
        userId: req.user.id,
        organizationId: req.orgId,
        action: 'signing_link_create',
        tableName: 'document_signing_links',
        recordId: result.link.id,
        newValues: { service_order_id: Number(order.id), channel: result.link.channel, destination: result.link.destination_masked },
      });
      res.status(201).json({ data: result });
    } catch (err) { next(err); }
  },
);

// POST /service-orders/:id/signing-links/revoke — end the order's live links
router.post('/:id/signing-links/revoke', requirePermission('signed_documents.create'), async (req, res, next) => {
  try {
    const order = await ServiceOrder.findById(req.params.id, req.orgId);
    if (!order) throw new NotFoundError('Service order');
    const revoked = await documentSigningLinkService.revokeForOrder(req.orgId, order.id);
    await auditLog.log({
      userId: req.user.id,
      organizationId: req.orgId,
      action: 'signing_link_revoke',
      tableName: 'service_orders',
      recordId: Number(order.id),
      newValues: { revoked },
    });
    res.json({ data: { revoked } });
  } catch (err) { next(err); }
});

module.exports = router;
