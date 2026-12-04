// =============================================================================
// VigaBSS — is a newer build available on this install's channel?
// =============================================================================
// Answers two separate questions, and keeps them separate on purpose:
//
//   1. What commit is this instance running?  — known for CI-published images;
//                                               local builds may be unknown.
//   2. Is there a newer one?                  — needs an outbound call, and is
//                                               ON unless an operator opts out.
//
// ON BY DEFAULT, OPT-OUT. A fresh install should tell its operator that a
// newer build exists without anyone first discovering that a variable exists
// and editing a file full of secrets to set it — an update notice nobody turns
// on notifies nobody.
//
// The cost is real and stated rather than hidden: this is the only outbound
// request VigaBSS makes on its own behalf. An air-gapped or
// management-network install should set VIGABSS_UPDATE_CHECK=0, which is
// documented in .env.prod.example, docs/deployment.md and the Settings ->
// Version tab. Until it does, a failed request is cached for six hours and
// logged at info — it never retries per page load and never surfaces an error.
//
// What it sends is unchanged and is what makes the default defensible: an
// unauthenticated GET with no body, no identifiers, no version and no
// telemetry.
//
// WHY AN ENV VAR AND NOT THE `settings` TABLE. That was the first design, and
// it is wrong here. `settings` is install-wide (no organization_id) but is
// written through PUT /settings/:key, which any org admin holds — verified on a
// live install: org A writes a key and org B reads the change. Storing the
// opt-in there would let any tenant switch on an outbound call the operator
// deliberately declined. An env var can only be set by whoever edits
// .env.prod — which is exactly, and only, the install operator this feature is
// for. (The `settings` cross-tenant write is filed separately; this feature
// simply must not be built on top of it.)
//
// WHAT IT SENDS. An unauthenticated GET to the public GitHub commits API. No
// identifiers, no version, no telemetry — the request body is empty and the
// response tells us the newest commit on main. GitHub's unauthenticated limit
// is 60/hour per IP, and this runs at most once per CHECK_TTL_MS, so a busy
// install cannot approach it.
// =============================================================================

const logger = require('../utils/logger').child({ service: 'updateCheck' });
const product = require('../product');
const releaseChannel = require('./releaseChannel');

const ENV_FLAG = 'VIGABSS_UPDATE_CHECK';
const REPO = process.env.VIGABSS_UPDATE_REPO || 'vothalvino/vigabss';
const API = `https://api.github.com/repos/${REPO}/commits/main`;
const TAGS_API = `https://api.github.com/repos/${REPO}/tags?per_page=100`;

// The channel redeploy follows (see services/releaseChannel.js). Comparing a
// release-channel install against main reported an update after every merge,
// and pressing Update redeployed the same release.
function channel() {
  return releaseChannel.current();
}

// redeploy picks `git tag --list 'v[0-9]*' --sort=-version:refname` with
// versionsort.suffix=-: numeric core first, then a release outranks its own
// pre-releases (v1.0.0-rc.1 < v1.0.0), and pre-release parts compare
// numerically where both are numbers (alpha.10 > alpha.2).
function compareVersionTags(a, b) {
  const split = (tag) => {
    const [core, ...pre] = tag.replace(/^v/, '').split('-');
    return { core: core.split('.').map(Number), pre: pre.join('-') };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < Math.max(x.core.length, y.core.length); i += 1) {
    const d = (x.core[i] || 0) - (y.core[i] || 0);
    if (d) return d;
  }
  if (!x.pre || !y.pre) return (x.pre ? -1 : 0) - (y.pre ? -1 : 0);
  const xp = x.pre.split('.');
  const yp = y.pre.split('.');
  for (let i = 0; i < Math.max(xp.length, yp.length); i += 1) {
    if (xp[i] === undefined) return -1;
    if (yp[i] === undefined) return 1;
    const xn = /^\d+$/.test(xp[i]);
    const yn = /^\d+$/.test(yp[i]);
    if (xn && yn && Number(xp[i]) !== Number(yp[i])) return Number(xp[i]) - Number(yp[i]);
    if (xn !== yn) return xn ? -1 : 1;
    if (xp[i] !== yp[i]) return xp[i] < yp[i] ? -1 : 1;
  }
  return 0;
}

function newestReleaseTag(tags, onChannel = 'alpha') {
  const releases = (Array.isArray(tags) ? tags : [])
    .filter((t) => typeof t?.name === 'string' && /^v[0-9]/.test(t.name)
      && typeof t?.commit?.sha === 'string' && releaseChannel.allows(onChannel, t.name));
  releases.sort((a, b) => compareVersionTags(b.name, a.name));
  return releases[0] || null;
}

