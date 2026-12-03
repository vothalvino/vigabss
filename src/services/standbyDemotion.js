// =============================================================================
// VigaBSS — making this server a standby of another
// =============================================================================
// After a switch-over the old main server usually comes back: repaired, or
// simply restarted. It still holds its old database, which the new main
// server has since moved past. This turns it into a standby of the new main
// server: the install operator pastes a pairing code made there, and this
// server replaces its database with a copy of that one and follows it.
//
// The application only checks who is asking and leaves the request, with the
// code, in a file in its container. The host's deploy agent finds the file
// and hands over to standby-agent.sh, which pairs, takes a last backup of the
// database here, and does the rest (the steps are listed there).
//
// What is refused here, before anything is left for the host:
//   - a caller whose password does not check out (the session alone is not
//     enough for something that replaces the database);
//   - a code this server made itself: pairing with itself would have it erase
//     its database to copy from the one it just erased.
// =============================================================================

const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const User = require('../models/User');
const standbyService = require('./standbyService');
const { AppError } = require('../utils/errors');

const FLAG_FILE = '/tmp/vigabss-become-standby';
const ERROR_FILE = '/tmp/vigabss-become-standby-error';
// A name of its own for this server as a standby, when the operator gave one.
const NAME_FILE = '/tmp/vigabss-become-standby-name';
const NAME_RE = /^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;
// What the host accepts as a code; anything else is never written.
const CODE_RE = /^vbs1_[A-Za-z0-9_-]{20,1000}$/;

const httpError = (statusCode, code, message) => new AppError(message, statusCode, code);

const FILES = { flag: FLAG_FILE, error: ERROR_FILE, name: NAME_FILE };

function status(files = FILES) {
  let requestedAt = null;
  let error = null;
  try { requestedAt = fs.statSync(files.flag).mtime.toISOString(); } catch (_err) { /* not requested */ }
  try { error = fs.readFileSync(files.error, 'utf8').slice(0, 500).trim() || null; } catch (_err) { /* no failure */ }
  return { requested: requestedAt !== null, requested_at: requestedAt, error };
}

/**
 * @param {{code?: string, password?: string, confirm?: boolean, ownName?: string, userId: number}} input
 *   ownName: a DNS name that already leads to this server, for it to answer
 *   under as a standby. Without one it keeps the installation's name, whose
 *   certificate can no longer be renewed here.
 */
async function request({ code, password, confirm, ownName, userId }, files = FILES) {
  if (status(files).requested) return status(files);
  if (confirm !== true) {
    throw httpError(422, 'CONFIRM_REQUIRED', 'Confirm that the database on this server is to be replaced');
  }
  const trimmed = typeof code === 'string' ? code.trim() : '';
  const decoded = CODE_RE.test(trimmed) ? standbyService.decodeCode(trimmed) : null;
  if (!decoded) throw httpError(422, 'NOT_A_PAIRING_CODE', 'That is not a pairing code. Copy it again from the other server');
  const name = typeof ownName === 'string' ? ownName.trim().toLowerCase() : '';
  if (name && (name.length > 253 || !NAME_RE.test(name))) {
    throw httpError(422, 'NOT_A_HOST_NAME', 'The name for this server must be a host name such as standby.example.com');
  }

  // Install-wide, like the page itself: the caller is looked up by their own id.
  const user = await User.findById(userId, User.UNSCOPED);
  const valid = user?.status === 'active'
    && await bcrypt.compare(String(password || ''), user.password_hash || '').catch(() => false);
  if (!valid) throw httpError(403, 'INVALID_PASSWORD', 'The password is wrong');

  const hash = crypto.createHash('sha256').update(decoded.secret).digest('hex');
  const [own] = await db.query('SELECT 1 FROM standby_servers WHERE id = ? AND pairing_code_hash = ? LIMIT 1', [decoded.id, hash]);
  if (own.length > 0) {
    throw httpError(409, 'OWN_PAIRING_CODE', 'This code was made on this server. Make the code on the server that is now the main one');
  }

  try { fs.unlinkSync(files.error); } catch (_err) { /* none */ }
  // The name first: the host starts on seeing the code.
  if (files.name) {
    try { fs.unlinkSync(files.name); } catch (_err) { /* none */ }
    if (name) fs.writeFileSync(files.name, `${name}\n`, { mode: 0o600 });
  }
  fs.writeFileSync(files.flag, `${trimmed}\n`, { mode: 0o600 });
  return status(files);
}

module.exports = { request, status, FLAG_FILE, ERROR_FILE, NAME_FILE, CODE_RE };
