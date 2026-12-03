// =============================================================================
// VigaBSS — the customer portal's own name
// =============================================================================
// Customers should not have to open "bss.example.com" to see their invoices.
// The install setting `portal_domain` names a second DNS name for this server
// (for example portal.example.com). Under it the front page is the customer
// portal's sign-in, and links sent to customers use it.
//
// What that takes:
//   - the certificate must cover the name. The application cannot ask for
//     one; it leaves the name in a file in its container, and the host's
//     deploy agent (deploy-agent.sh) checks that the name reaches this server
//     and adds it to the certificate. The request is repeated every hour, so
//     a name whose DNS record is made later is picked up, and so is a server
//     that became the main one after a switch-over (the setting came over
//     with the database, the certificate did not);
//   - the browser's Origin under that name must be accepted (app.js and the
//     WebSocket origin check read portalOrigin());
//   - "/" and "/login" under that name lead to the portal's sign-in.
// =============================================================================

const fs = require('fs');
const config = require('../config');
// Asked for when first needed: the origin checks load this file in places
// that never log.
const log = () => require('../utils/logger').child({ service: 'portalDomain' });

const SETTING_KEY = 'portal_domain';
const REQUEST_FILE = '/tmp/vigabss-portal-name';
const ERROR_FILE = '/tmp/vigabss-portal-name-error';
// What the host accepts as a name; anything else is never written.
const NAME_RE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
// The host reads this as "no portal name any more".
const NONE = '-';
const REQUEST_EVERY_MS = 60 * 60 * 1000;

let current = '';
let timer = null;

/** The installation's own host name, from APP_URL. */
function mainHost() {
  try { return new URL(config.appUrl).hostname.toLowerCase(); } catch (_err) { return ''; }
}

/** Null when the value can be stored, or what is wrong with it. */
function problemWith(value) {
  const name = String(value).trim().toLowerCase();
  if (name === '') return null;
  if (name.length > 253 || !NAME_RE.test(name)) return 'must be a host name such as portal.example.com, or empty';
  if (name === mainHost()) return 'must differ from this installation\'s own name';
  return null;
}

const normalize = (value) => String(value || '').trim().toLowerCase();

function domain() { return current; }
function portalOrigin() { return current ? `https://${current}` : null; }
/** Where a customer opens the portal: under its own name when there is one. */
function portalBaseUrl() { return current ? `https://${current}` : config.appUrl; }

/** Leave the name (or "none") for the host. Never throws. */
function request(files = { request: REQUEST_FILE, error: ERROR_FILE }) {
  try {
    fs.writeFileSync(files.request, `${current || NONE}\n`, { mode: 0o600 });
  } catch (err) {
    log().warn({ err: err.message }, 'The portal name could not be left for the host');
  }
}

/** What the host last said, for the settings page. */
function status(files = { request: REQUEST_FILE, error: ERROR_FILE }) {
  let pending = false;
  let error = null;
  try { fs.statSync(files.request); pending = true; } catch (_err) { /* nothing asked */ }
  try { error = fs.readFileSync(files.error, 'utf8').slice(0, 500).trim() || null; } catch (_err) { /* no failure */ }
  return { domain: current || null, pending, error };
}

/** Read the setting. Called at start and after every change. */
async function load() {
  try {
    const db = require('../config/database');
    const [rows] = await db.query('SELECT setting_value FROM settings WHERE setting_key = ? LIMIT 1', [SETTING_KEY]);
    const value = normalize(rows[0]?.setting_value);
    current = problemWith(value) === null ? value : '';
  } catch (err) {
    log().warn({ err: err.message }, 'The portal name could not be read');
  }
  return current;
}

/** After the setting was saved: take it up now and ask the host. */
async function changed(files) {
  await load();
  try { fs.unlinkSync((files || { error: ERROR_FILE }).error); } catch (_err) { /* none */ }
  request(files);
  return status(files);
}

/** At start: read the setting, then keep asking the host while a name is set. */
async function start() {
  await load();
  if (current) request();
  if (!timer) {
    timer = setInterval(() => {
      load().then(() => { if (current) request(); }).catch(() => {});
    }, REQUEST_EVERY_MS);
    timer.unref();
  }
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Under the portal's name, the front page and the staff sign-in lead to the portal. */
function redirect(req, res, next) {
  if (current && req.method === 'GET' && (req.path === '/' || req.path === '/login')
      && String(req.hostname || '').toLowerCase() === current) {
    return res.redirect(302, '/portal/login');
  }
  return next();
}

module.exports = {
  SETTING_KEY, REQUEST_FILE, ERROR_FILE, NONE,
  problemWith, normalize, domain, portalOrigin, portalBaseUrl,
  request, status, load, changed, start, stop, redirect,
  _set(value) { current = value; },
};
