// =============================================================================
// VigaBSS 5.0 — Device Routes
// =============================================================================

const { Router } = require('express');
const Device = require('../models/Device');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createDevice, updateDevice, patchDevice } = require('../middleware/schemas/devices');
const { httpCache, bustCache } = require('../middleware/httpCache');
const { quotaCheck } = require('../middleware/checkQuota');
const db = require('../config/database');
const auditLog = require('../services/auditLog');
const { pubsub } = require('../services/pubsub');
const topologyContextService = require('../services/topologyContextService');
const { assertDeviceClientFk } = require('../services/deviceAuthz');
const deviceActionsService = require('../services/deviceActionsService');
const { redactDevice, sealSnmpCommunity, sealSnmpV3Keys } = require('../utils/deviceSanitize');
const logger = require('../utils/logger').child({ service: 'routes/devices' });
const { invalidateDeviceRoutingCache } = require('../services/tenantDeviceResolverService');

const router = Router();

const ctrl = crudController(Device, {
  cacheResource: 'devices',
  // assertDeviceClientFk checks client_id itself.
  ownedRefs: { client_id: null },
  beforeUpdate: (_old, req) => assertDeviceClientFk(req.body, req.orgId),
  afterCreate: invalidateDeviceRoutingCache,
  afterUpdate: invalidateDeviceRoutingCache,
  serialize: redactDevice,
});

router.use(authenticate);
router.use(orgScope);

// With `search`: devices whose name, IP address, MAC address, serial number or
// model contains the text, by name, for the pickers that must reach every
// device and not the first page. Without it, the generic list as before.
router.get('/', requirePermission('devices.view'), httpCache('devices', 120), async (req, res, next) => {
  const term = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  if (!term) return ctrl.list(req, res, next);
  try {
    const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 100);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    // LIKE wildcards in the text are matched as written.
    const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    const match = '(name LIKE ? OR ip_address LIKE ? OR mac_address LIKE ? OR serial_number LIKE ? OR model LIKE ?)';
    const params = [req.orgId, like, like, like, like, like];
    const [rows] = await db.query(
      `SELECT * FROM devices WHERE organization_id <=> ? AND deleted_at IS NULL AND ${match}
       ORDER BY name ASC, id ASC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM devices WHERE organization_id <=> ? AND deleted_at IS NULL AND ${match}`, params,
    );
    res.json({ data: rows.map(redactDevice), meta: { total, page, limit, totalPages: Math.ceil(total / limit) } });
  } catch (err) { next(err); }
});
router.get('/:id', requirePermission('devices.view'), ctrl.get);
router.post(
  '/',
  requirePermission('devices.create'),
  quotaCheck('devices'),
  validate(createDevice, { strip: false }),
  sealSnmpCommunity,
  sealSnmpV3Keys,
  async (req, res, next) => {
    try {
      await assertDeviceClientFk(req.body, req.orgId);
    } catch (err) {
      return next(err);
    }
    return ctrl.create(req, res, next);
  },
);
router.put('/:id', requirePermission('devices.update'), validate(updateDevice, { strip: false }), sealSnmpCommunity, sealSnmpV3Keys, async (req, res, next) => {
  try {
    const old = await Device.findByIdOrFail(req.params.id, req.orgId);
    await assertDeviceClientFk(req.body, req.orgId);
    const record = await Device.update(req.params.id, req.body, req.orgId);
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'update',
      tableName: Device.tableName,
      recordId: record.id,
      oldValues: old,
      newValues: req.body,
    });
    await bustCache(req.orgId, 'devices');
    invalidateDeviceRoutingCache();
    if (req.body.status !== undefined && req.body.status !== old.status) {
      pubsub.publish('DEVICE_STATUS_CHANGED', { deviceStatusChanged: record, orgId: req.orgId });
    }
    topologyContextService.invalidate(record.id, 'device')
      .catch(err => logger.warn({ err: err.message, deviceId: record.id }, 'topology invalidate failed on device update'));
    res.json({ data: redactDevice(record) });
  } catch (err) { next(err); }
});
router.patch('/:id', requirePermission('devices.update'), validate(patchDevice, { strip: false }), sealSnmpCommunity, sealSnmpV3Keys, ctrl.partialUpdate);

// POST /:id/reboot — reboot a device via its real driver/type mechanism.
// Refuses honestly (422) when the device type has no supported reboot path.
router.post('/:id/reboot', requirePermission('devices.reboot'), async (req, res, next) => {
  try {
    const result = await deviceActionsService.rebootDevice(req.params.id, req.orgId, req.user?.id);
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'reboot',
      tableName: Device.tableName,
      recordId: Number(req.params.id),
      newValues: result,
    });
    res.status(202).json({ data: result });
  } catch (err) { next(err); }
});
router.delete('/:id', requirePermission('devices.delete'), async (req, res, next) => {
  try {
    const old = await Device.findByIdOrFail(req.params.id, req.orgId);
    await Device.delete(req.params.id, req.orgId);
    invalidateDeviceRoutingCache();
    topologyContextService.invalidate(old.id, 'device')
      .catch(err => logger.warn({ err: err.message, deviceId: old.id }, 'topology invalidate failed on device delete'));
    await bustCache(req.orgId, 'devices');
    res.status(204).send();
  } catch (err) { next(err); }
});
router.post('/:id/restore', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const record = await Device.restore(req.params.id, req.orgId);
    invalidateDeviceRoutingCache();
    topologyContextService.invalidate(record.id, 'device')
      .catch(err => logger.warn({ err: err.message, deviceId: record.id }, 'topology invalidate failed on device restore'));
    await bustCache(req.orgId, 'devices');
    res.json({ data: redactDevice(record) });
  } catch (err) { next(err); }
});

// Device SNMP metrics
// Optional ?device_level=1 filters to interface_id IS NULL (device-level
// scalar rows only — cpu_usage/memory_usage/signal_strength/uptime_ticks).
// Default (no param) is unchanged — every row, device-level AND per-interface
// — since other consumers (the DeviceDetail "all readings" dump) need both.
router.get('/:id/snmp-metrics', requirePermission('devices.view'), async (req, res, next) => {
  try {
    // Verify the device belongs to the org before returning its metric
    // history — this was a raw device_id lookup with no org check, so any
    // devices.view holder in any org could pull ANY org's SNMP history.
    await Device.findByIdOrFail(req.params.id, req.orgId);
    const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 100), 500);
    const conditions = ['device_id = ?'];
    if (req.query.device_level === '1') conditions.push('interface_id IS NULL');
    const [rows] = await db.query(
      `SELECT * FROM snmp_metrics WHERE ${conditions.join(' AND ')} ORDER BY polled_at DESC LIMIT ${limit}`,
      [req.params.id],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

module.exports = router;
