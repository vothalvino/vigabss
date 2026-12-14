// =============================================================================
// VigaBSS — standby servers (the main server's side)
// =============================================================================
// A standby is a second server that keeps a live copy of this installation's
// database and can be made the main server when this one is lost.
//
// Pairing: the install operator adds a standby here and gets a one-time code.
// The new server's installer presents it to POST /standby-link/pair and gets
// back what it needs to become a copy: a link token, the application's
// database account, and the keys that decrypt what the database holds.
//
// That answer is the most sensitive thing this installation can say, so:
//   * only the SHA-256 of the code and of the token is stored;
//   * a code works once, for PAIRING_TTL_MINUTES, and names one standby;
//   * a revoked standby's token stops working at once (see standbyLink.js).
//
// A paired standby is trusted exactly as much as this server: it holds the
// same data and the same keys. Pair only a server you control.
// =============================================================================

const crypto = require('crypto');
const db = require('../config/database');
const config = require('../config');
const buildIdentity = require('./buildIdentity');
const { AppError } = require('../utils/errors');

const PAIRING_TTL_MINUTES = 30;
const CODE_PREFIX = 'vbs1_';
/** A standby that has not reported for this long is shown as not connected. */
const STALE_AFTER_SECONDS = 180;
/** Environment values a standby needs to read and serve the copied data. */
const SHARED_SECRETS = ['ENCRYPTION_KEY', 'ENCRYPTION_KEYS_PREVIOUS', 'JWT_SECRET'];

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

const httpError = (status, code, message) => new AppError(message, status, code);

/** The pairing code: where the main server is, which standby, and the secret. */
function encodeCode({ url, id, secret }) {
  return CODE_PREFIX + Buffer.from(JSON.stringify({ u: url, i: id, s: secret })).toString('base64url');
}

function decodeCode(code) {
  if (typeof code !== 'string' || !code.startsWith(CODE_PREFIX) || code.length > 1024) return null;
  try {
    const parsed = JSON.parse(Buffer.from(code.slice(CODE_PREFIX.length), 'base64url').toString('utf8'));
    if (!Number.isSafeInteger(parsed.i) || typeof parsed.s !== 'string' || !parsed.s) return null;
    return { id: parsed.i, secret: parsed.s };
  } catch (_err) {
    return null;
  }
}

function present(row, now = Date.now()) {
  const lastSeen = row.last_seen_at ? new Date(row.last_seen_at).getTime() : null;
  const connected = row.status === 'paired' && lastSeen !== null
    && now - lastSeen <= STALE_AFTER_SECONDS * 1000;
  return {
    id: row.id,
    name: row.name,
    status: row.status,
    pairing_expires_at: row.status === 'pending' ? row.pairing_expires_at : null,
    pairing_expired: row.status === 'pending' && row.pairing_expires_at !== null
      && new Date(row.pairing_expires_at).getTime() < now,
    paired_at: row.paired_at,
    last_seen_at: row.last_seen_at,
    last_address: row.last_address,
    // Where the standby's own page is: the switch-over is done there.
    own_url: row.own_url ?? null,
    connected,
    // What the standby said about its copy. Only meaningful while connected:
    // an old report says nothing about now.
    following: connected && row.io_running === 1 && row.sql_running === 1,
    seconds_behind: connected ? row.seconds_behind : null,
    last_error: row.last_error,
    standby_version: row.standby_version,
    // It updates itself to this server's version; until it has, a switch-over
    // would start older code on this database.
    version_differs: connected && Boolean(row.standby_version) && row.standby_version !== buildIdentity.build(),
    // The daily backup the standby keeps on its own disk.
    last_backup_at: row.last_backup_at ?? null,
    last_backup_bytes: row.last_backup_bytes === null || row.last_backup_bytes === undefined ? null : Number(row.last_backup_bytes),
    last_backup_error: row.last_backup_error ?? null,
    // Its copy of the uploaded files.
    last_files_at: row.last_files_at ?? null,
    last_files_count: row.last_files_count ?? null,
    last_files_error: row.last_files_error ?? null,
    // Whether it holds this server's WireGuard keys: 'copied', 'none' (this
    // server has no keys), or null when it has not said yet.
    wireguard_keys_at: row.wireguard_keys_at ?? null,
    wireguard_keys: row.wireguard_keys ?? null,
    wireguard_keys_error: row.wireguard_keys_error ?? null,
    created_at: row.created_at,
    revoked_at: row.revoked_at,
  };
}

const COLUMNS = `id, name, status, pairing_expires_at, paired_at, last_seen_at, last_address, own_url,
  io_running, sql_running, seconds_behind, last_error, standby_version,
  last_backup_at, last_backup_bytes, last_backup_error,
  last_files_at, last_files_count, last_files_error,
  wireguard_keys_at, wireguard_keys, wireguard_keys_error, created_at, revoked_at`;

async function list() {
  const [rows] = await db.query(
    `SELECT ${COLUMNS} FROM standby_servers ORDER BY (status = 'revoked'), id DESC LIMIT 100`,
  );
  return rows.map((row) => present(row));
}

/**
 * Add a standby and return its one-time pairing code. The code is shown once:
 * only its hash is kept.
 */
async function create({ name, userId }) {
  const trimmed = String(name || '').trim();
  if (!trimmed || trimmed.length > 100) {
    throw httpError(422, 'VALIDATION_ERROR', 'A name of up to 100 characters is required');
  }
  const secret = crypto.randomBytes(32).toString('base64url');
  const [result] = await db.query(
    `INSERT INTO standby_servers (name, status, pairing_code_hash, pairing_expires_at, created_by)
     VALUES (?, 'pending', ?, UTC_TIMESTAMP() + INTERVAL ? MINUTE, ?)`,
    [trimmed, sha256(secret), PAIRING_TTL_MINUTES, userId || null],
  );
  const id = result.insertId;
  const url = String(config.appUrl || '').replace(/\/+$/, '');
  const [rows] = await db.query(`SELECT ${COLUMNS} FROM standby_servers WHERE id = ?`, [id]);
  return {
    standby: present(rows[0]),
    pairing_code: encodeCode({ url, id, secret }),
    expires_in_minutes: PAIRING_TTL_MINUTES,
  };
}

