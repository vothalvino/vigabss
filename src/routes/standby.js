// =============================================================================
// VigaBSS — standby server routes
// =============================================================================
// Two routers:
//   adminRouter  /standby-servers   the install operator's list of standbys
//   linkRouter   /standby-link      what a standby server itself calls. No user
//                is signed in there: /pair is authorized by a one-time pairing
//                code and /report by the standby's link token.
// =============================================================================

const fs = require('fs');
const { Router } = require('express');
const rateLimit = require('express-rate-limit');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const standbyService = require('../services/standbyService');
const buildIdentity = require('../services/buildIdentity');
const standbyFiles = require('../services/standbyFiles');
const standbyDemotion = require('../services/standbyDemotion');
const wireguard = require('../services/wireguardServerService');
const { isInstallOperator, OPERATOR_ONLY_MESSAGE } = require('../services/installOperator');
const auditLog = require('../services/auditLog');

// ── Install operator ─────────────────────────────────────────────────────────
const adminRouter = Router();
adminRouter.use(authenticate);
// A standby is a full copy of the installation, every organization included,
// so an organization's own settings permission cannot authorize adding one.
adminRouter.use(async (req, res, next) => {
  try {
    if (await isInstallOperator(req)) return next();
    return res.status(403).json({
      error: { code: 'INSTALL_OPERATOR_ONLY', message: OPERATOR_ONLY_MESSAGE },
    });
  } catch (err) { return next(err); }
});
adminRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

// GET /standby-servers
adminRouter.get('/', requirePermission('settings.view'), async (_req, res, next) => {
  try {
    res.json({
      data: await standbyService.list(),
      // What a standby has to match, and whether it can: a server that follows
      // unreleased builds runs a version no standby can update to.
      meta: { main_version: buildIdentity.build(), channel: buildIdentity.channel() },
    });
  } catch (err) { next(err); }
});

// POST /standby-servers — add a standby; the pairing code is in this answer only.
adminRouter.post('/', requirePermission('settings.update'), async (req, res, next) => {
  try {
    const out = await standbyService.create({ name: req.body?.name, userId: req.user.id });
    await auditLog.log({
      userId: req.user.id, organizationId: req.user.organizationId ?? null, action: 'create',
      tableName: 'standby_servers', recordId: out.standby.id, newValues: { name: out.standby.name },
      ipAddress: req.ip, userAgent: req.get('user-agent'),
    });
    res.status(201).json({ data: out });
  } catch (err) { next(err); }
});

// GET /standby-servers/routers — the routers that would need a change by hand
// after a switch-over, because they send RADIUS to this server's public
// address instead of through their tunnel (services/nasTunnelMoveService.js).
adminRouter.get('/routers', requirePermission('settings.view'), async (_req, res, next) => {
  try {
    res.json({ data: await require('../services/nasTunnelMoveService').routersOutsideTunnel() });
  } catch (err) { next(err); }
});

// POST /standby-servers/routers/use-tunnel — move every router this server
// can change itself into its tunnel; the answer says what happened to each.
adminRouter.post('/routers/use-tunnel', requirePermission('settings.update'), async (req, res, next) => {
  try {
    const { organizations, ...out } = await require('../services/nasTunnelMoveService').moveAllToTunnel({
      userId: req.user.id, ipAddress: req.ip, userAgent: req.get('user-agent'),
    });
    const { bustCache } = require('../middleware/httpCache');
    await Promise.all(organizations.map((orgId) => bustCache(orgId, 'nas')));
    res.json({ data: out });
  } catch (err) { next(err); }
});

// GET /standby-servers/become-standby — has it been asked for, and did it fail?
adminRouter.get('/become-standby', requirePermission('settings.view'), (_req, res) => {
  res.json({ data: standbyDemotion.status() });
});

