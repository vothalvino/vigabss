'use strict';

// =============================================================================
// VigaBSS — the website feed, read without a session (migration 057)
// =============================================================================
// Mounted at /api/v1/public/site behind the public rate limiter.
//
//  GET /public/site/:key   what the operator's own website shows: plans marked
//                          for the website, contact details and legal links
//
// Any website may read it from a browser, so it answers every origin, sends no
// cookies and can be cached for five minutes. A key that is malformed, unknown
// or turned off answers 404 with no detail about the installation.
// =============================================================================

const { Router } = require('express');
const websiteFeed = require('../services/websiteFeedService');

const router = Router();

router.get('/:key', async (req, res, next) => {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.removeHeader('Access-Control-Allow-Credentials');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const data = await websiteFeed.feed(req.params.key);
    if (!data) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(404).json({ error: { code: 'FEED_NOT_FOUND', message: 'Not found' } });
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.json({ data });
  } catch (err) { return next(err); }
});

module.exports = router;
