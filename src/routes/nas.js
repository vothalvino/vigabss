// =============================================================================
// VigaBSS 5.0 — NAS Routes
// =============================================================================

const { Router } = require('express');
const { assertManagementTarget } = require('../utils/managementTarget');
const Nas = require('../models/Nas');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createNas, updateNas, seedNas, confirmWgRoutes } = require('../middleware/schemas/nas');
const { httpCache, bustCache } = require('../middleware/httpCache');
const { encrypt } = require('../utils/encryption');
const { ValidationError } = require('../utils/errors');
const { redactSecretColumns, keepBlankSecrets } = require('../utils/secretRedaction');
const routerProvisioningService = require('../services/routerProvisioningService');
const wgProvisioningService = require('../services/wgProvisioningService');
const nasTunnelMoveService = require('../services/nasTunnelMoveService');
const wireguardServerService = require('../services/wireguardServerService');
const config = require('../config');
const db = require('../config/database');
const logger = require('../utils/logger').child({ route: 'nas' });
const { isInstallOperator } = require('../services/installOperator');

const router = Router();

// Never expose the encrypted API password in any response body. The RADIUS
// shared secret is write-only too (NET-10): devices.view, which the read-only
// role holds, used to return it. It stays plaintext at rest because external
// FreeRADIUS reads `nas.secret` directly (docs/freeradius); holders of
// radius.credentials.view can read it through GET /nas/:id/secret.
function redactNas(row) {
  if (!row || typeof row !== 'object') return row;
  const rest = redactSecretColumns(row, ['secret']);
  delete rest.api_password_encrypted;
  return rest;
}

// Never expose the NAS WireGuard private key in any response body.
function redactTunnel(row) {
  if (!row || typeof row !== 'object') return row;
  const rest = { ...row };
  delete rest.nas_private_key_encrypted;
  return rest;
}

// Map a RouterOS provisioning error to an HTTP response. Misconfiguration the
// operator must fix — input validation or rejected credentials — is a 422; an
// unreachable / mid-operation-dropped router is a 502. Shared by the
// test-connection and seed routes so the classification can't drift between them.
function sendRouterError(res, next, e) {
  // Our own client errors (422, a 409 route overlap, 404) are not router faults.
  if (e instanceof ValidationError || (e.statusCode >= 400 && e.statusCode < 500 && e.code)) return next(e);
  if (e.routerAuthFailed) {
    return res.status(422).json({ error: { code: 'ROUTER_AUTH_FAILED', message: e.message } });
  }
  // The raw socket error (refused, reset, DNS failure) told a caller what is
  // listening where (NET-21); keep it in the log only.
  logger.warn({ err: e.message }, 'Router unreachable');
  return res.status(502).json({ error: { code: 'ROUTER_UNREACHABLE', message: 'The router could not be reached on its management address.' } });
}

// After validation, fold a plaintext `api_password` into the encrypted column
// and drop the plaintext so it is never persisted/returned verbatim.
function encryptApiPassword(req, _res, next) {
  // api_password_encrypted may ONLY be written via encrypt() below — never accepted
  // directly from the client (which would let a raw plaintext bypass encryption).
  if (req.body) delete req.body.api_password_encrypted;
  if (typeof req.body?.api_password === 'string' && req.body.api_password.length) {
    req.body.api_password_encrypted = encrypt(req.body.api_password);
  }
  delete req.body?.api_password;
  next();
}

// Conditional ip_address requirement: required for direct mode, forbidden/ignored
// for nated mode. validate() already accepted the body; this middleware adds the
// mode-specific rule.
function validateNasIpAddress(req, _res, next) {
  const mode = req.body?.access_mode ?? 'direct';
  if (mode !== 'nated') {
    // Direct mode (or unset — defaults to direct): ip_address is required.
    const ip = req.body?.ip_address;
    if (!ip || typeof ip !== 'string' || !ip.trim()) {
      return next(new ValidationError('Validation failed', [
        { field: 'ip_address', message: 'ip_address is required for direct-mode NAS' },
      ]));
    }
    try {
      assertManagementTarget(ip.trim());
    } catch (err) {
      return next(err);
    }
  }
  next();
}

