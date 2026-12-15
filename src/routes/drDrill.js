// =============================================================================
// VigaBSS 5.0 — DR Drill Routes
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const drDrillService = require('../services/drDrillService');
const { isInstallOperator, OPERATOR_ONLY_MESSAGE } = require('../services/installOperator');
const auditLog = require('../services/auditLog');

const router = Router();

router.use(authenticate);

async function requireInstallOperator(req, res, next) {
  try {
    if (await isInstallOperator(req)) return next();
    return res.status(403).json({
      error: { code: 'INSTALL_OPERATOR_ONLY', message: OPERATOR_ONLY_MESSAGE },
    });
  } catch (err) { return next(err); }
}

// The drill log describes the whole installation (its backups, restore
// timings and last_error), not one organization, so a tenant's settings.view
// grant cannot authorize it. settings.view stays as defense in depth.
router.use(requireInstallOperator);

// GET /dr-drill/status
// Returns the latest drill log entry plus an overdue flag.
// Install operator only.
router.get('/status', requirePermission('settings.view'), async (req, res, next) => {
  try {
    const status = await drDrillService.getDrillStatus();
    res.json({ data: status });
  } catch (err) {
    next(err);
  }
});

// POST /dr-drill/run
// Start a drill now: a fresh backup, the integrity checks, and the restore
// test into the scratch database. It runs in the background (restoring a
// large database takes minutes); the page reads the result from /status.
// Install operator only, like the rest of this router.
router.post('/run', requirePermission('settings.update'), async (req, res, next) => {
  try {
    const out = drDrillService.startDrill();
    if (out.started) {
      await auditLog.log({
        userId: req.user.id, organizationId: req.user.organizationId ?? null, action: 'create',
        tableName: 'dr_drill_logs', recordId: null, newValues: { started_at: out.running_since, trigger: 'manual' },
      });
    }
    res.status(202).json({ data: { started: out.started, running: true, running_since: out.running_since } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