/**
 * Exchange a pairing code for what a standby needs. Works once: the UPDATE
 * that claims the row is the check, so two installers presenting the same code
 * cannot both be answered.
 */
async function pair(code, { address } = {}) {
  const decoded = decodeCode(code);
  const refused = () => httpError(403, 'PAIRING_REFUSED', 'This pairing code is not valid, was already used, or has expired');
  if (!decoded) throw refused();

  const linkToken = crypto.randomBytes(32).toString('base64url');
  const [result] = await db.query(
    `UPDATE standby_servers
        SET status = 'paired', pairing_code_hash = NULL, pairing_expires_at = NULL,
            link_token_hash = ?, paired_at = UTC_TIMESTAMP(), last_address = ?
      WHERE id = ? AND status = 'pending' AND pairing_code_hash = ?
        AND pairing_expires_at >= UTC_TIMESTAMP()`,
    [sha256(linkToken), address || null, decoded.id, sha256(decoded.secret)],
  );
  if (result.affectedRows !== 1) throw refused();

  const secrets = {};
  for (const key of SHARED_SECRETS) {
    if (process.env[key]) secrets[key] = process.env[key];
  }
  return {
    standby_id: decoded.id,
    link_token: linkToken,
    main_version: buildIdentity.build(),
    main_channel: buildIdentity.channel(),
    database: {
      name: process.env.DB_NAME || 'vigabss',
      user: process.env.DB_USER || 'vigabss',
      password: process.env.DB_PASSWORD || '',
    },
    secrets,
  };
}

/** The paired standby a link token belongs to, or null. */
async function authenticateLink(token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) return null;
  const [rows] = await db.query(
    "SELECT id, name FROM standby_servers WHERE link_token_hash = ? AND status = 'paired' LIMIT 1",
    [sha256(token)],
  );
  return rows[0] || null;
}

/**
 * A standby's own address, as it reports it. It becomes a link on the Standby
 * servers page, so only a plain https origin is kept: no path, no sign-in
 * part, nothing a browser would run.
 */
const OWN_URL = /^https:\/\/[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(:\d{1,5})?$/;
const ownUrl = (value) => (typeof value === 'string' && value.length <= 255 && OWN_URL.test(value) ? value : null);

const flag = (value) => (value === true || value === 1 ? 1 : value === false || value === 0 ? 0 : null);

/** Record what a standby says about its copy of the database. */
async function report(standbyId, payload = {}, { address } = {}) {
  const behind = Number.isSafeInteger(payload.seconds_behind) && payload.seconds_behind >= 0
    ? Math.min(payload.seconds_behind, 4294967295) : null;
  const text = (value, max) => (typeof value === 'string' && value ? value.slice(0, max) : null);
  const time = (value) => {
    const parsed = typeof value === 'string' ? new Date(value) : null;
    return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString().slice(0, 19).replace('T', ' ') : null;
  };
  const backupAt = time(payload.last_backup_at);
  const filesCount = Number.isSafeInteger(payload.last_files_count) && payload.last_files_count >= 0
    ? Math.min(payload.last_files_count, 4294967295) : null;
  const backupBytes = Number.isSafeInteger(payload.last_backup_bytes) && payload.last_backup_bytes >= 0
    ? payload.last_backup_bytes : null;
  const keys = payload.wireguard_keys === 'copied' || payload.wireguard_keys === 'none' ? payload.wireguard_keys : null;
  await db.query(
    `UPDATE standby_servers
        SET last_seen_at = UTC_TIMESTAMP(), last_address = ?, io_running = ?, sql_running = ?,
            seconds_behind = ?, last_error = ?, standby_version = ?,
            last_backup_at = ?, last_backup_bytes = ?, last_backup_error = ?,
            last_files_at = ?, last_files_count = ?, last_files_error = ?,
            wireguard_keys_at = ?, wireguard_keys = ?, wireguard_keys_error = ?,
            own_url = ?
      WHERE id = ? AND status = 'paired'`,
    [address || null, flag(payload.io_running), flag(payload.sql_running), behind,
      text(payload.last_error, 500), text(payload.version, 40),
      backupAt, backupBytes, text(payload.last_backup_error, 300),
      time(payload.last_files_at), filesCount, text(payload.last_files_error, 300),
      time(payload.wireguard_keys_at), keys, text(payload.wireguard_keys_error, 300),
      ownUrl(payload.own_url), standbyId],
  );
}

/** Revoke a standby: its token stops working and its open links are closed. */
async function revoke(id) {
  const [result] = await db.query(
    `UPDATE standby_servers
        SET status = 'revoked', pairing_code_hash = NULL, pairing_expires_at = NULL,
            link_token_hash = NULL, revoked_at = UTC_TIMESTAMP()
      WHERE id = ? AND status <> 'revoked'`,
    [id],
  );
  if (result.affectedRows !== 1) throw httpError(404, 'NOT_FOUND', 'Standby server not found');
  // Required here, not at the top: the link module requires this one.
  require('./standbyLink').closeLinksOf(id);
}

module.exports = {
  list, create, pair, authenticateLink, report, revoke,
  decodeCode, encodeCode, PAIRING_TTL_MINUTES, STALE_AFTER_SECONDS, SHARED_SECRETS,
};