// POST /standby-servers/become-standby { code, password, confirm, own_name? } — make
// THIS server a standby of the one the code names (services/standbyDemotion.js).
const demotionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts. Try again in 15 minutes' } },
});
adminRouter.post('/become-standby', demotionLimiter, requirePermission('settings.update'), async (req, res, next) => {
  try {
    const out = await standbyDemotion.request({
      code: req.body?.code, password: req.body?.password, confirm: req.body?.confirm,
      ownName: req.body?.own_name, userId: req.user.id,
    });
    await auditLog.log({
      userId: req.user.id, organizationId: req.user.organizationId ?? null, action: 'update',
      tableName: 'standby_servers', recordId: null, newValues: { become_standby: 'requested' },
      ipAddress: req.ip, userAgent: req.get('user-agent'),
    });
    res.status(202).json({ data: out });
  } catch (err) { next(err); }
});

// DELETE /standby-servers/:id — revoke: the standby can no longer sign in.
adminRouter.delete('/:id', requirePermission('settings.update'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Standby server not found' } });
    }
    await standbyService.revoke(id);
    await auditLog.log({
      userId: req.user.id, organizationId: req.user.organizationId ?? null, action: 'delete',
      tableName: 'standby_servers', recordId: id, newValues: { status: 'revoked' },
      ipAddress: req.ip, userAgent: req.get('user-agent'),
    });
    return res.status(204).end();
  } catch (err) { return next(err); }
});

// ── The standby itself ───────────────────────────────────────────────────────
const linkRouter = Router();
linkRouter.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

// A pairing code is 256 random bits, so guessing is not the worry; this keeps
// a caller from making the database do the lookup thousands of times.
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'RATE_LIMITED', message: 'Too many pairing attempts' } },
});

// POST /standby-link/pair { code }
linkRouter.post('/pair', pairLimiter, async (req, res, next) => {
  try {
    const out = await standbyService.pair(req.body?.code, { address: req.ip });
    await auditLog.log({
      userId: null, organizationId: null, action: 'update',
      tableName: 'standby_servers', recordId: out.standby_id, newValues: { status: 'paired' },
      ipAddress: req.ip, userAgent: req.get('user-agent'),
    });
    res.json({ data: out });
  } catch (err) { next(err); }
});

// Every route below is called by a paired standby, with its link token.
async function standbyOf(req, res) {
  const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(req.get('authorization') || '');
  const standby = match ? await standbyService.authenticateLink(match[1]) : null;
  if (!standby) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'This standby is not paired with this server' } });
  }
  return standby;
}

// POST /standby-link/report — the standby says how its copy is doing.
linkRouter.post('/report', async (req, res, next) => {
  try {
    const standby = await standbyOf(req, res);
    if (!standby) return undefined;
    await standbyService.report(standby.id, req.body || {}, { address: req.ip });
    // The standby compares this with its own version to know it needs updating.
    // The standby follows both: the build, and the channel it comes from.
    return res.json({ data: { main_version: buildIdentity.build(), main_channel: buildIdentity.channel() } });
  } catch (err) { return next(err); }
});

// GET /standby-link/files — the uploaded files the standby should hold.
linkRouter.get('/files', async (req, res, next) => {
  try {
    if (!await standbyOf(req, res)) return undefined;
    return res.json({ data: await standbyFiles.listFiles() });
  } catch (err) { return next(err); }
});

// GET /standby-link/files/content?path=clients/12/contract.pdf — one of them.
linkRouter.get('/files/content', async (req, res, next) => {
  try {
    if (!await standbyOf(req, res)) return undefined;
    const file = await standbyFiles.resolveFile(req.query.path);
    if (!file) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'No such file' } });
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(file.size));
    const stream = fs.createReadStream(file.absolute);
    stream.on('error', () => res.destroy());
    return stream.pipe(res);
  } catch (err) { return next(err); }
});

// POST /standby-link/wireguard-keys { recipient } — this server's WireGuard
// hub keys, sealed by the privileged helper to the receiving key of the
// standby's helper (services/wireguardKeyTransfer.js). Neither app can read
// what is passed along. `sealed` is null when this server has no hub keys.
linkRouter.post('/wireguard-keys', async (req, res, next) => {
  try {
    const standby = await standbyOf(req, res);
    if (!standby) return undefined;
    const recipient = req.body?.recipient;
    if (typeof recipient !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(recipient)) {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'recipient must be a receiving key' } });
    }
    const out = await wireguard.exportHubKeys(recipient);
    return res.json({ data: { sealed: out?.sealed || null } });
  } catch (err) { return next(err); }
});

module.exports = { adminRouter, linkRouter };
