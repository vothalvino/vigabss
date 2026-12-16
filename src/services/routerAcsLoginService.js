'use strict';
// =============================================================================
// The login an organization's routers use to check in over TR-069
// =============================================================================
// One per organization, generated the first time it is looked at. It is typed
// into each router (or its factory template) beside the server's address, and
// it decides which organization a router that checks in belongs to.
// =============================================================================

const crypto = require('node:crypto');
const db = require('../config/database');
const config = require('../config');
const { encrypt, decrypt } = require('../utils/encryption');

// No characters that look alike: people copy this by hand into router pages.
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzACDEFGHJKLMNPQRTUVWXY34679';
const random = length => Array.from({ length }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

async function read(organizationId) {
  const [[row]] = await db.query(
    'SELECT username, password_encrypted, updated_at FROM cpe_acs_logins WHERE organization_id = ?', [organizationId]);
  return row ? { username: row.username, password: decrypt(row.password_encrypted), updated_at: row.updated_at } : null;
}

/** The organization's login, generated on first use. */
async function get(organizationId) {
  const found = await read(organizationId);
  if (found) return found;
  await db.query(
    'INSERT IGNORE INTO cpe_acs_logins (organization_id, username, password_encrypted) VALUES (?, ?, ?)',
    [organizationId, `acs-${random(8).toLowerCase()}`, encrypt(random(20))],
  );
  return read(organizationId);
}

/** A new password. Routers still holding the old one can no longer check in. */
async function changePassword(organizationId) {
  await get(organizationId);
  await db.query('UPDATE cpe_acs_logins SET password_encrypted = ? WHERE organization_id = ?', [encrypt(random(20)), organizationId]);
  return read(organizationId);
}

const digest = value => crypto.createHash('sha256').update(String(value)).digest();

/** The organization a router's login belongs to, or null. */
async function organizationFor(username, password) {
  if (!username || !password) return null;
  const [[row]] = await db.query(
    `SELECT l.organization_id, l.password_encrypted FROM cpe_acs_logins l
       JOIN organizations o ON o.id = l.organization_id AND o.deleted_at IS NULL
      WHERE l.username = ?`, [username]);
  // Compared even when the name is unknown, so both answers take as long.
  const ok = crypto.timingSafeEqual(digest(password), digest(row ? decrypt(row.password_encrypted) : crypto.randomUUID()));
  return row && ok ? row.organization_id : null;
}

/** The address routers are given. */
const routerUrl = () => `${String(config.appUrl).replace(/\/+$/, '')}/acs/cwmp`;

module.exports = { get, changePassword, organizationFor, routerUrl };