// TWO DIFFERENT CADENCES, and conflating them made this feature useless.
//
// "Do not nag too often" is about the DIALOG, which asks once per page load
// (UpdateAvailableDialog). "How stale may the
// answer be" is this, and it was also set to a day — which meant the check ran
// exactly ONCE PER DEPLOY: at the moment the operator had just deployed HEAD,
// so the answer was guaranteed to be "up to date", and then froze for 24h.
// Anyone deploying more often than daily would never once see an update
// reported. Reproduced before changing it.
//
// 15 minutes is 4 requests/hour per install, against GitHub's unauthenticated
// limit of 60/hour per IP — comfortable even for several installs behind one
// NAT.
const CHECK_TTL_MS = 15 * 60 * 1000;

// Failures are cached far longer. An air-gapped or egress-blocked install
// should not retry every 15 minutes forever; the original daily cadence was
// right for THIS case and wrong for the other. Separating them is the whole
// fix — shortening both would have made a broken install noisier.
const FAILURE_TTL_MS = 6 * 60 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 8000;

// Floor between FORCED checks. The operator pressing "Check now" should feel
// instant, but a double-click or a stuck finger must not turn into a burst
// against GitHub's 60/hour. Short enough to be invisible, long enough to make a
// storm impossible.
const MIN_FORCED_INTERVAL_MS = 10 * 1000;
let lastForcedAt = 0;

// Process-local. A restart re-checks, which is fine and self-limiting; putting
// this in the database would mean a write on a read path for a cosmetic banner.
// `at` alone decides freshness. An earlier version keyed it on
// `latestSha || error`, which left one case uncached: a 200 whose body has no
// string `sha` — a rate-limit message, or an intercepting corporate/ISP TLS
// proxy, both realistic for this product. Both fields end up null, the guard
// reads falsy, and the outbound call repeats on EVERY request forever. `at` is
// stamped on every outcome, so it cannot have that hole.
let cache = { at: 0, latestSha: null, latestRelease: null, error: null };

// The in-flight request, shared by every concurrent caller. Without it, several
// widgets mounting at once each issue an identical outbound call — and with
// stale-while-revalidate below, a burst of page loads would each kick off their
// own background refresh.
let inFlight = null;

/**
 * The commit this image was built from, or null when it was not built by CI.
 *
 * Baked in by the Dockerfile (ARG GIT_SHA -> ENV VIGABSS_GIT_SHA). Empty for a
 * local docker-compose.build.yml image, and null is reported honestly rather
 * than guessed: a locally built image has no authoritative commit stamp, and the
 * host's git checkout describes the SOURCE, which disagrees with the image
 * exactly when someone has rolled back.
 */
function runningSha() {
  const sha = (process.env.VIGABSS_GIT_SHA || '').trim();
  return sha.length ? sha : null;
}

/**
 * Whether the check may run. Unset = ON; only an explicit falsey value is an
 * opt-out.
 *
 * Deliberately an allowlist of "off" spellings rather than `!== '1'`: an
 * operator who writes `VIGABSS_UPDATE_CHECK=yes` meaning to enable it must not
 * be read as disabling it, and a typo should fail toward the documented
 * default rather than silently disabling a feature they can then not explain.
 */
function isEnabled() {
  const raw = String(
    process.env[ENV_FLAG] ?? '',
  ).trim().toLowerCase();
  if (raw === '') return true;
  return !['0', 'false', 'no', 'off'].includes(raw);
}

/**
 * The actual network call, deduplicated. Every concurrent caller awaits the
 * same promise, so a burst of page loads costs one request.
 */
function refresh() {
  if (inFlight) return inFlight;
  inFlight = doFetch().finally(() => { inFlight = null; });
  return inFlight;
}

async function fetchLatestSha({ force = false } = {}) {
  // An answer for another channel is no answer: the operator just switched.
  if (cache.at > 0 && cache.channel !== channel()) {
    cache = { at: 0, latestSha: null, latestRelease: null, error: null };
  }
  if (force) {
    // Honour the floor even when forced, so the button cannot be used as a
    // hammer; within the floor the caller simply gets the cached answer, which
    // is at most ten seconds old and therefore not a lie.
    if (Date.now() - lastForcedAt < MIN_FORCED_INTERVAL_MS && cache.at > 0) {
      return cache.latestSha;
    }
    lastForcedAt = Date.now();
    // A forced check is the operator asking; they expect to wait for it.
    return refresh();
  }

  const ttl = cache.error ? FAILURE_TTL_MS : CHECK_TTL_MS;
  if (cache.at > 0 && Date.now() - cache.at < ttl) return cache.latestSha;

  // STALE-WHILE-REVALIDATE. Once there is ANY cached answer, never block a page
  // render on a third party again: hand back what we have and refresh behind
  // the request. The Version tab was waiting on a round trip to api.github.com
  // before it could paint — ~300ms normally, and up to REQUEST_TIMEOUT_MS when
  // GitHub is slow, rate-limiting, or unreachable from this host. None of that
  // is the operator's problem, and none of it is worth a spinner.
  //
  // The value handed back is at most one TTL old, and the fresh one lands on the
  // next poll. "Check now" exists for when that is not good enough.
  if (cache.at > 0) {
    refresh().catch(() => {});   // errors are recorded in the cache by doFetch
    return cache.latestSha;
  }

  // First call of this process: there is nothing to serve, so this one waits.
  // warmCache() below exists so that it happens at boot rather than in front of
  // an operator.
  return refresh();
}

