// =============================================================================
// VigaBSS 5.0 — CPE Management Routes (§8.1/§8.3/§8.4)
// =============================================================================
// Mounted at /api/v1/cpe-management
// =============================================================================

'use strict';

const { Router } = require('express');
const db = require('../config/database');
const CpeDevice = require('../models/CpeDevice');
const _CpeParameter = require('../models/CpeParameter');
const CpeTask = require('../models/CpeTask');
const CpeFirmwareVersion = require('../models/CpeFirmwareVersion');
const CpeFirmwareCampaign = require('../models/CpeFirmwareCampaign');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { rejectOrgReassignment } = require('../middleware/rejectOrgReassignment');
const {
  createCpeDevice,
  updateCpeDevice,
} = require('../middleware/schemas/cpeDevices');
const {
  registerSerial: registerSerialSchema,
  installEquipment: installEquipmentSchema,
  uninstallEquipment: uninstallEquipmentSchema,
} = require('../middleware/schemas/inventorySerials');
const { createCpeTask } = require('../middleware/schemas/cpeTasks');
const {
  createCpeFirmwareVersion,
  updateCpeFirmwareVersion,
} = require('../middleware/schemas/cpeFirmwareVersions');
const {
  createCpeFirmwareCampaign,
  updateCpeFirmwareCampaign,
} = require('../middleware/schemas/cpeFirmwareCampaigns');
const bcrypt = require('bcryptjs');
const { ValidationError } = require('../utils/errors');
// §8.3
const cpeDiagnosticsService = require('../services/cpeDiagnosticsService');
const cwmpSessionService = require('../services/cwmpSessionService');
const cpeSessionLogService = require('../services/cpeSessionLogService');
const genie = require('../services/genieAcsClient');
const logger = require('../utils/logger').child({ service: 'cpeManagement' });
// §8.4
const cpeInventoryService = require('../services/cpeInventoryService');
const cpeFirmwareCampaignService = require('../services/cpeFirmwareCampaignService');

const CAMPAIGN_EXECUTOR_COLUMNS = ['status', 'started_at', 'completed_at', 'total_devices', 'completed_devices', 'failed_devices', 'result_summary'];
// Inventory Phase 3 (migration 391)
const inventorySerialService = require('../services/inventorySerialService');
const { assertOwnedReferences, ownedReferences } = require('../utils/ownedReferences');

// Body links on a CPE unit that point at other tenant-owned rows (TNA-09).
// cpe_profile_id is not listed: profiles may be installation-global and are
// verified by the CPE-profile routes' own rules.
const CPE_DEVICE_REFS = {
  device_id: 'devices',
  contract_id: 'contracts',
  subscriber_id: 'clients',
  inventory_item_id: 'inventory_items',
};

const router = Router();

router.use(authenticate);
router.use(orgScope);

// ---------------------------------------------------------------------------
// CPE Devices
// ---------------------------------------------------------------------------

router.get('/devices', requirePermission('cpe_devices.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;

    const conditions = ['d.deleted_at IS NULL'];
    const params = [];

    if (req.orgId) {
      conditions.push('d.organization_id = ?');
      params.push(req.orgId);
    }
    if (req.query.status) {
      conditions.push('d.status = ?');
      params.push(req.query.status);
    }
    if (req.query.manufacturer) {
      conditions.push('d.manufacturer = ?');
      params.push(req.query.manufacturer);
    }
    if (req.query.model_name) {
      conditions.push('d.model_name = ?');
      params.push(req.query.model_name);
    }
    // Inventory Phase 3 (migration 391) filters — used by the install-time
    // serial picker (lifecycle_state=in_stock&inventory_item_id=N), the
    // client profile "assigned equipment" section (subscriber_id=N), and the
    // service-order Equipment panel's "currently assigned" list (contract_id=N).
    if (req.query.lifecycle_state) {
      conditions.push('d.lifecycle_state = ?');
      params.push(req.query.lifecycle_state);
    }
    if (req.query.inventory_item_id) {
      conditions.push('d.inventory_item_id = ?');
      params.push(req.query.inventory_item_id);
    }
    // An exact serial, as read off the label (field mode's install by serial).
    if (req.query.serial_number) {
      conditions.push('d.serial_number = ?');
      params.push(String(req.query.serial_number).trim());
    }
    if (req.query.subscriber_id) {
      conditions.push('d.subscriber_id = ?');
      params.push(req.query.subscriber_id);
    }
    if (req.query.contract_id) {
      conditions.push('d.contract_id = ?');
      params.push(req.query.contract_id);
    }

    if (req.query.device_id) {
      conditions.push('d.device_id = ?');
      params.push(req.query.device_id);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await db.query(
      `SELECT d.*, i.name AS item_name, i.sku AS item_sku, c.name AS subscriber_name
       FROM cpe_devices d
       LEFT JOIN inventory_items i ON i.id = d.inventory_item_id AND i.organization_id <=> d.organization_id
       LEFT JOIN clients c ON c.id = d.subscriber_id AND c.organization_id <=> d.organization_id
       ${where} ORDER BY d.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM cpe_devices d ${where}`,
      params,
    );

    res.json({ data: rows, meta: { total, page, limit } });
  } catch (err) { next(err); }
});

