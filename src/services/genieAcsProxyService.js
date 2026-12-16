'use strict';
// =============================================================================
// Routers' TR-069 messages, checked and passed on to GenieACS
// =============================================================================
// POST /acs/cwmp when GenieACS manages the routers. GenieACS itself listens
// only on loopback and asks nobody for a login; this is the one way in:
//
//   1. An Inform (the first message of a session) must carry an
//      organization's router login. The login decides the organization, and
//      the serial number must not belong to another one.
//   2. The router is found or added in cpe_devices, and its queued tasks are
//      handed to GenieACS.
//   3. The message is passed on and the answer returned. The session cookie
//      GenieACS sets identifies the rest of the session.
//   4. When the session ends, the tasks' outcomes are recorded.
// =============================================================================

const http = require('node:http');
const config = require('../config');
const db = require('../config/database');
const CpeDevice = require('../models/CpeDevice');
const acsService = require('./acsService');
const cacheService = require('./cacheService');
const cpeDiagnosticsService = require('./cpeDiagnosticsService');
const cpeInventoryService = require('./cpeInventoryService');
const cpeSessionLogService = require('./cpeSessionLogService');
const cwmpSessionService = require('./cwmpSessionService');
const genie = require('./genieAcsClient');
const loginService = require('./routerAcsLoginService');
const taskService = require('./genieAcsTaskService');
const { parseCwmpEnvelope, CwmpParseError } = require('./cwmpXml');
const logger = require('../utils/logger').child({ service: 'genieAcsProxyService' });

const SESSION_TTL_SECONDS = 300;
const UPSTREAM_TIMEOUT_MS = 25000;
const SETTLE_DELAY_MS = 1500;
const MAX_INFORM_PARAMETERS = 256;

const sessionKey = id => `acs:genie_session:${id}`;
const sessionId = cookies => /(?:^|[;,]\s*)session="?([A-Za-z0-9]{8,64})"?/.exec(cookies || '')?.[1] || null;

const findDevice = async (id, organizationId) => {
  const [[row]] = await db.query('SELECT * FROM cpe_devices WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL', [id, organizationId]);
  return row || null;
};

/**
 * The cpe_devices row of the router that is checking in, added when it is new.
 * @returns {Promise<{cpe?: object, refuse?: number}>}
 */
