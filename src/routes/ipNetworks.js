'use strict';
// =============================================================================
// VigaBSS — whose addresses (IP addresses → Networks)
// =============================================================================
// GET    /ip-networks             the organization's own registered networks, and
//                                 which of its records use addresses that are
//                                 another organization's
// POST   /ip-networks             register one: { cidr, name }
// DELETE /ip-networks/:id         give one back
// GET    /ip-networks/all         install operator: every range and who has it
// POST   /ip-networks/:id/release install operator: take a range back
//
// An organization is never told who has an address, only that it is in use.
// Pools, devices, routers and tunnels register their own ranges when saved
// (src/services/addressRegistryService.js).
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createIpNetwork } = require('../middleware/schemas/ipNetworks');
const registry = require('../services/addressRegistryService');
const { isInstallOperator, OPERATOR_ONLY_MESSAGE } = require('../services/installOperator');
const { NotFoundError, ValidationError } = require('../utils/errors');
const auditLog = require('../services/auditLog');

const router = Router();
router.use(authenticate);
router.use(orgScope);

async function requireOperator(req, res, next) {
  try {
    if (await isInstallOperator(req)) return next();
    return res.status(403).json({ error: { code: 'INSTALL_OPERATOR_ONLY', message: OPERATOR_ONLY_MESSAGE } });
  } catch (err) { return next(err); }
}

function idParam(req) {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new NotFoundError('Network');
  return id;
}

const audit = (req, action, recordId, values) => auditLog.log({
  userId: req.user.id, organizationId: req.orgId ?? null, action,
  tableName: 'address_claims', recordId, ...values,
  ipAddress: req.ip, userAgent: req.get('user-agent'),
});

router.get('/all', requirePermission('ip_pools.view'), requireOperator, async (req, res, next) => {
  try {
    const search = typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '';
    res.set('Cache-Control', 'private, no-store');
    res.json({ data: await registry.listAll({ search }) });
  } catch (err) { next(err); }
});

router.post('/:id/release', requirePermission('ip_pools.delete'), requireOperator, async (req, res, next) => {
  try {
    const id = idParam(req);
    const released = await registry.release(id);
    await audit(req, 'release', id, { oldValues: released });
    res.json({ data: released });
  } catch (err) { next(err); }
});

router.get('/', requirePermission('ip_pools.view'), async (req, res, next) => {
  try {
    res.json({ data: req.orgId ? await registry.listOwn(req.orgId) : { networks: [], conflicts: [] } });
  } catch (err) { next(err); }
});

router.post('/', requirePermission('ip_pools.create'), validate(createIpNetwork), async (req, res, next) => {
  try {
    if (!req.orgId) throw new ValidationError('Choose an organization first');
    const row = await registry.register({
      organizationId: req.orgId, cidr: req.body.cidr, name: req.body.name?.trim() || null, userId: req.user.id,
    });
    await audit(req, 'create', row.id, { newValues: { cidr: row.cidr, name: row.name } });
    res.status(201).json({ data: row });
  } catch (err) { next(err); }
});

router.delete('/:id', requirePermission('ip_pools.delete'), async (req, res, next) => {
  try {
    const id = idParam(req);
    await registry.unregister({ organizationId: req.orgId, id });
    await audit(req, 'delete', id, {});
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
