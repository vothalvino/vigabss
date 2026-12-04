// =============================================================================
// VigaBSS standby — staying on the main server's version
// =============================================================================
// The main server says which version it runs in its answer to every report.
// When that differs from this server's, the standby asks to be updated by
// leaving a file in its container (and, when the main server follows another
// channel, a second file named after that channel). The host's standby agent
// (standby-agent.sh) finds it and runs the same redeploy an operator would.
// As with the switch-over, the agent reads nothing but whether the files are
// there: the worst a compromised standby program can ask for is an update to
// the newest published release, or to the newest unreleased build.
//
// One request per main-server version every RETRY_MS, remembered on disk: a
// redeploy that could not fetch the release is tried again later, and a main
// server on a version that is not a published release does not make the
// standby redeploy in a loop.
// =============================================================================

const fs = require('fs');
const path = require('path');
const { STORAGE_ROOT } = require('../services/standbyFiles');

const FLAG_FILE = '/tmp/vigabss-standby-update';
// In the backups folder: the one place in storage the file copy leaves alone.
const TRIED_FILE = path.join(STORAGE_ROOT, 'backups', '.standby-update-tried');
const RETRY_MS = 6 * 60 * 60 * 1000;
const VERSION_RE = /^[0-9A-Za-z.+-]{1,64}$/;

function readTried(file) {
  try {
    const tried = JSON.parse(fs.readFileSync(file, 'utf8'));
    return typeof tried?.version === 'string' && Number.isFinite(tried.at) ? tried : null;
  } catch (_err) {
    return null;
  }
}

// 'release' is what a main server on an older version calls alpha.
const CHANNELS = ['stable', 'beta', 'alpha', 'main'];
const named = (channel) => (channel === 'release' ? 'alpha' : channel);
/** The file that tells the host which channel to follow from now on. */
const channelFile = (flag, channel) => `${flag}-channel-${channel}`;

/**
 * Ask for an update when the main server runs another build, or follows
 * another channel (stable, beta, alpha, or unreleased builds). Never throws.
 * @returns {{behind: boolean, requested_at: string|null}}
 */
function requestUpdateIfBehind({
  ownVersion, mainVersion, ownChannel, mainChannel, files = { flag: FLAG_FILE, tried: TRIED_FILE }, now = Date.now,
}) {
  if (typeof mainVersion !== 'string' || !VERSION_RE.test(mainVersion)) return { behind: false, requested_at: null };
  // A main server that does not say its channel is an older one: follow its
  // version on the channel this standby already has.
  const channel = CHANNELS.includes(named(mainChannel)) ? named(mainChannel) : null;
  const otherChannel = channel !== null && channel !== ownChannel;
  if (mainVersion === ownVersion && !otherChannel) return { behind: false, requested_at: null };

  const wanted = `${channel || ''}:${mainVersion}`;
  const tried = readTried(files.tried);
  const recently = tried && tried.wanted === wanted && now() - tried.at < RETRY_MS;
  try {
    if (!recently) {
      fs.mkdirSync(path.dirname(files.tried), { recursive: true });
      fs.writeFileSync(files.tried, JSON.stringify({ version: mainVersion, wanted, at: now() }), { mode: 0o600 });
      for (const name of CHANNELS) fs.rmSync(channelFile(files.flag, name), { force: true });
      if (otherChannel) fs.writeFileSync(channelFile(files.flag, channel), '', { mode: 0o600 });
      fs.writeFileSync(files.flag, `${new Date(now()).toISOString()}\n`, { mode: 0o600 });
    }
  } catch (_err) {
    // No request this round; the next one tries again.
  }
  const last = readTried(files.tried);
  return { behind: true, requested_at: last && last.wanted === wanted ? new Date(last.at).toISOString() : null };
}

module.exports = { requestUpdateIfBehind, FLAG_FILE, TRIED_FILE, RETRY_MS };
