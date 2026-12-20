// =============================================================================
// VigaBSS 5.0 — User row sanitizer
// =============================================================================
// Strips sensitive / internal columns from a user record before it is returned
// in any API response.  Lives in its own module (rather than as a User model
// static) so that test suites which auto-mock the User model do not replace it
// with an undefined-returning jest.fn().
// =============================================================================

const SENSITIVE_USER_FIELDS = [
  'password_hash',
  'totp_secret',
  'totp_backup_codes',
  // Replay-guard state (migration 467): internal, never useful to a client.
  'totp_last_used_step',
  'reset_token_hash',
  'reset_token_expires',
  'email_verify_token_hash',
  // Which account runs the install (migration 444). Not a secret in itself,
  // but GET /users would otherwise point every staff user at the one account
  // whose takeover reaches the deploy trigger. /auth/login and /auth/me
  // re-add it as an explicit boolean for the CALLER's own record only.
  'is_install_operator',
];

/**
 * Return a shallow copy of a user row with sensitive columns removed.
 * Non-object inputs (null/undefined) are returned unchanged.
 *
 * @param {object|null|undefined} user
 * @returns {object|null|undefined}
 */
function sanitizeUser(user) {
  if (!user || typeof user !== 'object') return user;
  const safe = { ...user };
  for (const field of SENSITIVE_USER_FIELDS) delete safe[field];
  // The list query returns the extra groups as JSON, or NULL when there are
  // none; callers always get a list of numbers.
  if ('extra_group_ids' in safe) {
    let ids = safe.extra_group_ids;
    if (typeof ids === 'string') { try { ids = JSON.parse(ids); } catch { ids = []; } }
    safe.extra_group_ids = Array.isArray(ids) ? ids.map(Number).filter(Number.isInteger) : [];
  }
  return safe;
}

module.exports = { sanitizeUser, SENSITIVE_USER_FIELDS };