router.get('/devices/:id', requirePermission('cpe_devices.view'), async (req, res, next) => {
  try {
    const device = await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const [params] = await db.query(
      'SELECT * FROM cpe_parameters WHERE cpe_device_id = ? ORDER BY parameter_path ASC LIMIT 100',
      [device.id],
    );
    res.json({ data: { ...device, parameters: params } });
  } catch (err) { next(err); }
});

// strip: lifecycle_state, inventory_item_id, ownership and subscriber_id are
// moved only by the install, pickup and lifecycle flows; undeclared fields used
// to reach the table and skip their guards (TNA-29).
router.post('/devices', requirePermission('cpe_devices.create'), validate(createCpeDevice, { strip: true }), ownedReferences(CPE_DEVICE_REFS), async (req, res, next) => {
  try {
    const data = { ...req.body, organization_id: req.orgId };
    if (data.acs_password) {
      data.acs_password_hash = await bcrypt.hash(data.acs_password, 10);
      delete data.acs_password;
    }
    const record = await CpeDevice.create(data);
    res.status(201).json({ data: record });
  } catch (err) { next(err); }
});

router.put('/devices/:id', requirePermission('cpe_devices.update'), rejectOrgReassignment, validate(updateCpeDevice, { strip: true }), ownedReferences(CPE_DEVICE_REFS), async (req, res, next) => {
  try {
    const data = { ...req.body };
    if (data.acs_password) {
      data.acs_password_hash = await bcrypt.hash(data.acs_password, 10);
      delete data.acs_password;
    }
    const record = await CpeDevice.update(req.params.id, data, req.orgId);
    res.json({ data: record });
  } catch (err) { next(err); }
});

