// =============================================================================
// VigaBSS 5.0 — VigaFLOW record collector routes
// =============================================================================
// GET /flow-collector            — the connection as set, and the collector's
//                                  state (routers, storage, lost records)
// PUT /flow-collector            — partial update (omit = keep, "" = remove)
// PUT /flow-collector/sources    — replace the list of routers it accepts
// GET /flow-collector/routeros   — RouterOS 7 commands for one router (text)
// POST /flow-collector/setup-code — set up a new collector: its place on the
//                                  WireGuard hub and the code its installer
//                                  asks for (shown once)
//
// Install operator only: the collector is install-wide, and the key reads
// every stored record. Mounted behind adminIpAllowlist.
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const flowCollector = require('../services/flowCollectorService');
const auditLog = require('../services/auditLog');
const { isInstallOperator, OPERATOR_ONLY_MESSAGE } = require('../services/installOperator');

const router = Router();
router.use(authenticate);

router.use(async (req, res, next) => {
  try {
    if (await isInstallOperator(req)) return next();
    return res.status(403).json({ error: { code: 'INSTALL_OPERATOR_ONLY', message: OPERATOR_ONLY_MESSAGE } });
  } catch (err) { return next(err); }
});

function sendKnown(res, next, err) {
  if ([409, 422, 502].includes(err.statusCode)) {
    return res.status(err.statusCode).json({ error: { code: err.code, message: err.message } });
  }
  return next(err);
}

async function audit(req, summary) {
  await auditLog.log({
    userId: req.user.id,
    organizationId: req.orgId ?? req.user.organization_id ?? null,
    action: 'update',
    entityType: 'settings',
    summary,
  });
}

async function overview() {
  const settings = await flowCollector.getView();
  return { settings, status: settings.configured ? await flowCollector.status() : null };
}

router.get('/', async (_req, res, next) => {
  try { res.json({ data: await overview() }); } catch (err) { next(err); }
});

router.put('/', async (req, res, next) => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const result = await flowCollector.save(body);
    // Field names only: one of them is the key.
    if (result.changed.length) await audit(req, `Record collector settings changed: ${result.changed.join(', ')}`);
    return res.json({ data: await overview() });
  } catch (err) { return sendKnown(res, next, err); }
});

router.put('/sources', async (req, res, next) => {
  try {
    const list = req.body?.sources;
    await flowCollector.setSources(list);
    await audit(req, `Record collector routers set: ${list.map(s => String(s.name)).join(', ') || 'none'}`);
    return res.json({ data: await overview() });
  } catch (err) { return sendKnown(res, next, err); }
});

router.post('/setup-code', async (req, res, next) => {
  try {
    const { code } = await flowCollector.createSetupCode();
    // Not the code: it holds the collector's keys.
    await audit(req, 'Record collector setup code created; any collector set up before is disconnected');
    res.set('Cache-Control', 'no-store');
    return res.json({ data: { code, ...(await overview()) } });
  } catch (err) { return sendKnown(res, next, err); }
});

router.get('/routeros', async (req, res, next) => {
  try {
    const view = await flowCollector.getView();
    const wireguard = await flowCollector.call('GET', '/v1/wireguard');
    const script = flowCollector.routerOsScript({ address: String(req.query.address || '') }, { view, wireguard });
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="vigaflow-router.rsc"');
    return res.send(script);
  } catch (err) { return sendKnown(res, next, err); }
});

module.exports = router;
