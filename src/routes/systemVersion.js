// =============================================================================
// VigaBSS — Release Version / Main-Build Availability
// =============================================================================
// GET /api/v1/system/version — what this instance is running, and (only when
// the operator has left checks enabled) whether a newer main commit exists.
//
// INSTALL OPERATOR ONLY. Gated on the explicit users.is_install_operator fact,
// not a role or permission slug, because the audience is a property of the
// INSTALL rather than a tenant. VigaBSS is multi-tenant: a reseller's org-admin
// has no shell on the box and cannot upgrade it, so showing them "a newer version
// is available" is noise they can never act on — and tells a tenant how often
// their provider ships.
//
// POST /api/v1/system/deploy — ask the host to redeploy.
// GET  /api/v1/system/deploy — the newest request, and whether the host agent
//                              is alive to service it.
//
// THE APP HAS NO PRIVILEGE HERE AND MUST NOT ACQUIRE ANY. POST inserts a row.
// That is all it does. A systemd timer running as root OUTSIDE the container
// (deploy-agent.sh) claims that row and runs redeploy.sh with no arguments.
//
// The obvious implementation — mounting the Docker socket into this container —
// is root on the host, so any RCE here would own the machine rather than the
// app. It was refused for the TLS renew button and is refused here.
//
// The request carries NO TARGET on purpose: a commit or image column would give
// a compromised app an arbitrary-image-deploy primitive, which is most of what
// the socket would have given away. Worst case with the app fully compromised
// is "trigger a redeploy of the signed image that was going to be deployed
// anyway".
// =============================================================================

const { Router } = require('express');
const { authenticate } = require('../middleware/auth');
const updateCheck = require('../services/updateCheck');
const releaseChannel = require('../services/releaseChannel');
const { isInstallOperator } = require('../services/installOperator');
const db = require('../config/database');
const logger = require('../utils/logger').child({ service: 'routes/systemVersion' });

// How long after its last poll the host agent is presumed gone. The timer runs
// every 30s, so this tolerates a couple of missed polls without flapping while
// still catching "never installed" immediately.
const AGENT_STALE_SECONDS = 180;

const router = Router();

router.use(authenticate);

/**
 * 404, not 403. A tenant admin has no business learning that this endpoint
 * exists, and 403 would confirm it — the same reasoning as the contract guard
 * in routes/ai.js.
 *
 * The check used to be `req.user?.role !== 'admin'`, which does NOT mean what
 * it reads as: `roles` is a global table and User.resolveGroupMirror copies
 * group.kind into users.role, so every tenant's admin has users.role='admin'.
 * On a multi-organisation install that let any tenant admin read the host's
 * version state and POST /deploy — trigger a redeploy of the whole box. Now it
 * resolves the operator properly (see services/installOperator.js), which on a
 * single-organisation install is the same person as before.
 */
async function installOperatorOnly(req, res, next) {
  try {
    // API tokens are refused outright, not merely scope-checked. Token scopes
    // are enforced inside requirePermission()/userHasPermission(), and these
    // routes use neither — so a token deliberately narrowed to, say,
    // clients.view still presented its owner's role and could queue a host
    // redeploy, the most privileged action in the product. The host agent
    // talks to MySQL directly and holds no token, so nothing legitimate here
    // is a token caller.
    if (req.user?.apiTokenId) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
    if (!await isInstallOperator(req)) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    }
    return next();
  } catch (err) { return next(err); }
}

router.get('/version', installOperatorOnly, async (req, res, next) => {
  try {
    res.json({ data: await updateCheck.getStatus() });
  } catch (err) { next(err); }
});

// The agent's systemd unit stops a deploy at TimeoutStartSec=3600; a row still
// 'running' past this has no process behind it (deploy-agent.sh uses the same).
const STALE_DEPLOY_MINUTES = 65;

/**
 * Newest request plus agent liveness.
 *
 * agent_alive is what stops this being a stub that fakes success: on an install
 * whose operator never set up the systemd units, a queued request would sit at
 * 'pending' forever and be indistinguishable from a slow deploy. The UI refuses
 * to offer the button when this is false.
 */
