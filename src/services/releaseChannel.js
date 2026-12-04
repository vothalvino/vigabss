// =============================================================================
// VigaBSS — the release channel this server follows
// =============================================================================
// Which releases `redeploy` installs and the update notice offers:
//
//   stable  official releases only                  (1.2.0)
//   beta    betas, release candidates and official  (1.2.0-beta.1, 1.2.0-rc.1)
//   alpha   every release                           (also 1.2.0-alpha.1)
//   main    the head commit of main: unreleased builds, for development
//
// The channel lives in VIGABSS_CHANNEL in .env.prod on the host, which this
// program cannot write. The install operator picks one of the three release
// channels on Settings -> Version: that leaves an empty file named after the
// channel in this container, the host's deploy agent writes the channel into
// .env.prod and answers with a second file, and from then on this program
// reports the new channel. The agent only ever writes one of three fixed
// words. 'main' is not offered here: it is set on the server by hand.
// =============================================================================

const fs = require('fs');

const RELEASE_CHANNELS = ['stable', 'beta', 'alpha'];
const CHANNELS = [...RELEASE_CHANNELS, 'main'];
const WANT_PREFIX = '/tmp/vigabss-channel-want-';
const NOW_PREFIX = '/tmp/vigabss-channel-now-';

/** A channel name as this version writes it, or null. 'release' is the older name of alpha. */
function normalize(value) {
  const name = String(value || '').trim().toLowerCase();
  if (name === 'release') return 'alpha';
  return CHANNELS.includes(name) ? name : null;
}

const exists = (file) => {
  try { return fs.existsSync(file); } catch (_err) { return false; }
};

/** The channel the host follows now. */
function current(files = { now: NOW_PREFIX }) {
  // What the host agent last confirmed, until the container is started again
  // and the environment says the same.
  const confirmed = RELEASE_CHANNELS.find((name) => exists(`${files.now}${name}`));
  return confirmed || normalize(process.env.VIGABSS_CHANNEL) || 'alpha';
}

/** The channel asked for and not yet confirmed by the host, or null. */
function pending(files = { want: WANT_PREFIX, now: NOW_PREFIX }) {
  return RELEASE_CHANNELS.find((name) => exists(`${files.want}${name}`)) || null;
}

/** Ask the host to follow another release channel. */
function request(channel, files = { want: WANT_PREFIX, now: NOW_PREFIX }) {
  if (!RELEASE_CHANNELS.includes(channel)) {
    const err = new Error('The channel must be stable, beta or alpha.');
    err.status = 422;
    err.code = 'INVALID_CHANNEL';
    throw err;
  }
  for (const name of RELEASE_CHANNELS) fs.rmSync(`${files.want}${name}`, { force: true });
  if (channel !== current(files)) fs.writeFileSync(`${files.want}${channel}`, '', { mode: 0o600 });
}

/** Whether a release tag (v1.2.0-beta.1) belongs to a channel. */
function allows(channel, tag) {
  const pre = String(tag).replace(/^v/, '').split('-').slice(1).join('-');
  if (!pre) return true;
  if (channel === 'stable') return false;
  if (channel === 'beta') return /^(beta|rc)([.0-9]|$)/.test(pre);
  return true;
}

module.exports = {
  RELEASE_CHANNELS, CHANNELS, WANT_PREFIX, NOW_PREFIX, normalize, current, pending, request, allows,
};