// Deleting a unit is not a way to move it out of stock or off a subscriber
// (FE2-04). An installed unit dropped out of the cancellation pickup and its
// serial could be registered again; a tracked unit left inventory_stock and
// the ledger unchanged. Those go through uninstall, pickup or RMA, which keep
// stock and the ledger in step. Only untracked rows (for example
// auto-registered TR-069 devices) can be deleted.
router.delete('/devices/:id', requirePermission('cpe_devices.delete'), async (req, res, next) => {
  try {
    const existing = await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    if (['assigned', 'active'].includes(existing.lifecycle_state)) {
      return res.status(422).json({
        error: {
          code: 'CPE_UNIT_INSTALLED',
          message: 'This unit is installed for a subscriber. Uninstall it or complete the pickup before deleting it.',
        },
      });
    }
    if (existing.inventory_item_id) {
      return res.status(422).json({
        error: {
          code: 'CPE_UNIT_TRACKED',
          message: 'This unit is tracked in inventory. Take it out of stock through the pickup or RMA flow so stock and the ledger stay correct.',
        },
      });
    }
    await CpeDevice.delete(req.params.id, req.orgId);
    // GenieACS forgets it too, or a unit that comes back starts from old readings.
    if (genie.enabled() && existing.acs_device_id) {
      await genie.deleteDevice(existing.acs_device_id)
        .catch(err => logger.warn({ err: err.message, cpeDeviceId: existing.id }, 'GenieACS still lists a deleted router'));
    }
    res.status(204).send();
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// CPE Parameters
// ---------------------------------------------------------------------------

router.get('/devices/:id/parameters', requirePermission('cpe_parameters.view'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(500, Math.max(1, parseInt(req.query.limit, 10) || 100));
    const offset = (page - 1) * limit;

    const conditions = ['cpe_device_id = ?'];
    const params = [req.params.id];

    if (req.query.prefix) {
      conditions.push('parameter_path LIKE ?');
      params.push(`${req.query.prefix}%`);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const [rows] = await db.query(
      `SELECT * FROM cpe_parameters ${where} ORDER BY parameter_path ASC LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM cpe_parameters ${where}`,
      params,
    );

    res.json({ data: rows, meta: { total, page, limit } });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// CPE Tasks
// ---------------------------------------------------------------------------

// A Wi-Fi passphrase or password queued for the ACS stays in cpe_tasks until
// delivered, but is never returned to staff (SUP-13).
const SECRET_PARAMETER = /(PreSharedKey|KeyPassphrase|Password|Passphrase)$/i;
function redactTaskSecrets(task) {
  let params = task.parameters;
  if (typeof params === 'string') {
    try { params = JSON.parse(params); } catch { return task; }
  }
  if (!Array.isArray(params)) return task;
  return {
    ...task,
    parameters: params.map(p => (p && SECRET_PARAMETER.test(String(p.name || '')) ? { ...p, value: '********' } : p)),
  };
}

router.get('/devices/:id/tasks', requirePermission('cpe_tasks.view'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = (page - 1) * limit;

    const [rows] = await db.query(
      `SELECT * FROM cpe_tasks WHERE cpe_device_id = ? ORDER BY queued_at DESC LIMIT ${limit} OFFSET ${offset}`,
      [req.params.id],
    );
    const [[{ total }]] = await db.query(
      'SELECT COUNT(*) AS total FROM cpe_tasks WHERE cpe_device_id = ?',
      [req.params.id],
    );

    res.json({ data: rows.map(redactTaskSecrets), meta: { total, page, limit } });
  } catch (err) { next(err); }
});

router.post('/devices/:id/tasks', requirePermission('cpe_tasks.create'), validate(createCpeTask, { strip: false }), async (req, res, next) => {
  try {
    const params = req.body.parameters;
    if (params !== undefined && params !== null && typeof params !== 'object') {
      throw new ValidationError('Validation failed', [{ field: 'parameters', message: 'parameters must be an object or an array' }]);
    }
    if (req.body.task_type === 'set_parameter_values' && cwmpSessionService.setParameterList(params).length === 0) {
      throw new ValidationError('Validation failed', [{ field: 'parameters', message: 'set_parameter_values needs at least one {name, value}' }]);
    }
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);

    const record = await CpeTask.create({
      organization_id: req.orgId,
      cpe_device_id: parseInt(req.params.id, 10),
      task_type: req.body.task_type,
      parameters: req.body.parameters ? JSON.stringify(req.body.parameters) : null,
      priority: req.body.priority || 5,
      status: 'queued',
      created_by: req.user?.id || null,
    });

    res.status(201).json({ data: record });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Batch parameter push
// ---------------------------------------------------------------------------

router.post('/devices/batch-parameter-push', requirePermission('cpe_tasks.create'), async (req, res, next) => {
  try {
    const { cpe_ids, parameters } = req.body;
    if (!Array.isArray(cpe_ids) || cpe_ids.length === 0) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'cpe_ids array required' } });
    }
    if (!Array.isArray(parameters) || parameters.length === 0) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'parameters array required' } });
    }

    const created = [];
    for (const cpeId of cpe_ids) {
      const device = await CpeDevice.findById(cpeId, req.orgId);
      if (!device) continue;

      const task = await CpeTask.create({
        organization_id: req.orgId,
        cpe_device_id: cpeId,
        task_type: 'set_parameter_values',
        parameters: JSON.stringify(parameters),
        priority: 5,
        status: 'queued',
        created_by: req.user?.id || null,
      });
      created.push(task);
    }

    res.json({ data: created, meta: { queued: created.length } });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Firmware Versions
// ---------------------------------------------------------------------------

router.get('/firmware-versions', requirePermission('cpe_firmware_versions.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;

    const conditions = ['deleted_at IS NULL'];
    const params = [];
    if (req.orgId) {
      conditions.push('(organization_id = ? OR organization_id IS NULL)');
      params.push(req.orgId);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const [rows] = await db.query(
      `SELECT * FROM cpe_firmware_versions ${where} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM cpe_firmware_versions ${where}`,
      params,
    );

    res.json({ data: rows, meta: { total, page, limit } });
  } catch (err) { next(err); }
});

router.post('/firmware-versions', requirePermission('cpe_firmware_versions.create'), validate(createCpeFirmwareVersion, { strip: false }), async (req, res, next) => {
  try {
    const record = await CpeFirmwareVersion.create({ ...req.body, organization_id: req.orgId });
    res.status(201).json({ data: record });
  } catch (err) { next(err); }
});

router.put('/firmware-versions/:id', requirePermission('cpe_firmware_versions.update'), validate(updateCpeFirmwareVersion, { strip: false }), async (req, res, next) => {
  try {
    const record = await CpeFirmwareVersion.update(req.params.id, req.body, req.orgId);
    res.json({ data: record });
  } catch (err) { next(err); }
});

router.delete('/firmware-versions/:id', requirePermission('cpe_firmware_versions.delete'), async (req, res, next) => {
  try {
    await CpeFirmwareVersion.delete(req.params.id, req.orgId);
    res.status(204).send();
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Firmware Campaigns
// ---------------------------------------------------------------------------

router.get('/firmware-campaigns', requirePermission('cpe_firmware_campaigns.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const offset = (page - 1) * limit;

    const conditions = ['c.deleted_at IS NULL'];
    const params = [];
    if (req.orgId) {
      conditions.push('c.organization_id = ?');
      params.push(req.orgId);
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const [rows] = await db.query(
      `SELECT c.*, fv.version AS firmware_version_label
       FROM cpe_firmware_campaigns c
       LEFT JOIN cpe_firmware_versions fv ON fv.id = c.firmware_version_id
       ${where} ORDER BY c.id DESC LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM cpe_firmware_campaigns c ${where}`,
      params,
    );

    res.json({ data: rows, meta: { total, page, limit } });
  } catch (err) { next(err); }
});

router.post('/firmware-campaigns', requirePermission('cpe_firmware_campaigns.create'), validate(createCpeFirmwareCampaign, { strip: false }), async (req, res, next) => {
  try {
    cpeFirmwareCampaignService.assertRunnable(req.body);
    // The executor owns status and progress (NET-26).
    for (const key of CAMPAIGN_EXECUTOR_COLUMNS) delete req.body[key];
    const record = await CpeFirmwareCampaign.create({
      ...req.body,
      organization_id: req.orgId,
      created_by: req.user?.id || null,
    });
    res.status(201).json({ data: record });
  } catch (err) { next(err); }
});

router.put('/firmware-campaigns/:id', requirePermission('cpe_firmware_campaigns.update'), validate(updateCpeFirmwareCampaign, { strip: false }), async (req, res, next) => {
  try {
    cpeFirmwareCampaignService.assertRunnable(req.body);
    for (const key of CAMPAIGN_EXECUTOR_COLUMNS) delete req.body[key];
    const record = await CpeFirmwareCampaign.update(req.params.id, req.body, req.orgId);
    res.json({ data: record });
  } catch (err) { next(err); }
});

// POST /firmware-campaigns/:id/launch — queue a TR-069 Download for every
// targeted CPE; each one runs at that CPE's next Inform.
router.post('/firmware-campaigns/:id/launch', requirePermission('cpe_firmware_campaigns.update'), async (req, res, next) => {
  try {
    const record = await cpeFirmwareCampaignService.startCampaign(req.params.id, req.orgId, req.user?.id || null);
    res.status(202).json({ data: record });
  } catch (err) { next(err); }
});

// POST /firmware-campaigns/:id/cancel — drop the downloads no CPE has taken yet.
router.post('/firmware-campaigns/:id/cancel', requirePermission('cpe_firmware_campaigns.update'), async (req, res, next) => {
  try {
    res.json({ data: await cpeFirmwareCampaignService.cancelCampaign(req.params.id, req.orgId) });
  } catch (err) { next(err); }
});

router.delete('/firmware-campaigns/:id', requirePermission('cpe_firmware_campaigns.delete'), async (req, res, next) => {
  try {
    await CpeFirmwareCampaign.delete(req.params.id, req.orgId);
    res.status(204).send();
  } catch (err) { next(err); }
});

// ===========================================================================
// §8.3 — Diagnostics
// ===========================================================================

// List diagnostic results for a device
router.get('/devices/:id/diagnostics', requirePermission('cpe_diagnostics.view'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 25));
    const result = await cpeDiagnosticsService.getDiagnosticList({
      cpeDeviceId: parseInt(req.params.id, 10),
      orgId: req.orgId,
      page,
      limit,
    });
    res.json(result);
  } catch (err) { next(err); }
});

// Queue a new diagnostic
router.post('/devices/:id/diagnostics', requirePermission('cpe_diagnostics.create'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const { diag_type, target_host } = req.body;
    const allowed = ['ping', 'traceroute', 'wifi_snapshot', 'ethernet_status', 'wan_diagnostics'];
    if (!diag_type || !allowed.includes(diag_type)) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: `diag_type must be one of: ${allowed.join(', ')}` } });
    }
    const result = await cpeDiagnosticsService.queueDiagnosticTask({
      cpeDeviceId: parseInt(req.params.id, 10),
      orgId: req.orgId,
      diagType: diag_type,
      targetHost: target_host || null,
      createdBy: req.user?.id || null,
    });
    res.status(201).json({ data: result });
  } catch (err) { next(err); }
});

