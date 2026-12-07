// =============================================================================
// VigaBSS 5.0 — client label routes
// =============================================================================
// The labels an organization makes up for its clients. Putting labels on a
// client is under /clients/:id/labels (src/routes/clients.js).
const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createClientLabel, updateClientLabel } = require('../middleware/schemas/clientLabels');
const clientLabelService = require('../services/clientLabelService');
const auditLog = require('../services/auditLog');
const { bustCache } = require('../middleware/httpCache');

const router = Router();
router.use(authenticate);
router.use(orgScope);

router.get('/', requirePermission('clients.view'), async (req, res, next) => {
  try { res.json({ data: await clientLabelService.list(req.orgId) }); } catch (err) { next(err); }
});

router.post('/', requirePermission('clients.update'), validate(createClientLabel, { strip: true }), async (req, res, next) => {
  try {
    const label = await clientLabelService.create(req.orgId, req.body);
    await auditLog.log({ userId: req.user?.id, organizationId: req.orgId, action: 'create', tableName: 'client_labels', recordId: label.id, newValues: label });
    res.status(201).json({ data: label });
  } catch (err) { next(err); }
});

router.put('/:id', requirePermission('clients.update'), validate(updateClientLabel, { strip: true }), async (req, res, next) => {
  try {
    const label = await clientLabelService.update(req.orgId, req.params.id, req.body);
    await bustCache(req.orgId, 'clients');
    await auditLog.log({ userId: req.user?.id, organizationId: req.orgId, action: 'update', tableName: 'client_labels', recordId: label.id, newValues: label });
    res.json({ data: label });
  } catch (err) { next(err); }
});

router.delete('/:id', requirePermission('clients.update'), async (req, res, next) => {
  try {
    const label = await clientLabelService.get(req.orgId, req.params.id);
    await clientLabelService.remove(req.orgId, req.params.id);
    await bustCache(req.orgId, 'clients');
    await auditLog.log({ userId: req.user?.id, organizationId: req.orgId, action: 'delete', tableName: 'client_labels', recordId: label.id, oldValues: label });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
