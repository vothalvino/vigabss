// =============================================================================
// VigaBSS — which build this server runs, as a main server and its standbys
// compare it
// =============================================================================
// A standby stays on its main server's build. On the release channel the
// release version says which build that is. On the main channel
// (VIGABSS_CHANNEL=main, unreleased builds) every build carries the version of
// the last release, so the commit is added: "1.4.0+3f2a9c1".
//
// Kept free of other imports: the standby program loads it too.
// =============================================================================

const product = require('../product');

/** The channel redeploy follows: 'main' only when set exactly so. */
function channel() {
  return String(process.env.VIGABSS_CHANNEL || '').trim().toLowerCase() === 'main' ? 'main' : 'release';
}

/** The build, as one word two servers can compare. */
function build() {
  const sha = String(process.env.VIGABSS_GIT_SHA || '').trim();
  return channel() === 'main' && /^[0-9a-f]{7,40}$/i.test(sha)
    ? `${product.version}+${sha.slice(0, 7).toLowerCase()}`
    : product.version;
}

module.exports = { channel, build };
