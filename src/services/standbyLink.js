// =============================================================================
// VigaBSS — the link a standby server follows this one through
// =============================================================================
// A standby copies the database by connecting to it, and the database is not
// reachable from outside this server on purpose. Rather than open its port,
// the standby connects here, over the HTTPS the installation already serves:
// one WebSocket at /ws/standby is one connection to the database, bytes passed
// through unchanged.
//
// What makes that safe:
//   * the upgrade is refused without the link token of a paired standby;
//   * the destination is this installation's own database, from configuration.
//     Nothing the standby sends chooses where a link goes;
//   * the database still asks for its own sign-in on every connection;
//   * revoking the standby closes its links, and each link re-checks its token
//     every RECHECK_MS in case the revoke happened on another app instance.
// =============================================================================

const net = require('net');
const { WebSocketServer, createWebSocketStream } = require('ws');
const logger = require('../utils/logger').child({ service: 'standbyLink' });
const { registerWebSocketRoute } = require('./websocketUpgradeRouter');
const standbyService = require('./standbyService');

const STANDBY_WS_PATH = '/ws/standby';
/** A copy needs one connection to follow and a few to make its first copy. */
const MAX_LINKS_PER_STANDBY = 8;
const RECHECK_MS = 60 * 1000;
const CONNECT_TIMEOUT_MS = 10 * 1000;

function bearer(req) {
  const header = req.headers.authorization || '';
  const match = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header);
  return match ? match[1] : null;
}

function refuse(socket, status, reason) {
  if (socket.destroyed) return;
  socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

class StandbyLinkServer {
  constructor() {
    this._wss = null;
    this._unregister = null;
    /** @type {Map<number, Set<import('ws').WebSocket>>} */
    this._links = new Map();
    this._target = null;
  }

  /**
   * @param {import('http').Server} httpServer
   * @param {{host: string, port: number}} [target] the database; defaults to configuration
   */
  attach(httpServer, target) {
    if (this._wss) throw new Error('StandbyLinkServer already attached');
    this._target = target || {
      host: process.env.DB_HOST || '127.0.0.1',
      port: parseInt(process.env.DB_PORT || '3306', 10),
    };
    this._wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024, perMessageDeflate: false });
    this._wss.on('error', (err) => logger.error({ err }, 'Standby link server error'));
    this._unregister = registerWebSocketRoute(httpServer, STANDBY_WS_PATH, (req, socket, head) => {
      this._onUpgrade(req, socket, head).catch((err) => {
        logger.warn({ err }, 'Standby link upgrade failed');
        refuse(socket, 500, 'Internal Server Error');
      });
    });
  }

  async _onUpgrade(req, socket, head) {
    const token = bearer(req);
    const standby = token ? await standbyService.authenticateLink(token) : null;
    if (!standby) return refuse(socket, 401, 'Unauthorized');
    const open = this._links.get(standby.id);
    if (open && open.size >= MAX_LINKS_PER_STANDBY) return refuse(socket, 429, 'Too Many Requests');
    if (!this._wss) return refuse(socket, 503, 'Service Unavailable');
    this._wss.handleUpgrade(req, socket, head, (ws) => this._serve(ws, standby, token));
    return undefined;
  }

  _serve(ws, standby, token) {
    let links = this._links.get(standby.id);
    if (!links) { links = new Set(); this._links.set(standby.id, links); }
    links.add(ws);

    const upstream = net.connect({ host: this._target.host, port: this._target.port });
    upstream.setNoDelay(true);
    upstream.setTimeout(CONNECT_TIMEOUT_MS, () => upstream.destroy(new Error('database connect timed out')));
    upstream.once('connect', () => upstream.setTimeout(0));
    const stream = createWebSocketStream(ws);

    const recheck = setInterval(() => {
      standbyService.authenticateLink(token)
        .then((still) => { if (!still || still.id !== standby.id) ws.close(1008, 'revoked'); })
        .catch(() => {});
    }, RECHECK_MS);
    recheck.unref?.();

    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(recheck);
      links.delete(ws);
      if (links.size === 0) this._links.delete(standby.id);
      upstream.destroy();
      stream.destroy();
      if (ws.readyState === ws.OPEN) ws.close(1000);
    };
    stream.on('error', close);
    upstream.on('error', (err) => {
      logger.warn({ err: err.message, standbyId: standby.id }, 'Standby link lost its database connection');
      close();
    });
    stream.on('close', close);
    upstream.on('close', close);
    ws.on('close', close);
    stream.pipe(upstream);
    upstream.pipe(stream);
  }

  /** Close every open link of one standby (it was revoked). */
  closeLinksOf(standbyId) {
    const links = this._links.get(standbyId);
    if (!links) return;
    for (const ws of [...links]) ws.close(1008, 'revoked');
  }

  openLinks(standbyId) {
    return this._links.get(standbyId)?.size || 0;
  }

  close() {
    return new Promise((resolve) => {
      this._unregister?.();
      this._unregister = null;
      for (const links of this._links.values()) for (const ws of [...links]) ws.terminate();
      this._links.clear();
      if (!this._wss) return resolve();
      const wss = this._wss;
      this._wss = null;
      return wss.close(() => resolve());
    });
  }
}

const standbyLinkServer = new StandbyLinkServer();

module.exports = {
  standbyLinkServer,
  StandbyLinkServer,
  closeLinksOf: (id) => standbyLinkServer.closeLinksOf(id),
  STANDBY_WS_PATH,
  MAX_LINKS_PER_STANDBY,
};
