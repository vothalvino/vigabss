// =============================================================================
// VigaBSS standby — what a standby server runs instead of the application
// =============================================================================
// A standby holds a live copy of the main server's database and nothing more
// until it is made the main server. So with STANDBY_MODE=1 the container runs
// this instead of the application: no migrations, no scheduled tasks, no
// RADIUS, no writes to the database (which is read-only here anyway).
//
// It does three things:
//   1. keeps the link to the main server open for the local database to
//      follow through (linkClient.js);
//   2. tells the main server, every REPORT_MS, how the copy is doing;
//   3. serves a status page, and the health endpoints the deploy scripts and
//      the container health check call;
//   4. takes the install operator's request to make this server the main
//      server (promotion.js), which the host's standby agent then carries out.
// =============================================================================

const http = require('http');
const fs = require('fs');
const path = require('path');
const mysql = require('../config/mysqlDriver');
const product = require('../product');
const buildIdentity = require('../services/buildIdentity');
const { createLinkListener } = require('./linkClient');
const { readReplicationStatus } = require('./replicationStatus');
const { backupIfDue, CHECK_MS: BACKUP_CHECK_MS } = require('./backup');
const { createPromotion } = require('./promotion');
const { syncFiles, SYNC_MS: FILES_SYNC_MS } = require('./fileSync');
const { syncKeys } = require('./keySync');
const { requestUpdateIfBehind } = require('./update');

const REPORT_MS = 30 * 1000;
const MAX_BODY_BYTES = 4096;
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/standby.css': ['standby.css', 'text/css; charset=utf-8'],
  '/standby.js': ['standby.js', 'text/javascript; charset=utf-8'],
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

function readSettings(env = process.env) {
  const mainUrl = String(env.STANDBY_MAIN_URL || '').replace(/\/+$/, '');
  const token = env.STANDBY_LINK_TOKEN || '';
  if (!/^https?:\/\/[^/]+$/.test(mainUrl)) throw new Error('STANDBY_MAIN_URL must be the main server address, such as https://isp.example.com');
  if (token.length < 20) throw new Error('STANDBY_LINK_TOKEN is missing; pair this server with the main one again');
  // This server's own address, where its status page is. The main server links to it.
  const ownUrl = String(env.APP_URL || (env.DOMAIN ? `https://${env.DOMAIN}` : '')).replace(/\/+$/, '');
  return {
    mainUrl,
    token,
    ownUrl: /^https:\/\/[^/]+$/.test(ownUrl) ? ownUrl : null,
    port: parseInt(env.PORT || '3000', 10),
    linkPort: parseInt(env.STANDBY_LINK_PORT || '3307', 10),
    database: {
      host: env.DB_HOST || '127.0.0.1',
      port: parseInt(env.DB_PORT || '3306', 10),
      user: env.DB_USER || 'vigabss',
      password: env.DB_PASSWORD || '',
      name: env.DB_NAME || 'vigabss',
    },
  };
}

/**
 * One round: read the local copy's state and tell the main server.
 * Never throws; what went wrong is part of the state.
 */
