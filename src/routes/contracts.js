// =============================================================================
// VigaBSS 5.0 — Contract Routes
// =============================================================================

const net = require('net');
const { sqlBusinessToday } = require('../utils/businessDate');
const { Router } = require('express');
const Contract = require('../models/Contract');
const Client = require('../models/Client');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission, userHasPermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const {
  createContract, updateContract, patchContract, createContractAddon, updateContractAddon,
  prepareContractActivation, activateContract,
} = require('../middleware/schemas/contracts');
const db = require('../config/database');
const promotionService = require('../services/promotionService');
const nextBillingService = require('../services/nextBillingService');
const { businessToday } = require('../utils/businessDate');
const suspensionService = require('../services/suspensionService');
const radiusService = require('../services/radiusService');
const inventorySerialService = require('../services/inventorySerialService');
const topologyContextService = require('../services/topologyContextService');
const provisioningService = require('../services/subscriberProvisioningService');
const routerProvisioningService = require('../services/routerProvisioningService');
const contractActivationService = require('../services/contractActivationService');
const mxRegisteredTemplateService = require('../services/mxRegisteredContractTemplateService');
const testWindowService = require('../services/testWindowService');
const { assertPlanSelectable, assertPlanFitsClient, technologyForNewContract, assertPlanKeepsTechnology } = require('../services/planAvailability');
const { terminateContract, purgeFreeradiusRows } = require('../services/contractTerminationService');
const contractTransitionService = require('../services/contractTransitionService');
const customerPathService = require('../services/customerPathService');
const networkIncidentService = require('../services/networkIncidentService');
const { updateContractWithActivationGuard } = require('../services/contractUpdateGuard');
const contractPlanChangeService = require('../services/contractPlanChangeService');
const planChangeProrationService = require('../services/planChangeProrationService');
const businessEvents = require('../services/businessEvents');
const Nas = require('../models/Nas');
const auditLog = require('../services/auditLog');
const { ValidationError, ForbiddenError, NotFoundError, AppError } = require('../utils/errors');
const logger = require('../utils/logger').child({ service: 'routes/contracts' });

const router = Router();

const ctrl = crudController(Contract);


async function activationProjectionPermissions(req) {
  const [
    includeDocuments, canViewServiceOrders, canViewWorkOrders,
    canUpdateContracts, includeSpeedTest,
  ] = await Promise.all([
    userHasPermission(req, 'signed_documents.view'),
    userHasPermission(req, 'service_orders.view'),
    userHasPermission(req, 'work_orders.view'),
    userHasPermission(req, 'contracts.update'),
    userHasPermission(req, 'speed_tests.view'),
  ]);
  return {
    includeDocuments,
    includeServiceOrder: canViewServiceOrders || canUpdateContracts,
    includeWorkOrder: canViewWorkOrders || canUpdateContracts,
    includeSpeedTest,
  };
}


async function assertFacturarJurisdiction(body, orgId, runner = db, organization = null) {
  if (body.facturar !== true && Number(body.facturar) !== 1) return;
  if (orgId === null || orgId === undefined) {
    throw new ValidationError('facturar is available only for Mexican organizations');
  }
  let resolvedOrganization = organization;
  if (!resolvedOrganization) {
    const [rows] = await runner.query(
      'SELECT locale FROM organizations WHERE id = ? LIMIT 1',
      [orgId],
    );
    [resolvedOrganization] = rows;
  }
  if (resolvedOrganization?.locale !== 'MX') {
    throw new ValidationError('facturar is available only for Mexican organizations');
  }
}


router.use(authenticate);
router.use(orgScope);

/**
 * Shared handler for PUT/PATCH: validates static-IP uniqueness, applies the
 * update, and provisions a new IPv6 line when the connection type is upgraded
 * from IPv4-only to dual-stack (IPv4 -> DUAL).
 */
