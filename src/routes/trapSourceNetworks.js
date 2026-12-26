// =============================================================================
// VigaBSS — trap source networks (install operator only)
// =============================================================================
// GET    /trap-source-networks       the list, the organizations to choose from,
//                                    and the addresses that need an entry
// POST   /trap-source-networks       { cidr, organization_id }
// DELETE /trap-source-networks/:id
//
// It names devices and organizations across the whole installation and decides
// between them, so no organization's own permission can authorize it.
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { createTrapSourceNetwork } = require('../middleware/schemas/trapSourceNetworks');
const trapSourceNetworks = require('../services/trapSourceNetworks');
const { isInstallOperator, OPERATOR_ONLY_MESSAGE } = require('../services/installOperator');
const auditLog = require('../services/auditLog');

const router = Router();
router.use(authenticate);
router.use(async (req, res, next) => {
  try {
    if (await isInstallOperator(req)) return next();
    return res.status(403).json({ error: { code: 'INSTALL_OPERATOR_ONLY', message: OPERATOR_ONLY_MESSAGE } });
  } catch (err) { return next(err); }
});
router.use((_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const audit = (req, action, recordId, values) => auditLog.log({
  userId: req.user.id, organizationId: req.user.organizationId ?? null, action,
  tableName: 'snmp_trap_source_networks', recordId, ...values,
  ipAddress: req.ip, userAgent: req.get('user-agent'),
});

router.get('/', async (_req, res, next) => {
  try { res.json({ data: await trapSourceNetworks.list() }); } catch (err) { next(err); }
});

router.post('/', validate(createTrapSourceNetwork), async (req, res, next) => {
  try {
    const row = await trapSourceNetworks.create({
      cidr: req.body.cidr, organizationId: req.body.organization_id, userId: req.user.id,
    });
    await audit(req, 'create', row.id, { newValues: { cidr: row.cidr, organization_id: row.organization_id } });
    res.status(201).json({ data: row });
  } catch (err) { next(err); }
});

router.delete('/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Network not found' } });
    }
    const row = await trapSourceNetworks.remove(id);
    await audit(req, 'delete', id, { oldValues: { cidr: row.cidr, organization_id: row.organization_id } });
    return res.status(204).end();
  } catch (err) { return next(err); }
});

module.exports = router;