async function resolveDevice(deviceId, organizationId, ip) {
  const { serialNumber, oui } = deviceId;
  const [known] = await db.query(
    'SELECT * FROM cpe_devices WHERE serial_number = ? AND oui = ? AND deleted_at IS NULL LIMIT 1', [serialNumber, oui]);
  let cpe = known[0];
  if (cpe && cpe.organization_id !== null && Number(cpe.organization_id) !== Number(organizationId)) {
    logger.warn({ cpeDeviceId: cpe.id, organizationId, remoteIp: ip }, 'A router checked in with the login of another organization');
    return { refuse: 403 };
  }
  if (!cpe) {
    // Units received into stock have a serial number but no OUI: nobody reads
    // one off a sticker. A row with a different, known OUI is another vendor's
    // router that happens to share the serial number.
    const [stock] = await db.query(
      `SELECT * FROM cpe_devices
        WHERE serial_number = ? AND oui IS NULL AND organization_id = ? AND deleted_at IS NULL
        ORDER BY (contract_id IS NULL), id LIMIT 1`, [serialNumber, organizationId]);
    cpe = stock[0];
  }
  if (!cpe) {
    if (!acsService.takeAutoRegistration(ip)) return { refuse: 429 };
    cpe = await CpeDevice.create({
      organization_id: organizationId,
      serial_number: serialNumber,
      oui,
      manufacturer: deviceId.manufacturer || null,
      product_class: deviceId.productClass || null,
      status: 'new',
    });
    logger.info({ cpeDeviceId: cpe.id, organizationId }, 'A new router checked in');
  }
  // Fill in what this check-in proves; keep what somebody typed.
  await db.query(
    `UPDATE cpe_devices SET
       organization_id = COALESCE(organization_id, ?), oui = COALESCE(oui, ?), acs_device_id = ?, last_inform_ip = ?,
       manufacturer = COALESCE(manufacturer, ?), product_class = COALESCE(product_class, ?), model_name = COALESCE(model_name, ?)
     WHERE id = ? AND organization_id <=> ?`,
    [organizationId, oui, genie.deviceIdOf(deviceId), ip || null,
      deviceId.manufacturer || null, deviceId.productClass || null, deviceId.productClass || null, cpe.id, cpe.organization_id ?? null]);
  if (cpe.device_id) {
    await db.query(
      `UPDATE devices SET manufacturer = COALESCE(manufacturer, ?), model = COALESCE(model, ?), firmware = COALESCE(?, firmware)
        WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
      [deviceId.manufacturer || null, deviceId.productClass || null, deviceId.swVersion || null, cpe.device_id, organizationId]);
  }
  return { cpe: await findDevice(cpe.id, organizationId) };
}

async function onInform(cpe, messageType, payload, ip) {
  payload.parameters = (payload.parameters || []).slice(0, MAX_INFORM_PARAMETERS);
  if (messageType === 'DiagnosticsComplete') await cpeDiagnosticsService.handleDiagnosticsComplete(cpe, payload);
  else cpeInventoryService.tryAutoLinkSubscriber(cpe).catch(() => {});
  cpeSessionLogService.logSessionEvent({
    orgId: cpe.organization_id, cpeDeviceId: cpe.id, eventType: 'inform', messageType, remoteIp: ip || null,
  }).catch(() => {});
  await cwmpSessionService.handleInform(cpe, payload, cpe.organization_id);
  // First what an interrupted session left unrecorded, then what is waiting.
  await taskService.settle(cpe)
    .then(() => taskService.submitQueued(cpe))
    .catch(err => logger.warn({ err: err.message, cpeDeviceId: cpe.id }, 'Could not hand the router\'s tasks to GenieACS'));
}

/** Pass one message on. Each has its own connection: GenieACS ties a session to one. */
function forward(req, body, ip) {
  const headers = { 'Content-Length': body.length };
  for (const name of ['content-type', 'cookie', 'soapaction', 'user-agent']) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  if (ip) headers.Forwarded = `for="${ip.includes(':') ? `[${ip}]` : ip}";proto=https`;
  return new Promise((resolve, reject) => {
    const upstream = http.request(config.acs.genieCwmpUrl, { method: 'POST', headers, agent: false, timeout: UPSTREAM_TIMEOUT_MS }, (res) => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    upstream.on('timeout', () => upstream.destroy(new Error('timed out')));
    upstream.on('error', reject);
    upstream.end(body);
  });
}

const xml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Put the real address and size in a Download GenieACS is sending. */
async function fillInDownload(cpe, body) {
  const text = body.toString('utf8');
  const name = /<URL>[^<]*(vigabss-download-\d+)<\/URL>/.exec(text)?.[1];
  if (!name) return body;
  const target = await taskService.downloadTarget(cpe, name);
  if (!target) return body;
  return Buffer.from(text
    .replace(/<URL>[^<]*<\/URL>/, () => `<URL>${xml(target.url)}</URL>`)
    .replace(/<FileSize>\d*<\/FileSize>/, `<FileSize>${target.fileSize}</FileSize>`));
}

async function handleCwmpRequest(req, res) {
  const ip = String(req.ip || '').replace(/^::ffff:/, '') || null;
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  try {
    let messageType = 'Empty';
    let payload = {};
    const text = body.toString('utf8');
    if (text.trim()) {
      ({ messageType, payload } = parseCwmpEnvelope(text));
      // GenieACS reads the message with its own parser. An Inform only it
      // would see must not get past the checks below.
      if (/<(?:[\w.-]+:)?Inform[\s>/]/.test(text) && !['Inform', 'DiagnosticsComplete'].includes(messageType)) return res.status(400).send('');
    }

    let cpe;
    const starting = messageType === 'Inform' || messageType === 'DiagnosticsComplete';
    if (starting) {
      const credentials = acsService.parseBasicAuth(req.headers.authorization || '');
      const organizationId = credentials && await loginService.organizationFor(credentials.username, credentials.password);
      if (!organizationId) {
        if (credentials) cpeSessionLogService.logSessionEvent({ eventType: 'auth_failure', remoteIp: ip }).catch(() => {});
        return acsService.challenge(res);
      }
      const { serialNumber, oui } = payload.deviceId;
      if (!serialNumber || serialNumber.length > 64 || !/^[0-9A-Fa-f]{6}$/.test(oui)) return res.status(400).send('');
      const resolved = await resolveDevice(payload.deviceId, organizationId, ip);
      if (resolved.refuse) return res.status(resolved.refuse).send('');
      cpe = resolved.cpe;
      await onInform(cpe, messageType, payload, ip);
    } else {
      const session = await cacheService.get(sessionKey(sessionId(req.headers.cookie)));
      cpe = session && await findDevice(session.cpeDeviceId, session.organizationId);
      // Not in a session: nothing to say to it, and nothing to ask.
      if (!cpe) return messageType === 'Empty' ? res.status(204).send() : acsService.challenge(res);
      if (messageType === 'DownloadResponse') await taskService.onDownloadResponse(cpe, payload);
      if (messageType === 'TransferComplete') await taskService.onTransferComplete(cpe, payload);
      if (messageType === 'Fault') {
        cpeSessionLogService.logSessionEvent({
          orgId: cpe.organization_id, cpeDeviceId: cpe.id, eventType: 'fault', messageType,
          faultCode: payload.faultCode, faultString: payload.faultString, remoteIp: ip,
        }).catch(() => {});
      }
    }

    let answer;
    try {
      answer = await forward(req, body, ip);
    } catch (err) {
      logger.error({ err: err.message, cpeDeviceId: cpe.id }, 'GenieACS did not answer');
      return res.status(503).set('Retry-After', '60').send('');
    }

    const cookie = [].concat(answer.headers['set-cookie'] || []);
    const opened = sessionId(cookie.join(';'));
    const current = opened || sessionId(req.headers.cookie);
    if (current && answer.status === 200) await cacheService.set(sessionKey(current), { cpeDeviceId: cpe.id, organizationId: cpe.organization_id }, SESSION_TTL_SECONDS);
    if (answer.status === 204 || !answer.body.length) {
      setTimeout(() => {
        taskService.settle(cpe).catch(err => logger.warn({ err: err.message, cpeDeviceId: cpe.id }, 'Could not record how the router\'s tasks went'));
      }, SETTLE_DELAY_MS).unref();
    }

    if (cookie.length) res.set('Set-Cookie', cookie);
    for (const name of ['content-type', 'soapserver', 'retry-after']) if (answer.headers[name]) res.set(name, answer.headers[name]);
    return res.status(answer.status).end(await fillInDownload(cpe, answer.body));
  } catch (err) {
    if (err instanceof CwmpParseError) return res.status(400).send('');
    logger.error({ err: err.message }, 'CWMP request error');
    return res.status(500).send('');
  }
}

module.exports = { handleCwmpRequest, resolveDevice, fillInDownload, sessionId };