async function updateContractHandler(req, res, next) {
  try {
    const old = await Contract.findByIdOrFail(req.params.id, req.orgId);
    if (Object.prototype.hasOwnProperty.call(req.body, 'mx_contract_environment')) {
      throw new ValidationError(
        'mx_contract_environment is server-managed and immutable; create a new contract in the other environment',
      );
    }
    await assertFacturarJurisdiction(req.body, req.orgId);

    // No generic form may turn service on. Each source status has a dedicated
    // route whose side effects and evidence requirements cannot be represented
    // by a status dropdown.
    if (req.body.status === 'active' && old.status !== 'active') {
      if (old.status === 'pending') {
        throw new ValidationError('Activate pending service from the contract activation flow after the technician test and client signature');
      }
      if (old.status === 'suspended') {
        throw new ValidationError('Use the contract unsuspend action to restore suspended service');
      }
      throw new ValidationError('Use the contract renew action to reactivate a cancelled, expired, or terminated contract');
    }
    if (req.body.status === 'pending' && old.status !== 'pending') {
      throw new ValidationError(
        'Only the renew or reconnect workflow can return previously closed service to pending activation',
      );
    }

    if (req.body.connection_type !== undefined
        && req.body.connection_type !== old.connection_type) {
      const oldUsesRadius = provisioningService.isPppoe(old.connection_type);
      const newUsesRadius = provisioningService.isPppoe(req.body.connection_type);
      if (oldUsesRadius !== newUsesRadius) {
        throw new ValidationError(
          'Changing between PPPoE and static service families requires a dedicated reprovisioning workflow',
        );
      }
    }

    // Reject duplicate static IPs before mutating the contract.
    if (req.body.ip_address && req.body.ip_address !== old.ip_address) {
      await provisioningService.assertIpAvailable(db, {
        ip: req.body.ip_address,
        organizationId: req.orgId,
        excludeContractId: old.id,
      });
    }

    // Block MOVING a contract onto an archived plan, or one belonging to a
    // different organization. Keeping its current plan is always fine — even
    // if that plan has since been archived.
    if (req.body.plan_id !== undefined && Number(req.body.plan_id) !== Number(old.plan_id)) {
      await assertPlanSelectable(db, req.body.plan_id, req.orgId);
      await assertPlanFitsClient(db, req.body.plan_id, old.client_id, req.orgId);
    }

    if (req.body.contract_template_mx_id !== undefined) {
      const changesRegisteredSource = Number(req.body.contract_template_mx_id)
        !== Number(old.contract_template_mx_id);
      const initializesFrozenEnvironment = !old.mx_contract_environment;
      const changesFrozenSnapshot = changesRegisteredSource || initializesFrozenEnvironment;
      if (old.first_activated_at && changesFrozenSnapshot) {
        throw new ValidationError(
          'The registered MX contract template is immutable after first activation; use a dedicated re-contracting and signature workflow',
        );
      }
      // Migration 452 initializes every source-linked legacy row. A remaining
      // NULL lane is therefore unclassified/corrupt history. Do not let a
      // generic PATCH choose its provenance based on a mode read that can race
      // the environment switch; cancel it and create a correctly classified
      // contract through the normal flow instead.
      if (initializesFrozenEnvironment) {
        throw new ValidationError(
          'This legacy contract has no frozen MX environment and cannot be initialized by PATCH; cancel it and create a new classified contract',
        );
      }
      if (changesFrozenSnapshot) {
        if (old.status !== 'pending') {
          throw new ValidationError(
            'The registered MX contract template can only be initialized or changed while the contract is pending',
          );
        }
        const [documentHistory] = await db.query(
          `SELECT id
             FROM signed_documents
            WHERE organization_id = ? AND contract_id = ?
            LIMIT 1`,
          [req.orgId, old.id],
        );
        if (documentHistory.length) {
          throw new ValidationError(
            'The registered MX contract template is immutable after contract documents have been generated; use a dedicated re-contracting and signature workflow',
          );
        }
      }
      if (!old.first_activated_at) {
        const activeMxSource = await mxRegisteredTemplateService.resolveActiveContractSource(
          db.query.bind(db),
          {
            orgId: req.orgId,
            contractTemplateMxId: req.body.contract_template_mx_id,
            contractEnvironment: old.mx_contract_environment || undefined,
          },
        );
        // Optional validation permits an explicit null. Normalize every
        // pre-activation request to the authoritative active source so
        // PATCH {contract_template_mx_id:null} cannot clear an MX contract;
        // global organizations deliberately normalize to null.
        req.body.contract_template_mx_id = activeMxSource?.contractTemplateMxId ?? null;
        if (old.mx_contract_environment
            && activeMxSource?.contractEnvironment !== old.mx_contract_environment) {
          throw new ValidationError(
            'The registered source must remain in the contract\'s frozen MX environment',
          );
        }
        // This is an internal coupled snapshot write; client-supplied values
        // were rejected above and the already-frozen lane is preserved.
        req.body.mx_contract_environment = old.mx_contract_environment;
      }
    }

    // Block MOVING a contract onto another organization's client (security
    // hardening — mirrors serviceOrders.js#assertServiceOrderFks, PR #388).
    // Keeping its current client_id is always fine, even if that client were
    // somehow already wrong. Without this, PUT/PATCH {client_id: <foreign>}
    // silently reassigned the contract cross-tenant, exposing that client's
    // PII on the response.
    if (req.body.client_id !== undefined && Number(req.body.client_id) !== Number(old.client_id)) {
      const client = await Client.findById(req.body.client_id, req.orgId);
      if (!client) throw new ValidationError('client_id does not belong to this organization');
    }

    // A pending PPPoE line must be quiesced before a state/type mutation even
    // when it predates test-window markers: legacy provisioning may already
    // have pushed an unbounded RouterOS local secret. The durable marker stays
    // set until this mutation finishes and external cleanup is confirmed.
    const changesStatus = req.body.status !== undefined && req.body.status !== old.status;
    const changesType = req.body.connection_type !== undefined
      && req.body.connection_type !== old.connection_type;
    const hasWindowState = old.test_window_expires_at
      || Number(old.test_window_cleanup_pending) === 1;
    const legacyPendingPppoeShutdown = old.status === 'pending'
      && provisioningService.isPppoe(old.connection_type);
    const preparesNetworkCleanup = old.status !== 'active'
        && (hasWindowState || legacyPendingPppoeShutdown)
        && (changesStatus || changesType);
    const cleanupReason = changesStatus
      ? 'contract_status_change'
      : 'contract_connection_type_change';
    let cleanupPreparation = null;
    let record;
    let proration = null;
    const changesPlan = req.body.plan_id !== undefined && Number(req.body.plan_id) !== Number(old.plan_id);
    if (preparesNetworkCleanup) {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        cleanupPreparation = await testWindowService.prepareExternalCleanup(conn, old.id, {
          orgId: req.orgId,
          expectedStatuses: [old.status],
          expectedConnectionTypes: [old.connection_type],
        });
        record = await updateContractWithActivationGuard(
          cleanupPreparation.contract,
          req.body,
          req.orgId,
          conn,
        );
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      if (cleanupPreparation.cleanup_required) {
        await testWindowService.finalizeMarkedCleanup(old.id, {
          orgId: req.orgId,
          radius: cleanupPreparation.radius,
          reason: cleanupReason,
        }).catch(err => logger.warn(
          { err: err.message, contractId: old.id },
          'Contract mutation committed; external network cleanup remains pending',
        ));
      }
    } else if (changesPlan && req.body.prorate !== false) {
      // The rest of an already-invoiced period is billed at the new price in
      // the same transaction as the change (prorate: false skips it, e.g. a
      // courtesy upgrade or a correction).
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        record = await updateContractWithActivationGuard(old, req.body, req.orgId, conn);
        proration = await planChangeProrationService.prorate(conn, {
          contract: old, newPlanId: req.body.plan_id, organizationId: req.orgId, actorId: req.user?.id ?? null,
        });
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      if (proration?.invoice) await businessEvents.emitInvoiceCreated(req.orgId, proration.invoice);
      // A downgrade freed money from the months billed ahead: it pays for
      // further months at the new price.
      if (proration?.freed > 0) {
        await planChangeProrationService.extendAfterChange({
          organizationId: req.orgId, clientId: old.client_id, actorId: req.user?.id ?? null,
        });
      }
    } else {
      record = await updateContractWithActivationGuard(old, req.body, req.orgId);
    }

    // A new plan reaches FreeRADIUS and the live session now, not at the next
    // reconnect (ASY-15).
    if (changesPlan) await contractPlanChangeService.pushPlanChange(record.id, req.orgId);

    // A PPPoE static IP is set on the contract; RADIUS sends the account's
    // ip_address as Framed-IP-Address, so keep the two in step (NPR-02).
    // Framed-IP-Address is IPv4 only, so an IPv6 contract address clears it.
    if (req.body.ip_address !== undefined && (req.body.ip_address || null) !== (old.ip_address || null)) {
      await db.query(
        'UPDATE radius SET ip_address = ? WHERE contract_id = ? AND deleted_at IS NULL',
        [net.isIPv4(String(req.body.ip_address || '')) ? req.body.ip_address : null, record.id],
      );
      if (record.status === 'active') {
        await radiusService.syncFreeradiusTables(req.orgId, { contractId: record.id }).catch(err => logger.warn(
          { err: err.message, contractId: record.id },
          'Static IP saved; FreeRADIUS rows will be updated by the next sync',
        ));
      }
    }

    // Generic transitions that turn service OFF retain their historical
    // RADIUS/audit side effects. All transitions INTO active were removed
    // above and belong to /activate, /unsuspend, or /renew.
    if (req.body.status !== undefined && req.body.status !== old.status) {
      const newStatus = req.body.status;
      if (newStatus === 'suspended') {
        await db.query(
          "UPDATE radius SET status = 'suspended' WHERE contract_id = ? AND deleted_at IS NULL AND status = 'active'",
          [record.id],
        );
        // External FreeRADIUS reads the rad* tables: remove the rows before
        // the disconnect so the subscriber cannot re-dial (NET-03).
        await purgeFreeradiusRows(record.id, req.orgId);
        let coaSent = false;
        let coaResponse = null;
        try {
          const r = await suspensionService.sendRadiusDisconnect(record.id);
          coaSent = r.sent;
          coaResponse = r.response;
        } catch (_e) {
          coaResponse = 'CoA send failed';
        }
        try {
          await suspensionService.logSuspensionEvent(db.query.bind(db), {
            contractId: record.id,
            action: 'suspended',
            reason: `manual status change to 'suspended' via contract update (user #${req.user.id})`,
            triggeredByValue: 'manual',
            userId: req.user.id,
            coaSent,
            coaResponse,
          });
        } catch (logErr) {
          logger.error({ err: logErr.message, contractId: record.id }, 'Failed to write suspension_logs row for contract-update suspend');
        }
      } else if (['terminated', 'cancelled', 'expired'].includes(newStatus)) {
        await db.query(
          "UPDATE radius SET status = 'inactive' WHERE contract_id = ? AND deleted_at IS NULL",
          [record.id],
        );
        await purgeFreeradiusRows(record.id, req.orgId);
        suspensionService.sendRadiusDisconnect(record.id).catch(() => {});
        // Inventory Phase 3 (migration 391): if this contract still has
        // rented equipment out (ownership='rented', assigned/active), auto-
        // create a technician pickup follow-up — idempotent, and never lets
        // a failure here block the status change that already committed.
        inventorySerialService.ensurePickupWorkOrder(record.id, { orgId: req.orgId, performedBy: req.user?.id || null })
          .catch(err => logger.error({ err: err.message, contractId: record.id }, 'Failed to auto-create equipment pickup work order'));
      }
    }

    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'update',
      tableName: Contract.tableName,
      recordId: record.id,
      oldValues: old,
      newValues: req.body,
    }).catch(() => {});

    let provisioning;
    const newType = req.body.connection_type;
    if (provisioningService.isIpv4ToDualUpgrade(old.connection_type, newType)) {
      provisioning = await provisioningService.enableIpv6Line(db, record);
    }

    topologyContextService.invalidate(record.id, 'contract')
      .catch(err => logger.warn({ err: err.message, contractId: record.id }, 'topology invalidate failed on contract update'));

    res.json({
      data: provisioning ? { ...record, provisioning } : record,
      ...(proration ? {
        proration: { net: proration.net, invoice_id: proration.invoice?.id ?? null, credit_note_id: proration.creditNoteId ?? null },
      } : {}),
    });
  } catch (err) { next(err); }
}