// For NATed creates: pre-allocate the WG tunnel IP and write it to req.body.ip_address
// so the NAS row is inserted with ip_address = tunnel_address from the start.
// Stashes the pre-allocated IP on req.nasPreallocatedTunnelIp for the afterCreate hook.
async function preallocateNatedTunnelIp(req, _res, next) {
  if ((req.body?.access_mode ?? 'direct') !== 'nated') return next();
  try {
    const tunnelIp = await wireguardServerService.allocateTunnelIp();
    req.body.ip_address = tunnelIp;
    req.nasPreallocatedTunnelIp = tunnelIp;
    next();
  } catch (err) {
    next(err);
  }
}

// For NATed NAS: before making any RouterOS API or WG call that requires an active
// tunnel (test-connection, seed, wg/discover), verify a WG tunnel row exists.
// If no tunnel has been provisioned yet (e.g. WG_SERVER_ENABLED was false at create
// time), the operator must bootstrap first.
async function requireNatedTunnelProvisioned(nas) {
  if ((nas.access_mode ?? 'direct') !== 'nated') return; // direct mode: skip
  const [rows] = await db.query(
    'SELECT id FROM nas_wg_tunnels WHERE nas_id = ? AND deleted_at IS NULL LIMIT 1',
    [nas.id],
  );
  if (!rows.length) {
    throw new ValidationError(
      "WireGuard tunnel for this NAS isn't set up yet — paste the bootstrap config " +
      'and bring the tunnel up first (POST /nas/:id/wg/bootstrap).',
    );
  }
}

const ctrl = crudController(Nas, {
  cacheResource: 'nas',
  // secondary_nas_id is the failover CoA target: another tenant's NAS would
  // receive this tenant's disconnects with its own secret (TNB-28).
  ownedRefs: { site_id: 'sites', secondary_nas_id: 'nas' },
  serialize: redactNas,
  // Re-adding a NAS on an IP that was soft-deleted restores the archived row
  // (keeps id/history) instead of orphaning it — see Nas.createOrRestore.
  createImpl: (data) => Nas.createOrRestore(data),
  // Auto-provision the WireGuard tunnel record when the hub is enabled.
  // The hook is advisory — failure is caught by crudController and logged,
  // never surfaced to the caller. While the hub is disabled this is a no-op.
  // For NATed NAS: passes the pre-allocated tunnel IP (which is already stored in
  // nas.ip_address) so provisionDesiredState reuses it instead of allocating a new one.
  afterCreate: async (nas, req) => {
    require('../services/tenantNasResolverService').invalidateNasRoutingCache();
    if (config.wireguard.serverEnabled) {
      await wgProvisioningService.provisionDesiredState(
        nas,
        req?.nasPreallocatedTunnelIp ? { preallocatedTunnelIp: req.nasPreallocatedTunnelIp } : {},
      );
    }
  },
  afterUpdate: () => require('../services/tenantNasResolverService').invalidateNasRoutingCache(),
  // access_mode is immutable after registration. Switching it would desync
  // ip_address from the WG tunnel (direct→nated leaves a real IP with no tunnel;
  // nated→direct leaves a tunnel address as if it were a device IP, orphaning the
  // tunnel). Reject the change — delete and re-create the NAS to switch modes.
  beforeUpdate: (old, req) => {
    if (req.body?.access_mode !== undefined && req.body.access_mode !== old.access_mode) {
      throw new ValidationError(
        'Access mode cannot be changed after registration — delete and re-create the NAS to switch between direct and behind-NAT.',
      );
    }
  },
  // Tear down the NAS's WireGuard tunnel on delete (remove hub peer + routes,
  // soft-delete the tunnel row, drop its subnets from affected users' scope).
  // Advisory — failure is caught + logged, never fails the delete.
  afterDelete: async (nas) => {
    require('../services/tenantNasResolverService').invalidateNasRoutingCache();
    await wgProvisioningService.teardownNas(nas.id);
  },
  // Inverse of afterDelete: revive the torn-down tunnel (same keypair) when the
  // NAS is restored, so delete→restore brings the site tunnel back. Advisory.
  afterRestore: async (nas) => {
    require('../services/tenantNasResolverService').invalidateNasRoutingCache();
    await wgProvisioningService.restoreNas(nas.id);
  },
});

