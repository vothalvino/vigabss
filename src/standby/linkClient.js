// =============================================================================
// VigaBSS standby — the local end of the link to the main server
// =============================================================================
// The standby's database follows the main one by connecting to it, and the
// main database is reachable only through the main server's HTTPS address
// (see services/standbyLink.js there). This listens on a local port; every
// connection made to it is carried to the main server as one WebSocket, bytes
// unchanged. The standby's database is told that this port is its source.
//
// The main server's certificate is verified as for any HTTPS request, and the
// link token goes in the Authorization header, never in the URL.
// =============================================================================

const net = require('net');
const WebSocket = require('ws');

const LINK_PATH = '/ws/standby';

/** https://main.example → wss://main.example/ws/standby */
function linkUrl(mainUrl) {
  const url = new URL(mainUrl);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('The main server address must start with https://');
  }
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = LINK_PATH;
  url.search = '';
  url.hash = '';
  return url.toString();
}

/**
 * @param {{mainUrl: string, token: string, logger?: object}} options
 * @returns {import('net').Server} not yet listening
 */
function createLinkListener({ mainUrl, token, logger }) {
  const target = linkUrl(mainUrl);
  const server = net.createServer((socket) => {
    socket.setNoDelay(true);
    const ws = new WebSocket(target, {
      headers: { Authorization: `Bearer ${token}` },
      perMessageDeflate: false,
      handshakeTimeout: 15000,
    });
    const stream = WebSocket.createWebSocketStream(ws);
    let closed = false;
    const close = (reason) => {
      if (closed) return;
      closed = true;
      if (reason) logger?.warn({ reason }, 'Standby link connection ended');
      socket.destroy();
      stream.destroy();
      ws.terminate();
    };
    ws.once('unexpected-response', (_req, res) => close(`the main server answered ${res.statusCode}`));
    stream.on('error', (err) => close(err.message));
    socket.on('error', (err) => close(err.message));
    stream.on('close', () => close());
    socket.on('close', () => close());
    socket.pipe(stream);
    stream.pipe(socket);
  });
  server.on('error', (err) => logger?.error({ err: err.message }, 'Standby link listener error'));
  return server;
}

module.exports = { createLinkListener, linkUrl, LINK_PATH };