// Delete (soft-delete) a diagnostic record
router.delete('/devices/:id/diagnostics/:diagId', requirePermission('cpe_diagnostics.delete'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    await cpeDiagnosticsService.deleteDiagnostic(req.params.diagId, req.orgId);
    res.status(204).send();
  } catch (err) { next(err); }
});

// Session logs — device-scoped
router.get('/devices/:id/session-logs', requirePermission('cpe_session_logs.view'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const result = await cpeSessionLogService.getSessionLogs({
      cpeDeviceId: parseInt(req.params.id, 10),
      orgId: req.orgId,
      eventType: req.query.event_type || null,
      page,
      limit,
    });
    res.json(result);
  } catch (err) { next(err); }
});

// Delete session logs for a device
router.delete('/devices/:id/session-logs', requirePermission('cpe_session_logs.delete'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const deleted = await cpeSessionLogService.deleteLogs({
      cpeDeviceId: parseInt(req.params.id, 10),
      orgId: req.orgId,
    });
    res.json({ data: { deleted } });
  } catch (err) { next(err); }
});

// Organization-wide session logs
router.get('/session-logs', requirePermission('cpe_session_logs.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const result = await cpeSessionLogService.getSessionLogs({
      orgId: req.orgId,
      eventType: req.query.event_type || null,
      page,
      limit,
    });
    res.json(result);
  } catch (err) { next(err); }
});