router.use(authenticate);
router.use(orgScope);

// Whether a new router can be registered through its tunnel: the add form
// offers that as its default when the WireGuard server is on. Declared before
// /:id so "tunnel-status" is not read as an id.
router.get('/tunnel-status', requirePermission('devices.view'), (_req, res) => {
  res.json({ data: { wireguard_enabled: Boolean(config.wireguard.serverEnabled) } });
});

// The weekly VoIP range refresh for the whole install (the scheduled task
// refresh_voip_ranges). Anyone who can see NAS devices sees whether it is on;
// only the install operator changes it, because it runs for every organization.
// Declared before /:id so "voip" is not read as an id.
router.get('/voip/auto-refresh', requirePermission('devices.view'), async (req, res, next) => {
  try {
    const status = await require('../services/voipRangesService').autoRefreshStatus();
    res.json({ data: { ...status, can_change: await isInstallOperator(req) } });
  } catch (err) { next(err); }
});
router.put('/voip/auto-refresh', requirePermission('devices.update'), async (req, res, next) => {
  try {
    if (!(await isInstallOperator(req))) {
      return res.status(403).json({ error: { code: 'INSTALL_OPERATOR_ONLY', message: 'Only the install operator can change this setting' } });
    }
    if (typeof req.body?.enabled !== 'boolean') throw new ValidationError('enabled is required (true or false)');
    const voipRangesService = require('../services/voipRangesService');
    const before = await voipRangesService.autoRefreshStatus();
    if (!before.available) throw new ValidationError('The VoIP refresh task is not installed on this server');
    const status = await voipRangesService.setAutoRefresh(req.body.enabled);
    await require('../services/scheduler').reload?.().catch(() => {});
    res.json({ data: { ...status, can_change: true } });
  } catch (err) { next(err); }
});

router.get('/', requirePermission('devices.view'), httpCache('nas', 300), ctrl.list);
router.get('/:id', requirePermission('devices.view'), ctrl.get);
router.get('/:id/secret', requirePermission('radius.credentials.view'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    res.json({ data: { id: nas.id, secret: nas.secret } });
  } catch (err) {
    next(err);
  }
});
router.post('/', requirePermission('devices.create'), validate(createNas, { strip: false }), validateNasIpAddress, preallocateNatedTunnelIp, encryptApiPassword, ctrl.create);
// A changed management address gets the same target check as a new one.
function validateNasIpUpdate(req, _res, next) {
  const ip = req.body?.ip_address;
  if (typeof ip !== 'string' || !ip.trim()) return next();
  try {
    assertManagementTarget(ip.trim());
    return next();
  } catch (err) {
    return next(err);
  }
}