async function getJson(url, signal) {
  const res = await fetch(url, {
    signal,
    headers: {
      Accept: 'application/vnd.github+json',
      // GitHub requires a User-Agent. It names the product, never the install.
      'User-Agent': 'VigaBSS-update-check',
    },
  });
  if (!res.ok) throw new Error(`GitHub responded ${res.status}`);
  return res.json();
}

async function doFetch() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let sha = null;
    let release = null;
    const following = channel();
    let none = false;
    if (following !== 'main') {
      const tag = newestReleaseTag(await getJson(TAGS_API, controller.signal), following);
      if (tag) {
        sha = tag.commit.sha;
        release = tag.name;
      }
      // Stable or beta with no release of its kind yet: nothing to offer,
      // which is an answer, not a failed check. redeploy stays put then too.
      none = !tag && following !== 'alpha';
    }
    // The main channel, and alpha before any release is tagged (redeploy
    // follows main then too).
    if (!release && !none) {
      const body = await getJson(API, controller.signal);
      sha = typeof body?.sha === 'string' ? body.sha : null;
    }
    if (none) {
      cache = {
        at: Date.now(), latestSha: null, latestRelease: null, error: null, channel: following, none: true,
      };
      return null;
    }
    // A 200 with no usable sha is a FAILED check, recorded as such — not a
    // success that happens to know nothing.
    cache = {
      at: Date.now(), latestSha: sha, latestRelease: release, error: sha ? null : 'response carried no commit sha', channel: following,
    };
    return sha;
  } catch (err) {
    // Never throws to the caller: an unreachable github.com must not break the
    // page that asked. Cached as an error so it is not retried per request.
    cache = {
      at: Date.now(), latestSha: null, latestRelease: null, error: err.message, channel: channel(),
    };
    logger.info({ err: err.message }, 'Update check could not reach GitHub');
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Status for the UI.
 *
 * update_available is only ever true when BOTH shas are known and differ. An
 * unknown running sha (locally built image) reports enabled/checked state
 * honestly and update_available false — claiming an update exists when we
 * cannot tell what is running would send someone to redeploy for no reason.
 */
async function getStatus({ force = false } = {}) {
  const running = runningSha();
  if (!isEnabled()) {
    return {
      release_version: product.version,
      channel: channel(),
      channel_pending: releaseChannel.pending(),
      running_sha: running,
      latest_sha: null,
      latest_release: null,
      no_release_on_channel: false,
      update_available: false,
      check_enabled: false,
      checked_at: null,
    };
  }

  const latest = await fetchLatestSha({ force });
  // A server never goes back: a channel whose newest release is older than
  // the one installed (alpha switched to stable) has nothing to offer yet.
  const older = Boolean(cache.latestRelease && product.version
    && compareVersionTags(cache.latestRelease, `v${product.version}`) <= 0);
  return {
    release_version: product.version,
    channel: channel(),
    channel_pending: releaseChannel.pending(),
    running_sha: running,
    latest_sha: latest,
    latest_release: cache.latestRelease,
    no_release_on_channel: Boolean(cache.none),
    update_available: Boolean(running && latest && running !== latest && !older),
    check_enabled: true,
    checked_at: cache.at ? new Date(cache.at).toISOString() : null,
    // True when this response was served stale and a refresh is running behind
    // it. The client polls again shortly instead of leaving the operator
    // looking at a value it already knows is being replaced — which is what
    // makes "fast" and "accurate" compatible rather than a trade.
    refreshing: Boolean(inFlight),
  };
}

/**
 * Populate the cache at boot, so the FIRST visit to the Version tab is served
 * from memory like every later one.
 *
 * Fire-and-forget by design: nothing may wait on it, and a failure is already
 * recorded in the cache with its own longer retry window. Does nothing at all
 * when the operator has disabled checks — startup must not make a network call
 * they declined.
 */
function warmCache() {
  if (!isEnabled()) return;
  fetchLatestSha().catch(() => {});
}

/** Test seam — the module-level cache would otherwise leak between cases. */
function _resetCache() {
  cache = { at: 0, latestSha: null, latestRelease: null, error: null };
  lastForcedAt = 0;
  inFlight = null;
}

module.exports = {
  getStatus, runningSha, isEnabled, warmCache, channel, compareVersionTags, newestReleaseTag,
  ENV_FLAG, CHECK_TTL_MS, FAILURE_TTL_MS, MIN_FORCED_INTERVAL_MS,
  _resetCache,
};
