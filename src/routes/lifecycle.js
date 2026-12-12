// =============================================================================
// VigaBSS 5.0 — Customer Lifecycle Analytics Routes — §1.2
// =============================================================================
// Churn analytics: the monthly churn report. Churn scores per client are
// under /analytics/churn-scores.
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const lifecycleService = require('../services/lifecycleService');

const router = Router();

router.use(authenticate);
router.use(orgScope);

// Monthly churn report
router.get('/churn', requirePermission('lifecycle.view'), async (req, res, next) => {
  try {
    const report = await lifecycleService.churnReport(req.orgId, { months: req.query.months });
    res.json({ data: report });
  } catch (err) { next(err); }
});

module.exports = router;