router.put('/:id', requirePermission('devices.update'), keepBlankSecrets(['secret']), validate(updateNas, { strip: false }), validateNasIpUpdate, encryptApiPassword, ctrl.update);
router.delete('/:id', requirePermission('devices.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('devices.update'), ctrl.restore);

// =============================================================================
// RouterOS direct-provisioning — test API connectivity to a NAS
// =============================================================================

router.post('/:id/test-connection', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    // NATed NAS: requires an active WG tunnel before the RouterOS API is reachable.
    await requireNatedTunnelProvisioned(nas);
    try {
      res.json({ data: await routerProvisioningService.testConnection(nas) });
    } catch (e) {
      // Misconfiguration (no API username) → 422; bad credentials → 422;
      // unreachable router → 502 (see sendRouterError).
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// RouterOS direct-provisioning — one-click "Seed": configure RADIUS client,
// PPP AAA, CoA incoming, and (optionally) a global queue-tree skeleton +
// suspended-subscriber walled garden. Idempotent and non-destructive.
// =============================================================================

router.post('/:id/seed', requirePermission('devices.update'), validate(seedNas, { strip: false }), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    // NATed NAS: requires an active WG tunnel before the RouterOS API is reachable.
    await requireNatedTunnelProvisioned(nas);
    // The RADIUS server knows a router by the address its packets come from.
    // A router registered by its own address that is told to send RADIUS into
    // the tunnel would send from its tunnel address and be dropped as unknown.
    if ((nas.access_mode ?? 'direct') === 'direct' && nasTunnelMoveService.isHubTunnelAddress(req.body.radiusAddress)) {
      throw new ValidationError(
        'This router is registered by its own address, so RADIUS sent into the tunnel would not be recognised. '
        + 'Use "Send RADIUS through the tunnel" on its Tunnel tab, or seed it with this server\'s public address.',
      );
    }
    try {
      const result = await routerProvisioningService.seedDevice(nas, req.body);
      // If EVERY step failed (e.g. the API user can authenticate but lacks the
      // write/policy permission to configure anything), the bootstrap did not
      // happen — surface a 502 so callers keying on HTTP status don't read a
      // green 200, while still returning the per-step report for diagnosis. A
      // partial success (some steps applied) stays 200 (multi-status).
      if (result.steps.length && result.steps.every((s) => s.status === 'error')) {
        return res.status(502).json({
          error: { code: 'ROUTER_SEED_FAILED', message: 'All seed steps failed', steps: result.steps },
        });
      }
      res.json({ data: result });
    } catch (e) {
      // Bad request bodies are already rejected by validate(seedNas, { strip: false }) above. Here:
      // missing API username / RADIUS secret → 422; rejected credentials → 422;
      // unreachable router → 502 (see sendRouterError).
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// Send this router's RADIUS through its WireGuard tunnel: point its RADIUS
// client at the server's tunnel address and register it by its own tunnel
// address (services/nasTunnelMoveService.js). { manual: true } when the
// operator changed the router by hand.
// =============================================================================

router.post('/:id/use-tunnel', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    let out;
    try {
      out = await nasTunnelMoveService.moveToTunnel(nas, { manual: req.body?.manual === true });
    } catch (e) {
      return sendRouterError(res, next, e);
    }
    await require('../services/auditLog').log({
      userId: req.user.id, organizationId: nas.organization_id ?? null, action: 'update',
      tableName: 'nas', recordId: nas.id,
      oldValues: { access_mode: 'direct', ip_address: out.previous_ip_address },
      newValues: { access_mode: 'nated', ip_address: out.ip_address },
      ipAddress: req.ip, userAgent: req.get('user-agent'),
    });
    await bustCache(req.orgId, 'nas');
    res.json({ data: out });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// VoIP/RTC address-list refresh — reconcile the vigabss-voip list on this NAS
// from the configured provider ranges (see voipRangesService). Manual trigger for
// the scheduled `refresh_voip_ranges` task. Idempotent; skips NAS without realtime.
// =============================================================================

router.post('/:id/voip/refresh', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    // NATed NAS: the RouterOS API is only reachable once the WG tunnel is up.
    await requireNatedTunnelProvisioned(nas);
    try {
      const voipRangesService = require('../services/voipRangesService');
      const { ranges, sources, capped } = await voipRangesService.resolveRanges();
      if (!ranges.length) {
        return res.status(502).json({
          error: { code: 'VOIP_RANGES_EMPTY', message: 'No VoIP ranges could be resolved from the configured sources', sources },
        });
      }
      const result = await routerProvisioningService.syncVoipAddressList(nas, ranges);
      res.json({ data: { ...result, ranges: ranges.length, capped, sources } });
    } catch (e) {
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

// Real-time (VoIP) priority removal — the way back from seeding it. Removes only
// what VigaBSS put on the router (see removeRealtimePriority).
router.delete('/:id/realtime-priority', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    await requireNatedTunnelProvisioned(nas);
    try {
      const result = await routerProvisioningService.removeRealtimePriority(nas);
      res.json({ data: result });
    } catch (e) {
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// NAS Health (item: health check results and manual trigger)
// =============================================================================

router.get('/:id/health', requirePermission('nas.health'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT id, name, ip_address, health_status, last_health_check_at FROM nas WHERE id = ? AND organization_id = ?',
      [req.params.id, req.orgId],
    );
    if (!rows.length) return res.status(404).json({ error: 'NAS not found' });
    res.json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

// A probe that writes nas.health_status is not a read: it needs
// nas.health_check, not the nas.health read slug readonly holds (DB-23).
router.post('/:id/health-check', requirePermission('nas.health_check'), async (req, res, next) => {
  try {
    const { runHealthChecks } = require('../services/nasHealthService');
    // The NAS in the path, the caller's own: the check ran every NAS of the
    // organization whatever id was given, another organization's too (TNA-37).
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    const result = await runHealthChecks(req.orgId, { nasId: nas.id });
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

// =============================================================================
// WireGuard per-NAS tunnel orchestration
// =============================================================================
// All four routes require an active NAS record (Nas.findByIdOrFail) and share
// the sendRouterError error classifier from the provisioning routes above.
// redactTunnel strips nas_private_key_encrypted from every response.
//
// POST /:id/wg/bootstrap  — push WG config to router (or return snippet)
// POST /:id/wg/discover   — read connected subnets from router (read-only)
// PUT  /:id/wg/routes     — confirm + store routed CIDRs, re-sync peer
// GET  /:id/wg            — fetch tunnel state (redacted)
// =============================================================================

router.get('/:id/wg', requirePermission('devices.view'), async (req, res, next) => {
  try {
    // Ensure the NAS exists and is org-scoped before revealing tunnel data
    await Nas.findByIdOrFail(req.params.id, req.orgId);
    const [rows] = await db.query(
      'SELECT * FROM nas_wg_tunnels WHERE nas_id = ? AND deleted_at IS NULL LIMIT 1',
      [req.params.id],
    );
    const tunnel = rows[0] || null;
    if (tunnel) tunnel.last_handshake_at = await wireguardServerService.lastNasHandshake(tunnel);
    // Surface the hub's own tunnel IP + public endpoint so the UI can default the
    // Seed RADIUS address to the tunnel (10.255.0.x) — every NAS should reach VigaBSS
    // over WireGuard, so only 80/443 + the WG port need to be public on the server.
    res.json({
      data: {
        tunnel: tunnel ? redactTunnel(tunnel) : null,
        serverTunnelIp: wireguardServerService.serverTunnelIp(),
        serverEndpoint: config.wireguard.serverEndpoint || null,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/wg/bootstrap', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    try {
      const result = await wgProvisioningService.bootstrap(nas);
      // Redact private key from tunnel snapshot before sending
      if (result.tunnel) result.tunnel = redactTunnel(result.tunnel);
      // Bootstrap always returns HTTP 200 — both 'api' and 'snippet' outcomes
      // are successful (snippet means the operator pastes the config manually).
      res.json({ data: result });
    } catch (e) {
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

router.post('/:id/wg/discover', requirePermission('devices.update'), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    // NATed NAS: RouterOS subnet discovery goes over the WG tunnel; requires provisioned tunnel.
    await requireNatedTunnelProvisioned(nas);
    try {
      const result = await wgProvisioningService.discoverSubnets(nas);
      res.json({ data: result });
    } catch (e) {
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

router.put('/:id/wg/routes', requirePermission('devices.update'), validate(confirmWgRoutes, { strip: false }), async (req, res, next) => {
  try {
    const nas = await Nas.findByIdOrFail(req.params.id, req.orgId);
    try {
      const result = await wgProvisioningService.confirmRoutes(nas, req.body);
      if (result.tunnel) result.tunnel = redactTunnel(result.tunnel);
      res.json({ data: result });
    } catch (e) {
      return sendRouterError(res, next, e);
    }
  } catch (err) {
    next(err);
  }
});

module.exports = router;
