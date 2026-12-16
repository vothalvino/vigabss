// =============================================================================
// Customer routers: what the device page and the connection page use
// =============================================================================
// Mounted at /api/v1/cpe-management, beside routes/cpeManagement.js.
// =============================================================================
'use strict';

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { changeRouterWifi, updateRouterFirmware } = require('../middleware/schemas/routerControls');
const auditLog = require('../services/auditLog');
const genie = require('../services/genieAcsClient');
const loginService = require('../services/routerAcsLoginService');
const controls = require('../services/routerControlService');

const router = Router();
router.use(authenticate);
router.use(orgScope);

const answer = (handler, code = 200) => async (req, res, next) => {
  try { res.status(code).json({ data: await handler(req) }); } catch (err) { next(err); }
};

router.get('/devices/:id/router', requirePermission('cpe_devices.view'),
  answer(req => controls.status(req.params.id, req.orgId)));

router.put('/devices/:id/router/wifi', requirePermission('cpe_tasks.create'), validate(changeRouterWifi),
  answer(req => controls.changeWifi(req.params.id, req.orgId, req.body, req.user.id), 202));

router.post('/devices/:id/router/reboot', requirePermission('cpe_tasks.create'),
  answer(req => controls.reboot(req.params.id, req.orgId, req.user.id), 202));

router.post('/devices/:id/router/firmware', requirePermission('cpe_tasks.create'), validate(updateRouterFirmware),
  answer(req => controls.updateFirmware(req.params.id, req.orgId, req.body.firmware_version_id, req.user.id), 202));

// The address and login to type into a router.
router.get('/router-connection', requirePermission('cpe_devices.view'), answer(async (req) => {
  const login = await loginService.get(req.orgId);
  return {
    managed_by: genie.enabled() ? 'genieacs' : 'builtin',
    running: genie.enabled() ? await genie.running() : true,
    url: loginService.routerUrl(),
    username: login.username,
  };
}));

router.post('/router-connection/password', requirePermission('settings.update'), answer(async (req) => {
  const login = await loginService.get(req.orgId);
  await auditLog.log({
    userId: req.user.id, organizationId: req.orgId, action: 'reveal', entityType: 'cpe_acs_logins',
    summary: 'Router check-in password shown', ipAddress: req.ip, userAgent: req.headers['user-agent'],
  });
  return { password: login.password };
}));

router.post('/router-connection/new-password', requirePermission('settings.update'), answer(async (req) => {
  const login = await loginService.changePassword(req.orgId);
  await auditLog.log({
    userId: req.user.id, organizationId: req.orgId, action: 'update', entityType: 'cpe_acs_logins',
    summary: 'Router check-in password changed', ipAddress: req.ip, userAgent: req.headers['user-agent'],
  });
  return { password: login.password };
}));

module.exports = router;