async function readDeployState() {
  const [[latest]] = await db.query(
    `SELECT id, requested_by, requested_at, status, started_at, finished_at,
            exit_code, output_tail
       FROM deploy_requests
      ORDER BY id DESC
      LIMIT 1`,
  );
  const [[agent]] = await db.query(
    `SELECT last_seen_at, agent_version, hostname,
            (last_seen_at > NOW() - INTERVAL ? SECOND) AS alive
       FROM deploy_agent_status WHERE id = 1`,
    [AGENT_STALE_SECONDS],
  );
  return {
    request: latest || null,
    agent_alive: Boolean(agent && Number(agent.alive)),
    agent_last_seen_at: agent ? agent.last_seen_at : null,
    agent_hostname: agent ? agent.hostname : null,
  };
}

/**
 * Force a fresh look upstream, bypassing the cache.
 *
 * A POST rather than a GET because it has a side effect the operator asked for
 * — an outbound request — and because it must not be issued by a prefetcher or
 * a link crawler. The service still applies its own floor, so holding the
 * button down cannot turn into a burst against GitHub's rate limit.
 */
router.post('/version/check', installOperatorOnly, async (req, res, next) => {
  try {
    res.json({ data: await updateCheck.getStatus({ force: true }) });
  } catch (err) { next(err); }
});

/**
 * Follow another release channel. The host's deploy agent writes it into
 * .env.prod, so it is refused while that agent has not reported in: the
 * choice would sit unanswered.
 */
router.put('/channel', installOperatorOnly, async (req, res, next) => {
  try {
    const channel = req.body?.channel;
    if (typeof channel !== 'string' || !releaseChannel.RELEASE_CHANNELS.includes(channel)) {
      return res.status(422).json({
        error: { code: 'INVALID_CHANNEL', message: 'The channel must be stable, beta or alpha.' },
      });
    }
    const state = await readDeployState();
    if (!state.agent_alive) {
      return res.status(503).json({
        error: {
          code: 'DEPLOY_AGENT_UNAVAILABLE',
          message: 'The update agent on the server has not reported in, so the channel cannot be changed from here yet.',
        },
      });
    }
    const before = releaseChannel.current();
    releaseChannel.request(channel);
    logger.info({ userId: req.user.id, from: before, to: channel }, 'Release channel change requested');
    return res.json({ data: await updateCheck.getStatus() });
  } catch (err) { return next(err); }
});

router.get('/deploy', installOperatorOnly, async (req, res, next) => {
  try {
    res.json({ data: await readDeployState() });
  } catch (err) { next(err); }
});

router.post('/deploy', installOperatorOnly, async (req, res, next) => {
  try {
    const state = await readDeployState();

    // Refuse rather than queue when nothing will service it. Accepting here
    // would produce a request that sits 'pending' forever while the UI implies
    // work is happening — the failure mode this whole design exists to avoid.
    if (!state.agent_alive) {
      return res.status(503).json({
        error: {
          code: 'DEPLOY_AGENT_UNAVAILABLE',
          message: 'The update agent on the server has not reported in. Run `sudo redeploy` once on the server: it updates and turns the agent on.',
        },
      });
    }

    // A row still 'running' past the agent's timeout will never report back
    // (the process was killed, the host rebooted). It used to block this
    // endpoint for good, because the agent swept stale rows only after a
    // claim it could no longer make (SUP-06). Fail it here as well.
    if (state.request?.status === 'running') {
      const [swept] = await db.query(
        `UPDATE deploy_requests
            SET status = 'failed', finished_at = NOW(), exit_code = -1,
                output_tail = 'Deploy did not report a result within one hour; marked failed when a new deploy was requested.'
          WHERE id = ? AND status = 'running' AND started_at < NOW() - INTERVAL ${STALE_DEPLOY_MINUTES} MINUTE`,
        [state.request.id],
      );
      if (swept.affectedRows === 1) state.request.status = 'failed';
    }

    // One at a time. Two concurrent redeploys on one host is not a state worth
    // supporting, and the agent claims rows one at a time anyway.
    if (state.request && ['pending', 'running'].includes(state.request.status)) {
      return res.status(409).json({
        error: { code: 'DEPLOY_IN_PROGRESS', message: 'A deploy is already queued or running.' },
      });
    }

    // The entire privileged surface of this feature: one INSERT, no parameters
    // that influence what the host will run.
    const [result] = await db.query(
      'INSERT INTO deploy_requests (requested_by, status) VALUES (?, \'pending\')',
      [req.user.id],
    );
    logger.info({ requestId: result.insertId, userId: req.user.id }, 'Deploy requested from the GUI');

    res.status(202).json({ data: { id: result.insertId, status: 'pending' } });
  } catch (err) { next(err); }
});

module.exports = router;