// ===========================================================================
// §8.4 — Inventory / Lifecycle
// ===========================================================================

// Get lifecycle history for a device
router.get('/devices/:id/lifecycle', requirePermission('cpe_lifecycle_history.view'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const result = await cpeInventoryService.getLifecycleHistory({
      cpeDeviceId: parseInt(req.params.id, 10),
      orgId: req.orgId,
      page,
      limit,
    });
    res.json(result);
  } catch (err) { next(err); }
});

// Transition lifecycle state
router.post('/devices/:id/lifecycle/transition', requirePermission('cpe_inventory.manage'), async (req, res, next) => {
  try {
    const existing = await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const { to_state, reason } = req.body;
    if (!to_state) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'to_state is required' } });
    }
    // Inventory Phase 3 hardening (migration 391): this generic transition
    // endpoint has no idea about inventory_stock — installEquipment and
    // completePickupUnit are the only two places that cross the in_stock
    // boundary with the matching stock decrement/increment + ledger row.
    // Letting a manual transition cross that same boundary for a TRACKED
    // unit (inventory_item_id set) would silently strand or double-count
    // physical stock (see cpeInventorySwap/manual-transition PR review).
    // Non-linked/legacy devices (no inventory_item_id) are unaffected —
    // they never had stock to begin with.
    const crossesStockBoundary = existing.lifecycle_state === 'in_stock' || to_state === 'in_stock';
    if (existing.inventory_item_id && crossesStockBoundary) {
      return res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'This unit is linked to a tracked inventory item — use the Install or Pickup flow to move it into or out of stock, not a manual lifecycle transition.',
        },
      });
    }
    const device = await cpeInventoryService.transitionLifecycleState(
      parseInt(req.params.id, 10),
      to_state,
      { orgId: req.orgId, performedBy: req.user?.id || null, reason: reason || null },
    );
    res.json({ data: device });
  } catch (err) { next(err); }
});

// Link / unlink subscriber
router.post('/devices/:id/subscriber-link', requirePermission('cpe_inventory.link'), async (req, res, next) => {
  try {
    await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const { subscriber_id } = req.body;
    // The subscriber must be the caller's own client: the FK only proves it
    // exists, and the CPE list joins the subscriber's name back (TNA-09).
    await assertOwnedReferences(req.body, req.orgId, { subscriber_id: 'clients' });
    const device = await cpeInventoryService.linkSubscriber(
      parseInt(req.params.id, 10),
      subscriber_id || null,
      { orgId: req.orgId, performedBy: req.user?.id || null },
    );
    res.json({ data: device });
  } catch (err) { next(err); }
});