// Free-text ?search=: the client's name, phone or email, the plan's name, the
// PPPoE user, the contract's IP address, or an exact contract or client number.
// Without a search term the generic list answers, unchanged.
const CONTRACT_SORTABLE = ['id', 'client_id', 'plan_id', 'status', 'start_date', 'end_date', 'created_at', 'updated_at'];

router.get('/', requirePermission('contracts.view'), async (req, res, next) => {
  const term = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  if (!term) {
    delete req.query.search;
    return ctrl.list(req, res, next);
  }
  try {
    const { status, page = 1, limit = 50, order_by, order } = req.query;
    const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    const conditions = [
      'ct.organization_id <=> ?',
      'ct.deleted_at IS NULL',
      `(c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? OR p.name LIKE ? OR ct.ip_address LIKE ?
        OR CAST(ct.id AS CHAR) = ? OR CAST(ct.client_id AS CHAR) = ?
        OR EXISTS (SELECT 1 FROM radius r WHERE r.contract_id = ct.id AND r.organization_id <=> ct.organization_id AND r.deleted_at IS NULL AND r.username LIKE ?))`,
    ];
    const params = [req.orgId ?? null, like, like, like, like, like, term, term, like];
    if (typeof status === 'string' && status) {
      conditions.push('ct.status = ?');
      params.push(status);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const from = `FROM contracts ct
        JOIN clients c ON c.id = ct.client_id AND c.organization_id <=> ct.organization_id AND c.deleted_at IS NULL
        LEFT JOIN plans p ON p.id = ct.plan_id /* includes deleted rows: a contract keeps its plan after the plan is archived */`;
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 50), 100);
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeOrderBy = CONTRACT_SORTABLE.includes(order_by) ? order_by : 'id';
    const safeOrder = String(order).toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    // LIMIT/OFFSET are validated integers, inlined; every value stays bound.
    const [rows] = await db.query(
      `SELECT ct.* ${from} ${where} ORDER BY ct.${safeOrderBy} ${safeOrder} LIMIT ${safeLimit} OFFSET ${(safePage - 1) * safeLimit}`,
      params,
    );
    const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total ${from} ${where}`, params);
    res.json({ data: rows, meta: { total, page: safePage, limit: safeLimit, totalPages: Math.ceil(total / safeLimit) } });
  } catch (err) {
    next(err);
  }
});
router.get('/:id', requirePermission('contracts.view'), ctrl.get);
// What this contract will be billed next: the period, the day, the amount.
router.get('/:id/next-billing', requirePermission('contracts.view'), async (req, res, next) => {
  try { res.json({ data: await nextBillingService.forContract(req.orgId, req.params.id) }); } catch (err) { next(err); }
});

// The promotion terms this contract was given, and how much of them is used.
router.get('/:id/promotion', requirePermission('contracts.view'), async (req, res, next) => {
  try {
    await Contract.findByIdOrFail(req.params.id, req.orgId);
    res.json({ data: await promotionService.forContract(db.query.bind(db), req.params.id) });
  } catch (err) { next(err); }
});

// What this contract replaces, and what is replacing it (technology transition).
router.get('/:id/transition', requirePermission('contracts.view'), async (req, res, next) => {
  try { res.json({ data: await contractTransitionService.relations(req.params.id, req.orgId) }); } catch (err) { next(err); }
});

// The contract's path through the network, checked hop by hop, and where a
// fault is: the customer's side, their plan, or ours.
router.get('/:id/network-path', requirePermission('contracts.view'), async (req, res, next) => {
  try { res.json({ data: await customerPathService.pathForContract(req.orgId, req.params.id) }); } catch (err) { next(err); }
});

// Connection checks kept as evidence for this contract.
router.get('/:id/connection-checks', requirePermission('contracts.view'), async (req, res, next) => {
  try {
    await customerPathService.assertContract(req.orgId, req.params.id);
    res.json({ data: await networkIncidentService.listChecks(req.orgId, req.params.id) });
  } catch (err) { next(err); }
});

// Run the check now and keep it as evidence (optionally on a ticket).
router.post('/:id/connection-checks', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const path = await customerPathService.pathForContract(req.orgId, req.params.id);
    const ticketId = Number.isInteger(Number(req.body?.ticket_id)) && Number(req.body.ticket_id) > 0
      ? await customerPathService.ownTicket(req.orgId, path.client_id, Number(req.body.ticket_id))
      : null;
    const kept = await networkIncidentService.recordCheck(req.orgId, path, { source: 'staff', ticketId });
    res.status(201).json({ data: { ...kept, path } });
  } catch (err) { next(err); }
});

router.get('/:id/activation', requirePermission('contracts.view'), async (req, res, next) => {
  try {
    const projection = await activationProjectionPermissions(req);
    const state = await contractActivationService.getActivationState(req.params.id, {
      orgId: req.orgId,
      ...projection,
    });
    res.json({ data: state });
  } catch (err) { next(err); }
});
router.post(
  '/:id/activation/retry-network',
  requirePermission('contracts.update'),
  async (req, res, next) => {
    try {
      const result = await contractActivationService.retryNetworkActivation(req.params.id, {
        orgId: req.orgId,
      });
      await auditLog.log({
        userId: req.user?.id, organizationId: req.orgId,
        action: 'activation_network_retry', tableName: Contract.tableName,
        recordId: Number(req.params.id),
        newValues: {
          service_order_id: result.service_order_id,
          radius_id: result.radius_id,
          nas_id: result.nas_id,
          success: result.success,
        },
      }).catch(() => {});
      res.json({ data: result });
    } catch (err) { next(err); }
  },
);
router.post(
  '/:id/activation/prepare',
  requirePermission('contracts.update'),
  validate(prepareContractActivation, { strip: true }),
  async (req, res, next) => {
    try {
      const canStartInstallation = await userHasPermission(req, 'installations.start');
      if (!canStartInstallation) {
        throw new ForbiddenError('Preparing a new installation requires installations.start');
      }
      const projection = await activationProjectionPermissions(req);
      const state = await contractActivationService.prepareActivation(req.params.id, {
        orgId: req.orgId,
        userId: req.user?.id ?? null,
        assignedTo: req.body.assigned_to ?? null,
        canStartInstallation,
        ...projection,
      });
      await auditLog.log({
        userId: req.user?.id, organizationId: req.orgId,
        action: 'activation_prepare', tableName: Contract.tableName,
        recordId: Number(req.params.id),
        newValues: {
          service_order_id: state.service_order?.id || null,
          work_order_id: state.work_order?.id || null,
          assigned_to: req.body.assigned_to ?? null,
        },
      }).catch(() => {});
      res.json({ data: state });
    } catch (err) { next(err); }
  },
);
router.post(
  '/:id/activate',
  requirePermission('contracts.update'),
  validate(activateContract, { strip: true }),
  async (req, res, next) => {
    try {
      const canCreateInvoice = req.body.billing !== 'create_invoice'
        || await userHasPermission(req, 'invoices.create');
      if (!canCreateInvoice) {
        throw new ForbiddenError('Creating an installation invoice requires invoices.create');
      }
      const projection = await activationProjectionPermissions(req);
      const state = await contractActivationService.activate(req.params.id, {
        orgId: req.orgId,
        userId: req.user?.id ?? null,
        billing: req.body.billing,
        installationFee: req.body.installation_fee,
        description: req.body.description,
        canCreateInvoice,
        ...projection,
      });
      await auditLog.log({
        userId: req.user?.id, organizationId: req.orgId,
        action: 'activate', tableName: Contract.tableName,
        recordId: Number(req.params.id),
        newValues: {
          status: state.status,
          service_order_id: state.service_order?.id || null,
          invoice_id: state.invoice?.id || null,
        },
      }).catch(() => {});
      res.json({ data: state });
    } catch (err) { next(err); }
  },
);
router.post(
  '/:id/activation/cancel',
  requirePermission('contracts.update'),
  async (req, res, next) => {
    try {
      const projection = await activationProjectionPermissions(req);
      const state = await contractActivationService.cancelActivation(req.params.id, {
        orgId: req.orgId,
        ...projection,
      });
      await auditLog.log({
        userId: req.user?.id,
        organizationId: req.orgId,
        action: 'cancel_activation',
        tableName: Contract.tableName,
        recordId: Number(req.params.id),
        newValues: state.cancellation,
      }).catch(() => {});
      res.json({ data: state });
    } catch (err) { next(err); }
  },
);
router.post('/', requirePermission('contracts.create'), validate(createContract, { strip: false }), async (req, res, next) => {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    if (req.orgId) req.body.organization_id = req.orgId;
    if (Object.prototype.hasOwnProperty.call(req.body, 'mx_contract_environment')) {
      throw new ValidationError('mx_contract_environment is server-managed');
    }
    // Take the same organization/profile lock used by locale changes and the
    // contract-environment switch before any locale-dependent validation.
    // The later source resolver reuses the transaction and may safely lock the
    // same rows again; no stale MX check can commit after a locale change.
    const lockedOrganization = await mxRegisteredTemplateService
      .loadOrganizationContractEnvironment(conn.query.bind(conn), {
        orgId: req.orgId,
        lock: true,
      });
    if (!lockedOrganization) throw new ValidationError('Contract organization does not exist');
    await assertFacturarJurisdiction(
      req.body,
      req.orgId,
      conn,
      lockedOrganization,
    );

    // Build the contract insert from fillable columns (transactional write).
    const filtered = {};
    for (const key of Contract.fillable) {
      if (req.body[key] !== undefined) filtered[key] = req.body[key];
    }
    // The line remains offline until the activation workflow proves the
    // technician test + acceptance (+ MX signatures where applicable).
    filtered.status = 'pending';

    // Reject duplicate static IPs before creating the contract.
    if (filtered.ip_address) {
      await provisioningService.assertIpAvailable(conn, {
        ip: filtered.ip_address,
        organizationId: req.orgId,
      });
    }

    // A new contract may only run on a live (non-archived) plan that belongs
    // to this organization, or a global plan (organization_id IS NULL).
    const plan = await assertPlanSelectable(conn, filtered.plan_id, req.orgId);

    // The technology is decided now and does not change afterwards.
    filtered.access_technology = technologyForNewContract(plan.access_technology, filtered.access_technology);

    // Technology transition: this contract takes over from another one, which
    // is terminated when this one is activated (migration 021).
    if (filtered.replaces_contract_id !== undefined && filtered.replaces_contract_id !== null) {
      await contractTransitionService.assertCanReplace(conn, {
        orgId: req.orgId,
        clientId: filtered.client_id,
        replacesId: filtered.replaces_contract_id,
        technology: filtered.access_technology,
      });
    }

    const activeMxSource = await mxRegisteredTemplateService.resolveActiveContractSource(
      conn.query.bind(conn),
      {
        orgId: req.orgId,
        contractTemplateMxId: filtered.contract_template_mx_id,
        lock: true,
      },
    );
    if (activeMxSource) {
      filtered.contract_template_mx_id = activeMxSource.contractTemplateMxId;
      filtered.mx_contract_environment = activeMxSource.contractEnvironment;
    } else {
      delete filtered.contract_template_mx_id;
      delete filtered.mx_contract_environment;
    }

    // Reject a client_id that does not belong to this organization (security
    // hardening — mirrors serviceOrders.js#assertServiceOrderFks, PR #388).
    // Without this, a contract could be created against another
    // organization's client, exposing that client's PII on the response and
    // — for pppoe contracts — provisioning a live RADIUS account bound to a
    // foreign client.
    if (filtered.client_id !== undefined) {
      const client = await Client.findById(filtered.client_id, req.orgId);
      if (!client) throw new ValidationError('client_id does not belong to this organization');
    }

    const cols = Object.keys(filtered);
    const [ins] = await conn.query(
      `INSERT INTO contracts (${cols.map(c => `\`${c}\``).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
      Object.values(filtered),
    );
    const contractId = ins.insertId;

    // The install promotion chosen for this contract: the terms are copied
    // now, in this transaction, so the contract never exists without them.
    if (req.body.promotion_id) {
      const exec = conn.query.bind(conn);
      const promotion = await promotionService.selectableInstallPromotion(exec, req.orgId, req.body.promotion_id);
      await promotionService.attachToContract(exec, {
        orgId: req.orgId, contractId, promotion, userId: req.user?.id ?? null,
      });
    }

    // Resolve a readable username seed from the client name when available.
    let seed;
    try {
      const [clientRows] = await conn.query('SELECT name FROM clients WHERE id = ? LIMIT 1', [filtered.client_id]);
      seed = clientRows[0] && clientRows[0].name;
    } catch { /* seed is optional */ }

    const provisioning = await provisioningService.provisionNewContract(
      conn,
      { id: contractId, ...filtered },
      { seed },
    );

    await conn.commit();

    const record = await Contract.findById(contractId, req.orgId);
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'create',
      tableName: Contract.tableName,
      recordId: contractId,
      newValues: filtered,
    }).catch(() => {});

    res.status(201).json({ data: { ...record, provisioning } });
  } catch (err) {
    await conn.rollback();
    next(err);
  } finally {
    conn.release();
  }
});
router.put('/:id', requirePermission('contracts.update'), validate(updateContract, { strip: false }), updateContractHandler);
router.patch('/:id', requirePermission('contracts.update'), validate(patchContract, { strip: false }), updateContractHandler);
router.delete('/:id', requirePermission('contracts.delete'), async (req, res, next) => {
  try {
    const old = await Contract.findByIdOrFail(req.params.id, req.orgId);
    if (!['cancelled', 'terminated', 'expired'].includes(old.status)) {
      if (old.status === 'pending') {
        throw new ValidationError(
          'Cancel the pending activation before deleting this contract',
        );
      }
      throw new ValidationError(
        'Terminate live or suspended service before deleting this contract',
      );
    }
    const preparesNetworkCleanup = old.status !== 'active'
        && (old.test_window_expires_at
          || Number(old.test_window_cleanup_pending) === 1
          || provisioningService.isPppoe(old.connection_type));
    let cleanupPreparation = null;
    if (preparesNetworkCleanup) {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        cleanupPreparation = await testWindowService.prepareExternalCleanup(conn, old.id, {
          orgId: req.orgId,
          expectedStatuses: [old.status],
          expectedConnectionTypes: [old.connection_type],
        });
        await Contract.delete(req.params.id, req.orgId, { exec: conn.query.bind(conn) });
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      if (cleanupPreparation.cleanup_required) {
        await testWindowService.finalizeMarkedCleanup(old.id, {
          orgId: req.orgId,
          radius: cleanupPreparation.radius,
          reason: 'contract_delete',
        }).catch(err => logger.warn(
          { err: err.message, contractId: old.id },
          'Contract delete committed; external network cleanup remains pending',
        ));
      }
    } else {
      await Contract.delete(req.params.id, req.orgId);
    }
    topologyContextService.invalidate(old.id, 'contract')
      .catch(err => logger.warn({ err: err.message, contractId: old.id }, 'topology invalidate failed on contract delete'));
    res.status(204).send();
  } catch (err) { next(err); }
});
router.post('/:id/restore', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const [archivedRows] = await db.query(
      `SELECT * FROM contracts
        WHERE id = ? AND organization_id = ? AND deleted_at IS NOT NULL
        LIMIT 1`,
      [req.params.id, req.orgId],
    );
    if (archivedRows[0]) {
      await mxRegisteredTemplateService.assertSandboxContractCanResume(
        db.query.bind(db),
        { contract: archivedRows[0], context: 'Archived contract' },
      );
    }
    const record = await Contract.restore(req.params.id, req.orgId);
    topologyContextService.invalidate(record.id, 'contract')
      .catch(err => logger.warn({ err: err.message, contractId: record.id }, 'topology invalidate failed on contract restore'));
    res.json({ data: record });
  } catch (err) { next(err); }
});