async function reportOnce({ settings, query, backup = {}, files = {}, keys = {}, fetchImpl = fetch, now = () => new Date() }) {
  let status;
  try {
    status = await readReplicationStatus(query);
  } catch (err) {
    status = { configured: false, io_running: false, sql_running: false, seconds_behind: null, last_error: `The local database could not be read (${err.code || err.message})` };
  }
  const state = {
    ...status,
    following: status.io_running && status.sql_running,
    main_url: settings.mainUrl,
    checked_at: now().toISOString(),
    main_accepted_report: false,
    main_answer: null,
    main_version: null,
    main_channel: null,
    version: buildIdentity.build(),
    last_backup_at: backup.last_backup_at ?? null,
    last_backup_bytes: backup.last_backup_bytes ?? null,
    last_backup_error: backup.last_backup_error ?? null,
    last_files_at: files.last_files_at ?? null,
    last_files_count: files.last_files_count ?? null,
    last_files_error: files.last_files_error ?? null,
    wireguard_keys_at: keys.wireguard_keys_at ?? null,
    wireguard_keys: keys.wireguard_keys ?? null,
    wireguard_keys_error: keys.wireguard_keys_error ?? null,
  };
  try {
    const res = await fetchImpl(`${settings.mainUrl}/api/v1/standby-link/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.token}` },
      body: JSON.stringify({
        io_running: status.io_running, sql_running: status.sql_running,
        seconds_behind: status.seconds_behind, last_error: status.last_error, version: buildIdentity.build(),
        last_backup_at: state.last_backup_at, last_backup_bytes: state.last_backup_bytes, last_backup_error: state.last_backup_error,
        last_files_at: state.last_files_at, last_files_count: state.last_files_count, last_files_error: state.last_files_error,
        wireguard_keys_at: state.wireguard_keys_at, wireguard_keys: state.wireguard_keys, wireguard_keys_error: state.wireguard_keys_error,
        own_url: settings.ownUrl ?? null,
      }),
      signal: globalThis.AbortSignal.timeout(15000),
    });
    state.main_accepted_report = res.ok;
    state.main_answer = res.status;
    if (res.ok) {
      const body = await res.json().catch(() => null);
      state.main_version = body?.data?.main_version || null;
      state.main_channel = body?.data?.main_channel || null;
    }
  } catch (err) {
    state.main_answer = err.name === 'TimeoutError' ? 'timeout' : 'unreachable';
  }
  return state;
}

/** A copy more than this far behind is not called up to date. */
const CURRENT_WITHIN_SECONDS = 60;

/**
 * What anyone may see on the standby's page: whether the copy is up to date,
 * and whether a switch-over is under way (the page then waits for the
 * application). Nothing that says which installation this is, what version
 * it runs or what went wrong: that is for the signed-in install operator.
 */
function publicState(state, promotionStatus) {
  const behind = state?.seconds_behind;
  return {
    signed_in: false,
    configured: Boolean(state?.configured),
    current: Boolean(state?.following) && Number.isFinite(behind) && behind <= CURRENT_WITHIN_SECONDS,
    promotion: promotionStatus ? { requested: promotionStatus.requested, requested_at: promotionStatus.requested_at } : null,
  };
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { resolve(null); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(body && typeof body === 'object' ? body : null);
      } catch (_err) {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

function createHttpServer(getState, promotion = null) {
  return http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    const send = (status, type, body) => {
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    const json = (status, body) => send(status, 'application/json; charset=utf-8', JSON.stringify(body));
    if (req.method === 'POST' && pathname === '/api/v1/standby/promote' && promotion) {
      return readJsonBody(req)
        .then((body) => (body ? promotion.request(body, getState()) : { status: 400, body: { error: { code: 'BAD_REQUEST', message: 'Send the email, password and confirmation as JSON' } } }))
        .then((out) => json(out.status, out.body))
        .catch(() => json(500, { error: { code: 'INTERNAL', message: 'The request could not be recorded' } }));
    }
    if (req.method === 'POST' && pathname === '/api/v1/standby/session' && promotion) {
      return readJsonBody(req)
        .then((body) => (body ? promotion.signIn(body) : { status: 400, body: { error: { code: 'BAD_REQUEST', message: 'Send the email and password as JSON' } } }))
        .then((out) => json(out.status, out.body))
        .catch(() => json(500, { error: { code: 'INTERNAL', message: 'The sign-in could not be checked' } }));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: { code: 'STANDBY_MODE', message: 'This server is a standby; it accepts no changes' } });

    if (pathname === '/health' || pathname === '/health/live' || pathname === '/health/ready' || pathname === '/healthz') {
      // "Ready" means this process is serving. Whether the copy is current is
      // on the status page and in the report to the main server: a deploy must
      // not fail because the main server is briefly unreachable.
      return json(200, { status: pathname === '/health/ready' ? 'ready' : 'ok', mode: 'standby' });
    }
    if (pathname === '/api/v1/standby/status') {
      const promotionStatus = promotion ? promotion.status() : null;
      const token = /^Bearer (.+)$/.exec(String(req.headers.authorization || ''))?.[1];
      if (promotion?.signedIn?.(token)) return json(200, { data: { ...getState(), signed_in: true, promotion: promotionStatus } });
      return json(200, { data: publicState(getState(), promotionStatus) });
    }
    const asset = STATIC[pathname];
    if (asset) return send(200, asset[1], fs.readFileSync(path.join(PUBLIC_DIR, asset[0])));
    if (pathname.startsWith('/api/')) return json(503, { error: { code: 'STANDBY_MODE', message: 'This server is a standby of another server and does not serve the application' } });
    // Any other address a browser asks for shows the status page.
    return send(200, STATIC['/'][1], fs.readFileSync(path.join(PUBLIC_DIR, 'index.html')));
  });
}

