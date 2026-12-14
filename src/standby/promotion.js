// =============================================================================
// VigaBSS standby — making this server the main server
// =============================================================================
// The switch-over is asked for on the standby's own page, because the main
// server may be gone. The install operator signs in here with the same email,
// password and authenticator code as on the main server: the user table is
// part of the copy, and the keys that protect it were shared at pairing.
//
// This program cannot do the switch-over itself. Releasing the database,
// changing .env.prod and starting the application need root on the host, which
// a container must not have. So a verified request only leaves a file here,
// and the host's standby agent (standby-agent.sh) acts on finding it. The file
// carries nothing the agent reads: its existence is the whole request.
//
// The copy is read-only, so nothing is written to the database: a failed
// attempt is counted in memory, not on the account.
// =============================================================================

const crypto = require('crypto');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const FLAG_FILE = '/tmp/vigabss-standby-promote';
const ERROR_FILE = '/tmp/vigabss-standby-promote-error';
const MAX_FAILURES = 5;
/** How long a sign-in on the standby's page lasts. Kept in memory only. */
const SESSION_MS = 15 * 60 * 1000;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const PLAINTEXT_SECRET_RE = /^[0-9a-f]{40}$/;
// A valid hash of a random value, so an unknown email costs the same work as a
// wrong password.
const DUMMY_HASH = '$2b$12$SB4gZL6SYE8jVWvuSwiasOexxuJejbSFJgmS3/ZRkmqJaCh2A3zd.';

function operatorAllowlist(env) {
  return String(env.INSTALL_OPERATOR_USER_IDS || '').split(',').map((v) => parseInt(v.trim(), 10)).filter(Number.isInteger);
}

function totpMatches(stored, code) {
  if (!stored || !/^\d{6}$/.test(code)) return false;
  // Loaded here, not at the top: they read the encryption key from the
  // environment, which only a paired standby has.
  const { matchTOTPStep } = require('../services/twoFactorService');
  const encryption = require('../utils/encryption');
  try {
    const secret = PLAINTEXT_SECRET_RE.test(stored) ? stored : encryption.decryptStrict(stored);
    return matchTOTPStep(secret, code) !== null;
  } catch (_err) {
    return false;
  }
}

/**
 * Is this the install operator, with the right password and second factor?
 * One answer for every way of being wrong.
 */
async function verifyOperator({ query, database, email, password, code, env = process.env, compare = bcrypt.compare, totp = totpMatches }) {
  let user;
  try {
    const [rows] = await query(
      `SELECT id, role, status, password_hash, is_install_operator, totp_enabled, totp_secret
         FROM \`${database}\`.users WHERE email = ? AND deleted_at IS NULL LIMIT 1`,
      [String(email || '').trim()],
    );
    user = rows[0] || null;
  } catch (_err) {
    user = null;
  }
  const passwordOk = await compare(String(password || ''), user?.password_hash || DUMMY_HASH).catch(() => false);
  if (!user || !passwordOk || user.status !== 'active') return false;

  const allowlist = operatorAllowlist(env);
  const isOperator = allowlist.length > 0
    ? allowlist.includes(Number(user.id))
    : user.role === 'admin' && Number(user.is_install_operator) === 1;
  if (!isOperator) return false;

  if (Number(user.totp_enabled) === 1 && !totp(user.totp_secret, String(code || '').trim())) return false;
  return true;
}

function createPromotion({ query, database, env = process.env, files = { flag: FLAG_FILE, error: ERROR_FILE }, now = Date.now, verify = verifyOperator }) {
  let failures = [];
  // token → expiry. The page shows the state of the copy only to a signed-in
  // install operator; a restart of this program signs everyone out.
  const sessions = new Map();

  function signedIn(token) {
    if (typeof token !== 'string' || token.length < 20) return false;
    const expires = sessions.get(token);
    if (!expires) return false;
    if (expires <= now()) { sessions.delete(token); return false; }
    return true;
  }

  /** Failed sign-ins here and failed switch-over requests share one limit. */
  async function checkOperator(body) {
    failures = failures.filter((at) => now() - at < FAILURE_WINDOW_MS);
    if (failures.length >= MAX_FAILURES) return 'locked';
    const ok = await verify({ query, database, env, email: body?.email, password: body?.password, code: body?.code });
    if (!ok) { failures.push(now()); return 'wrong'; }
    return 'ok';
  }

  /**
   * Sign the install operator in to the standby's page.
   * @returns {Promise<{status: number, body: object}>}
   */
  async function signIn(body) {
    const refuse = (statusCode, code, message) => ({ status: statusCode, body: { error: { code, message } } });
    const outcome = await checkOperator(body);
    if (outcome === 'locked') return refuse(429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Try again in 15 minutes');
    if (outcome === 'wrong') return refuse(401, 'INVALID_LOGIN', 'The email, password or authenticator code is wrong, or this account is not the install operator');
    for (const [token, expires] of sessions) if (expires <= now()) sessions.delete(token);
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, now() + SESSION_MS);
    return { status: 200, body: { data: { token, expires_in: SESSION_MS / 1000 } } };
  }

  function status() {
    let requestedAt = null;
    let error = null;
    try { requestedAt = fs.statSync(files.flag).mtime.toISOString(); } catch (_err) { /* not requested */ }
    try { error = fs.readFileSync(files.error, 'utf8').slice(0, 500).trim() || null; } catch (_err) { /* no failure */ }
    return { requested: requestedAt !== null, requested_at: requestedAt, error };
  }

  /**
   * @param {{email?: string, password?: string, code?: string, main_is_off?: boolean}} body
   * @param {{configured?: boolean}} state what the last report round found
   * @returns {Promise<{status: number, body: object}>}
   */
  async function request(body, state) {
    const refuse = (statusCode, code, message) => ({ status: statusCode, body: { error: { code, message } } });
    if (status().requested) return { status: 202, body: { data: status() } };
    if (!state?.configured) return refuse(409, 'NOT_A_COPY', 'This server holds no copy of a main server yet, so there is nothing to switch over to');
    if (body?.main_is_off !== true) return refuse(400, 'CONFIRM_MAIN_IS_OFF', 'Confirm that the main server is switched off or cannot be reached');

    // Signed in on the page already, or the sign-in sent with the request.
    if (!signedIn(body.session)) {
      const outcome = await checkOperator(body);
      if (outcome === 'locked') return refuse(429, 'TOO_MANY_ATTEMPTS', 'Too many failed attempts. Try again in 15 minutes');
      if (outcome === 'wrong') {
        return refuse(401, 'INVALID_LOGIN', body.session
          ? 'Your sign-in on this page has ended. Sign in again'
          : 'The email, password or authenticator code is wrong, or this account is not the install operator');
      }
    }
    try { fs.unlinkSync(files.error); } catch (_err) { /* none */ }
    fs.writeFileSync(files.flag, `${new Date(now()).toISOString()}\n`, { mode: 0o600 });
    return { status: 202, body: { data: status() } };
  }

  return { request, status, signIn, signedIn };
}

module.exports = { createPromotion, verifyOperator, totpMatches, FLAG_FILE, ERROR_FILE, MAX_FAILURES, SESSION_MS };