// Contract add-ons
router.get('/:id/addons', requirePermission('contracts.view'), async (req, res, next) => {
  try {
    // 404 for a contract outside the caller's organization (not an empty list,
    // which would confirm the id exists); getAddons is also org-scoped.
    await Contract.findByIdOrFail(req.params.id, req.orgId);
    const addons = await Contract.getAddons(req.params.id, req.orgId);
    res.json({ data: addons });
  } catch (err) {
    next(err);
  }
});

// Suspend a contract and immediately kick the active RADIUS session via CoA Disconnect-Request
router.post('/:id/suspend', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const [contracts] = await db.query(
      'SELECT * FROM contracts WHERE id = ? AND organization_id = ?',
      [req.params.id, req.orgId],
    );
    if (!contracts[0]) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Contract not found' } });
    }
    if (contracts[0].status === 'suspended') {
      return res.status(422).json({ error: { code: 'ALREADY_SUSPENDED', message: 'Contract is already suspended' } });
    }
    const outcome = await suspensionService.suspendContract(
      parseInt(req.params.id, 10),
      req.body.rule_id || null,
      req.user.id,
      req.body.invoice_id || null,
    );
    // The service re-checks under a row lock and skips a contract that is not
    // active, a suspension-exempt client, or (with a rule) a paid-up one.
    // Reporting 'suspended' for a skip told staff the service was cut while
    // the subscriber stayed online.
    if (outcome?.skipped) {
      const code = outcome.code || outcome.reason;
      const message = {
        CONTRACT_NOT_ACTIVE: 'Only an active contract can be suspended',
        NO_OVERDUE_BALANCE: 'The contract has no overdue balance for this rule',
        SUSPENSION_EXEMPT: 'The client is exempt from suspension',
      }[code] || 'The contract was not suspended';
      const error = { code, message };
      // The exemption's reason is the operator's own free text.
      if (code === 'SUSPENSION_EXEMPT' && outcome.reason) error.reason = outcome.reason;
      return res.status(422).json({ error });
    }
    res.json({ data: { contract_id: parseInt(req.params.id, 10), status: 'suspended' } });
  } catch (err) {
    next(err);
  }
});