async function start({ env = process.env, logger = require('../utils/logger').child({ service: 'standby' }) } = {}) {
  const settings = readSettings(env);
  // A new connection each round, not a pool: the right to read the replication
  // state is granted after this program starts, and a connection keeps the
  // rights it had when it was opened.
  const query = async (sql, params) => {
    const { name: _name, ...account } = settings.database;
    const connection = await mysql.createConnection({ ...account, connectTimeout: 10000 });
    try {
      return await connection.query(sql, params);
    } finally {
      connection.destroy();
    }
  };

  let state = { following: false, configured: false, main_url: settings.mainUrl, checked_at: null, version: buildIdentity.build() };
  let backup = {};
  let files = {};
  let keys = {};
  const round = async () => {
    const next = await reportOnce({ settings, query, backup, files, keys });
    // A copy that is being set up, or a switch-over in progress, is not the
    // moment to restart this program.
    const update = next.configured && !promotion.status().requested
      ? requestUpdateIfBehind({
        ownVersion: buildIdentity.build(), mainVersion: next.main_version,
        ownChannel: buildIdentity.channel(), mainChannel: next.main_channel,
      })
      : { behind: false, requested_at: null };
    state = { ...next, update };
  };
  let copyingFiles = false;
  const filesRound = async () => {
    if (copyingFiles) return;
    copyingFiles = true;
    try {
      keys = await syncKeys({ mainUrl: settings.mainUrl, token: settings.token, previous: keys });
      if (keys.wireguard_keys_error) logger.warn({ reason: keys.wireguard_keys_error }, 'The WireGuard keys could not be copied from the main server');
      files = await syncFiles({ mainUrl: settings.mainUrl, token: settings.token, previous: files });
      if (files.last_files_error) logger.warn({ reason: files.last_files_error }, 'The uploaded files could not be copied from the main server');
    } finally {
      copyingFiles = false;
    }
  };
  // Only a copy that has been set up is worth backing up: before the first
  // copy the database is empty.
  let backingUp = false;
  const backupRound = async () => {
    if (backingUp || !state.configured) return;
    backingUp = true;
    try {
      backup = await backupIfDue({ database: settings.database, logger });
    } finally {
      backingUp = false;
    }
  };

  const link = createLinkListener({ mainUrl: settings.mainUrl, token: settings.token, logger });
  await new Promise((resolve, reject) => { link.once('error', reject); link.listen(settings.linkPort, '0.0.0.0', resolve); });
  const promotion = createPromotion({ query, database: settings.database.name, env });
  const web = createHttpServer(() => state, promotion);
  await new Promise((resolve, reject) => { web.once('error', reject); web.listen(settings.port, resolve); });
  logger.info({ port: settings.port, linkPort: settings.linkPort, main: settings.mainUrl, version: product.version }, 'Standby server listening');

  await round();
  const timer = setInterval(() => { round().catch(() => {}); }, REPORT_MS);
  const firstBackup = setTimeout(() => { backupRound().catch(() => {}); }, 60 * 1000);
  const firstFiles = setTimeout(() => { filesRound().catch(() => {}); }, 20 * 1000);
  const filesTimer = setInterval(() => { filesRound().catch(() => {}); }, FILES_SYNC_MS);
  const backupTimer = setInterval(() => { backupRound().catch(() => {}); }, BACKUP_CHECK_MS);

  const stop = async () => {
    clearInterval(timer);
    clearInterval(backupTimer);
    clearTimeout(firstBackup);
    clearTimeout(firstFiles);
    clearInterval(filesTimer);
    await Promise.all([
      new Promise((resolve) => web.close(resolve)),
      new Promise((resolve) => link.close(resolve)),
    ]);
  };
  const shutdown = () => { stop().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  return { stop, settings, getState: () => state };
}

module.exports = { start, readSettings, reportOnce, createHttpServer, REPORT_MS, publicState, CURRENT_WITHIN_SECONDS };
