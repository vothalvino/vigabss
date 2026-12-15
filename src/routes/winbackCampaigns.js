// =============================================================================
// VigaBSS 5.0 — Win-back Campaign Routes — §1.2
// =============================================================================

const { Router } = require('express');
const WinbackCampaign = require('../models/WinbackCampaign');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createWinbackCampaign, updateWinbackCampaign, patchWinbackCampaign, setWinbackRecipients } = require('../middleware/schemas/winbackCampaigns');
const winbackService = require('../services/winbackService');
const promotionService = require('../services/promotionService');
const auditLog = require('../services/auditLog');
const db = require('../config/database');
const { ValidationError } = require('../utils/errors');
const lifecycleService = require('../services/lifecycleService');

const { withAdded } = require('../services/billingCaseLinks');
const { addWinbackDelivery } = require('../services/campaignLinks');
const router = Router();
const ctrl = crudController(WinbackCampaign, { cacheResource: 'winback-campaigns' });

router.use(authenticate);
router.use(orgScope);

// The message and the offer a campaign names must be this organization's: a
// template of its own or a shared one, and an install promotion in force.
async function ownLinks(req, _res, next) {
  try {
    if (req.body.message_template_id) {
      const [rows] = await db.query(
        `SELECT id FROM message_templates
          WHERE id = ? AND deleted_at IS NULL AND (organization_id <=> ? OR organization_id IS NULL)`,
        [req.body.message_template_id, req.orgId ?? null],
      );
      if (!rows[0]) {
        throw new ValidationError('message_template_id is not a message template of this organization', [
          { field: 'message_template_id', message: 'Unknown template' },
        ]);
      }
    }
    if (req.body.promotion_id) {
      await promotionService.selectableInstallPromotion(db.query.bind(db), req.orgId, req.body.promotion_id);
    }
    next();
  } catch (err) { next(err); }
}

// Each row says how its messages went (delivery_*): see campaignLinks.
router.get('/', requirePermission('winback.view'), withAdded(addWinbackDelivery), ctrl.list);
router.get('/:id', requirePermission('winback.view'), ctrl.get);
router.post('/', requirePermission('winback.create'), validate(createWinbackCampaign, { strip: false }), ownLinks, ctrl.create);
router.put('/:id', requirePermission('winback.update'), validate(updateWinbackCampaign, { strip: false }), ownLinks, ctrl.update);
router.patch('/:id', requirePermission('winback.update'), validate(patchWinbackCampaign, { strip: false }), ownLinks, ctrl.partialUpdate);
router.delete('/:id', requirePermission('winback.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('winback.update'), ctrl.restore);

// Preview the cancelled-customer cohort this campaign would target.
router.get('/:id/targets', requirePermission('winback.view'), async (req, res, next) => {
  try {
    const campaign = await WinbackCampaign.findByIdOrFail(req.params.id, req.orgId);
    const targets = await lifecycleService.winbackTargets(campaign.target_segment, req.orgId);
    res.json({ data: targets, meta: { count: targets.length, segment: campaign.target_segment } });
  } catch (err) { next(err); }
});

// The clients the campaign goes to: its group until a choice is saved, then
// exactly the saved clients. Says who can be contacted, who was, who came back.
router.get('/:id/recipients', requirePermission('winback.view'), async (req, res, next) => {
  try { res.json({ data: await winbackService.recipients(req.orgId, req.params.id) }); } catch (err) { next(err); }
});

router.put('/:id/recipients', requirePermission('winback.update'), validate(setWinbackRecipients, { strip: true }), async (req, res, next) => {
  try {
    const data = await winbackService.setRecipients(req.orgId, req.params.id, req.body.client_ids);
    await auditLog.log({
      userId: req.user?.id, organizationId: req.orgId, action: 'update', tableName: 'winback_campaign_recipients',
      recordId: Number(req.params.id), newValues: { clients: data.counts.chosen },
    });
    res.json({ data });
  } catch (err) { next(err); }
});

// Sending is a bulk marketing send, so it needs the campaign permission too.
router.post('/:id/send', requirePermission('winback.update'), requirePermission('campaigns.update'), async (req, res, next) => {
  try {
    const result = await winbackService.send(req.orgId, req.params.id, req.user?.id);
    await auditLog.log({
      userId: req.user?.id, organizationId: req.orgId, action: 'update', tableName: 'winback_campaigns',
      recordId: Number(req.params.id), newValues: { sent: result },
    });
    res.json({ data: result });
  } catch (err) { next(err); }
});

module.exports = router;