// Unsuspend a contract and restore RADIUS access via CoA-Request
router.post('/:id/unsuspend', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const [contracts] = await db.query(
      'SELECT * FROM contracts WHERE id = ? AND organization_id = ?',
      [req.params.id, req.orgId],
    );
    if (!contracts[0]) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Contract not found' } });
    }
    if (contracts[0].status !== 'suspended') {
      return res.status(422).json({ error: { code: 'NOT_SUSPENDED', message: 'Contract is not suspended' } });
    }
    const outcome = await suspensionService.reconnectContract(
      parseInt(req.params.id, 10),
      req.user.id,
      req.body.invoice_id || null,
      { orgId: req.orgId },
    );
    res.json({
      data: outcome || {
        contract_id: parseInt(req.params.id, 10), status: 'active', activation_required: false,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Renew (reinstate) a contract — allowed from suspended, expired, cancelled, or
// terminated states. The contract-status FSM trigger permits the *->active
// transition for all of these as of migration 362; before that, renewing a
// cancelled/expired/terminated contract was rejected by the database trigger.
router.post('/:id/renew', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM contracts WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    const contract = rows[0];
    if (!contract) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Contract not found' } });
    }
    const renewableStatuses = ['suspended', 'expired', 'cancelled', 'terminated'];
    if (!renewableStatuses.includes(contract.status)) {
      return res.status(422).json({
        error: { code: 'NOT_RENEWABLE', message: `Cannot renew a contract with status '${contract.status}'` },
      });
    }
    const updates = { status: 'active' };
    if (req.body.end_date !== undefined) updates.end_date = req.body.end_date || null;
    if (req.body.plan_id) updates.plan_id = req.body.plan_id;
    // A renewal may not move the contract onto an archived plan, or one
    // belonging to a different organization (keeping the current plan,
    // archived or not, is fine).
    if (req.body.plan_id && Number(req.body.plan_id) !== Number(contract.plan_id)) {
      await assertPlanSelectable(db, req.body.plan_id, req.orgId);
      await assertPlanKeepsTechnology(db, contract, req.body.plan_id, req.orgId);
      await assertPlanFitsClient(db, req.body.plan_id, contract.client_id, req.orgId);
    }

    // A terminal/suspended contract with no first-activation marker was never
    // legitimately live (for example: pending -> cancelled). Reinstating it
    // directly would bypass commissioning, acceptance, and—on MX tenants—the
    // client's signatures. Shut down any leftover test/NAS credentials, move
    // it back to pending through the explicit FSM edge, and hand it back to
    // the guided activation flow. Existing/imported subscribers carry the
    // durable marker and continue through the ordinary direct-renew path.
    if (!contract.first_activated_at) {
      const pppoe = provisioningService.isPppoe(contract.connection_type);
      let cleanupPreparation = null;
      if (pppoe) {
        const conn = await db.getConnection();
        try {
          await conn.beginTransaction();
          // Preserve the legal-source lock order used by activation: contract,
          // organization/profile provenance, then all RADIUS identities.
          const [lockedRows] = await conn.query(
            `SELECT * FROM contracts
              WHERE id = ? AND organization_id = ? AND deleted_at IS NULL
              FOR UPDATE`,
            [contract.id, req.orgId],
          );
          const locked = lockedRows[0];
          if (!locked
              || locked.status !== contract.status
              || locked.connection_type !== contract.connection_type
              || locked.first_activated_at) {
            throw new ValidationError('Contract renewal was modified concurrently — reload and retry');
          }
          await mxRegisteredTemplateService.assertSandboxContractCanResume(
            conn.query.bind(conn),
            { contract: locked, context: 'Contract renewal', lock: true },
          );
          cleanupPreparation = await testWindowService.prepareExternalCleanup(
            conn,
            contract.id,
            {
              orgId: req.orgId,
              expectedStatuses: [contract.status],
              expectedConnectionTypes: [contract.connection_type],
              requireNeverActivated: true,
            },
          );

          const resetSets = ["status = 'pending'"];
          const resetParams = [];
          if (Object.prototype.hasOwnProperty.call(updates, 'end_date')) {
            resetSets.push('end_date = ?');
            resetParams.push(updates.end_date);
          }
          if (Object.prototype.hasOwnProperty.call(updates, 'plan_id')) {
            resetSets.push('plan_id = ?');
            resetParams.push(updates.plan_id);
          }
          const [reset] = await conn.query(
            `UPDATE contracts SET ${resetSets.join(', ')}
              WHERE id = ? AND organization_id = ? AND status = ?
                AND first_activated_at IS NULL AND deleted_at IS NULL`,
            [...resetParams, locked.id, req.orgId, locked.status],
          );
          if (reset.affectedRows !== 1) {
            throw new ValidationError('Contract renewal was modified concurrently — reload and retry');
          }
          await conn.commit();
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
        if (cleanupPreparation.cleanup_required) {
          await testWindowService.finalizeMarkedCleanup(contract.id, {
            orgId: req.orgId,
            radius: cleanupPreparation.radius,
            reason: 'first_activation_reset',
          }).catch(err => logger.warn(
            { err: err.message, contractId: contract.id },
            'Contract renewal reset committed; external network cleanup remains pending',
          ));
        }
      } else {
        await mxRegisteredTemplateService.assertSandboxContractCanResume(
          db.query.bind(db),
          { contract, context: 'Contract renewal' },
        );
        const resetSets = ["status = 'pending'"];
        const resetParams = [];
        resetSets.push('test_window_expires_at = NULL');
        resetSets.push('test_window_cleanup_pending = 0');
        resetSets.push('test_window_cleanup_attempted_at = NULL');
        if (Object.prototype.hasOwnProperty.call(updates, 'end_date')) {
          resetSets.push('end_date = ?');
          resetParams.push(updates.end_date);
        }
        if (Object.prototype.hasOwnProperty.call(updates, 'plan_id')) {
          resetSets.push('plan_id = ?');
          resetParams.push(updates.plan_id);
        }
        const [reset] = await db.query(
          `UPDATE contracts SET ${resetSets.join(', ')}
            WHERE id = ? AND organization_id = ? AND status = ?
              AND first_activated_at IS NULL AND deleted_at IS NULL`,
          [...resetParams, contract.id, req.orgId, contract.status],
        );
        if (reset.affectedRows !== 1) {
          await mxRegisteredTemplateService.assertSandboxContractCanResume(
            db.query.bind(db),
            { contract, context: 'Contract renewal' },
          );
          throw new ValidationError('Contract renewal was modified concurrently — reload and retry');
        }
      }
      const record = await Contract.findByIdOrFail(contract.id, req.orgId);
      await auditLog.log({
        userId: req.user?.id,
        organizationId: req.orgId,
        action: 'renew_activation_reset',
        tableName: Contract.tableName,
        recordId: record.id,
        oldValues: { status: contract.status, first_activated_at: null },
        newValues: { ...updates, status: 'pending', activation_required: true },
      }).catch(() => {});
      return res.json({
        data: { ...record, activation_required: true },
        activation_required: true,
      });
    }

    const renewal = await contractActivationService.renewPreviouslyActivated(contract.id, {
      orgId: req.orgId,
      endDate: Object.prototype.hasOwnProperty.call(updates, 'end_date')
        ? updates.end_date
        : undefined,
      planId: Object.prototype.hasOwnProperty.call(updates, 'plan_id')
        ? updates.plan_id
        : undefined,
    });
    const record = renewal.contract;
    const provisioning = renewal.provisioning;
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'renew',
      tableName: Contract.tableName,
      recordId: record.id,
      oldValues: { status: contract.status },
      newValues: {
        ...updates,
        radius_reprovisioned: Boolean(provisioning),
        network_activation: renewal.network_activation,
      },
    }).catch(() => {});
    // When a RADIUS account was recreated, return its (fresh) credentials so the
    // operator can reconfigure the subscriber's CPE.
    res.json({
      data: { ...record, activation_required: false },
      activation_required: false,
      network_activation: renewal.network_activation,
      ...(provisioning && provisioning.pppoe ? { provisioning } : {}),
    });
  } catch (err) { next(err); }
});

