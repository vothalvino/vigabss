// =============================================================================
// VigaBSS 5.0 — public referral form
// =============================================================================
// No login: the code in the link is what identifies the client who shared it.
// A code of an organization with referrals off answers 404 like an unknown
// one. Mounted behind the public rate limiter.
const { Router } = require('express');
const referralService = require('../services/referralService');

const router = Router();

router.get('/:code', async (req, res, next) => {
  try { res.json({ data: await referralService.publicInfo(req.params.code) }); } catch (err) { next(err); }
});

router.post('/:code', async (req, res, next) => {
  try { res.status(201).json({ data: await referralService.submitLead(req.params.code, req.body || {}) }); } catch (err) { next(err); }
});

module.exports = router;