// Swap workflow
router.post('/devices/swap', requirePermission('cpe_inventory.swap'), async (req, res, next) => {
  try {
    const { old_device_id, new_device_id, reason } = req.body;
    if (!old_device_id || !new_device_id) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'old_device_id and new_device_id are required' } });
    }
    // Defense in depth (RTE-01): both units must be the caller's, as on every
    // sibling /devices/:id route. swapDevice re-checks under a row lock.
    await CpeDevice.findByIdOrFail(old_device_id, req.orgId);
    await CpeDevice.findByIdOrFail(new_device_id, req.orgId);
    const result = await cpeInventoryService.swapDevice({
      oldDeviceId: parseInt(old_device_id, 10),
      newDeviceId: parseInt(new_device_id, 10),
      orgId: req.orgId,
      performedBy: req.user?.id || null,
      reason: reason || 'CPE swap',
    });
    res.json({ data: result });
  } catch (err) { next(err); }
});

// Get depreciation for a device
router.get('/devices/:id/depreciation', requirePermission('cpe_inventory.view'), async (req, res, next) => {
  try {
    const device = await CpeDevice.findByIdOrFail(req.params.id, req.orgId);
    const depreciation = cpeInventoryService.computeDepreciation(device);
    res.json({ data: { ...depreciation, device_id: device.id } });
  } catch (err) { next(err); }
});

// ===========================================================================
// Inventory Phase 3 (migration 391) — serialized equipment
// ===========================================================================

// Manual serial registration — CPE Inventory page's "Register" tab: legacy
// devices or catch-up for stock that predates an item's serial_required
// toggle. Default (no increment_stock) never touches inventory_stock.
router.post('/devices/register', requirePermission('cpe_inventory.manage'), validate(registerSerialSchema, { strip: false }), async (req, res, next) => {
  try {
    const device = await inventorySerialService.registerSerial({
      orgId: req.orgId,
      itemId: req.body.inventory_item_id,
      serialNumber: req.body.serial_number,
      warehouseId: req.body.warehouse_id || null,
      manufacturer: req.body.manufacturer || null,
      modelName: req.body.model_name || null,
      notes: req.body.notes || null,
      incrementStock: !!req.body.increment_stock,
      performedBy: req.user?.id || null,
    });
    res.status(201).json({ data: device });
  } catch (err) { next(err); }
});

// Install — the drawdown moment. Picks an existing in-stock serial OR
// registers a brand-new one on the fly ("type-a-new-serial"), transitions it
// to 'assigned' on the given contract, and decrements stock exactly once
// (rent: assign_to_job ledger, no invoice; sold: a real invoice line via
// billingService.createOneOffInvoice, which itself calls drawdownForSale).
router.post('/devices/install', requirePermission('cpe_inventory.manage'), validate(installEquipmentSchema, { strip: false }), async (req, res, next) => {
  try {
    const result = await inventorySerialService.installEquipment({
      orgId: req.orgId,
      contractId: req.body.contract_id,
      serviceOrderId: req.body.service_order_id || null,
      cpeDeviceId: req.body.cpe_device_id || null,
      newSerial: req.body.new_serial || null,
      inventoryItemId: req.body.inventory_item_id || null,
      ownership: req.body.ownership,
      performedBy: req.user?.id || null,
    });
    res.status(201).json({ data: result });
  } catch (err) { next(err); }
});

// Undo install (migration 392 follow-up) — reverses a mistaken install on a
// still-live contract: unassigns the unit, restores stock/ledger for a
// tracked unit, and for a sold unit also voids the (unpaid) sale invoice. See
// inventorySerialService.uninstallEquipment for the full rule set.
router.post('/devices/:id/uninstall', requirePermission('cpe_inventory.manage'), validate(uninstallEquipmentSchema, { strip: false }), async (req, res, next) => {
  try {
    const result = await inventorySerialService.uninstallEquipment({
      orgId: req.orgId,
      cpeDeviceId: parseInt(req.params.id, 10),
      notes: req.body.notes || null,
      performedBy: req.user?.id || null,
    });
    res.json({ data: result.unit, warnings: result.warnings });
  } catch (err) { next(err); }
});

module.exports = router;