// Regenerate the PPPoE credentials (rotate the password) for a contract's RADIUS
// account. The username is kept stable; a fresh cleartext password is generated,
// stored, and — best-effort — pushed to the subscriber's NAS (RouterOS direct-API
// devices). The new credentials are returned so the operator can reconfigure the
// subscriber's CPE. Use /renew to (re)provision an account that does not exist yet.
router.post('/:id/regenerate-pppoe', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM contracts WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    const contract = rows[0];
    if (!contract) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Contract not found' } });
    }
    if (contract.connection_type !== 'pppoe' && contract.connection_type !== 'pppoe_dual') {
      return res.status(422).json({ error: { code: 'NOT_PPPOE', message: 'Contract is not a PPPoE contract' } });
    }

    const [radRows] = await db.query(
      'SELECT * FROM radius WHERE contract_id = ? AND deleted_at IS NULL LIMIT 1',
      [contract.id],
    );
    const radius = radRows[0];
    if (!radius) {
      return res.status(422).json({
        error: { code: 'NO_PPPOE_ACCOUNT', message: 'This contract has no PPPoE account. Renew the contract to provision one.' },
      });
    }

    const password = provisioningService.generatePassword();
    await db.query('UPDATE radius SET password = ? WHERE id = ?', [password, radius.id]);

    // Best-effort: push the new secret only for formally active service. A
    // pending/suspended/terminal contract may rotate its stored credential,
    // but materialising a local RouterOS PPP secret would create an unbounded
    // network path outside the technician test-window lifecycle.
    // FreeRADIUS-SQL deployments pick the new password up on the next sync. The
    // subscriber's CPE must still be reconfigured with these credentials.
    let pushed = false;
    if (radius.nas_id && contract.status === 'active') {
      try {
        const nas = await Nas.findByIdOrFail(radius.nas_id, req.orgId);
        await routerProvisioningService.pushSubscriber(nas, {
          username: radius.username,
          password,
          profile: radius.profile,
          comment: 'VigaBSS radius#' + radius.id + ' contract#' + contract.id,
        });
        pushed = true;
      } catch (e) {
        logger.warn({ err: e, contractId: contract.id }, 'regenerate-pppoe: NAS push failed (best-effort)');
      }
    }

    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'regenerate_pppoe',
      tableName: 'radius',
      recordId: radius.id,
      oldValues: {},
      newValues: { username: radius.username, pushed }, // never log the password
    }).catch(() => {});

    res.json({ data: { username: radius.username, password }, pushed });
  } catch (err) { next(err); }
});

// Terminate a contract — permanently ends service. Allowed from active or suspended.
// Sends RADIUS Disconnect-Request when terminating an active/suspended contract.
router.post('/:id/terminate', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const record = await terminateContract(req.params.id, req.orgId, { userId: req.user?.id || null });
    res.json({ data: record });
  } catch (err) { next(err); }
});

router.post('/:id/addons', requirePermission('contracts.update'), validate(createContractAddon, { strip: false }), async (req, res, next) => {
  try {
    const { plan_addon_id, quantity, unit_price, start_date, end_date } = req.body;
    // The contract must belong to the caller's organization (404 otherwise),
    // and the catalog add-on must be the org's own or a global (NULL-org)
    // catalog row — otherwise generateInvoice would bill a foreign tenant's
    // contract or reference another tenant's catalog.
    await Contract.findByIdOrFail(req.params.id, req.orgId);
    const [addonRows] = await db.query(
      `SELECT id, price FROM plan_addons
       WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL`,
      [plan_addon_id, req.orgId],
    );
    if (!addonRows[0]) {
      throw new ValidationError('plan_addon_id does not reference an add-on in this organization', [
        { field: 'plan_addon_id', message: 'Add-on not found in this organization' },
      ]);
    }
    const [result] = await db.query(
      `INSERT INTO contract_addons (contract_id, plan_addon_id, quantity, unit_price, start_date, end_date, status)
       VALUES (?, ?, ?, ?, ?, ?, 'active')`,
      // Both columns are NOT NULL: an omitted price is the catalog price and an
      // omitted start is today (they were bound as undefined, a 500).
      [req.params.id, plan_addon_id, quantity || 1, unit_price ?? addonRows[0].price,
        start_date || businessToday(), end_date ?? null],
    );
    const [rows] = await db.query('SELECT * FROM contract_addons WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

// No route could change or stop an add-on, so one created by mistake, or one
// the subscriber dropped, billed on every invoice for ever (GQL-03).
async function findContractAddon(req) {
  await Contract.findByIdOrFail(req.params.id, req.orgId);
  const [rows] = await db.query(
    'SELECT * FROM contract_addons WHERE id = ? AND contract_id = ? AND deleted_at IS NULL',
    [req.params.addonId, req.params.id],
  );
  if (!rows[0]) throw new NotFoundError('Contract add-on');
  return rows[0];
}

router.patch('/:id/addons/:addonId', requirePermission('contracts.update'), validate(updateContractAddon, { strip: false }), async (req, res, next) => {
  try {
    const addon = await findContractAddon(req);
    if (addon.status !== 'active') {
      throw new AppError(`This add-on is ${addon.status}; only an active add-on can be changed.`, 422, 'ADDON_NOT_ACTIVE');
    }
    const fields = ['quantity', 'unit_price', 'end_date', 'notes'].filter((f) => req.body[f] !== undefined);
    if (fields.length === 0) return res.json({ data: addon });
    await db.query(
      `UPDATE contract_addons SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`,
      [...fields.map((f) => req.body[f]), addon.id],
    );
    const [rows] = await db.query('SELECT * FROM contract_addons WHERE id = ?', [addon.id]);
    res.json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Cancelling stops billing from the next period: end_date is set to today
// unless an earlier end was already agreed.
router.post('/:id/addons/:addonId/cancel', requirePermission('contracts.update'), async (req, res, next) => {
  try {
    const addon = await findContractAddon(req);
    if (addon.status === 'active') {
      await db.query(
        `UPDATE contract_addons
            SET status = 'cancelled', end_date = LEAST(COALESCE(end_date, ${sqlBusinessToday()}), ${sqlBusinessToday()})
          WHERE id = ? AND status = 'active'`,
        [addon.id],
      );
    }
    const [rows] = await db.query('SELECT * FROM contract_addons WHERE id = ?', [addon.id]);
    res.json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
