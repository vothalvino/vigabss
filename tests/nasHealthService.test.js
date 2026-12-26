// =============================================================================
// VigaBSS 5.0 — NAS Health Service Tests
// =============================================================================
// Tests RADIUS Status-Server probing (RFC 5997) and batch health check logic.
// Mocks dgram to avoid real UDP traffic.
// =============================================================================

jest.mock('dgram');
jest.mock('net', () => ({ ...jest.requireActual('net'), createConnection: jest.fn() }));
jest.mock('../src/services/wireguardServerService', () => ({ lastNasHandshake: jest.fn() }));
jest.mock('../src/config/database', () => ({
  query: jest.fn(),
}));

// eventBus is optional in nasHealthService; mock it so require() doesn't fail
jest.mock('../src/services/eventBus', () => ({
  emit: jest.fn(),
}), { virtual: true });

const crypto = require('crypto');
const { EventEmitter } = require('events');
const dgram = require('dgram');
const net = require('net');
const wireguard = require('../src/services/wireguardServerService');
const db = require('../src/config/database');
const { probeNas, runHealthChecks } = require('../src/services/nasHealthService');

// ---------------------------------------------------------------------------
// Shared mock socket factory
// ---------------------------------------------------------------------------

/**
 * Build a mock dgram socket that immediately delivers a RADIUS response buffer
 * to any registered 'message' handler (via process.nextTick).
 */
function makeMockSocket(respond) {
  const handlers = {};
  const socket = {
    on: jest.fn((event, cb) => { handlers[event] = cb; }),
    // The reply is built from the request actually sent, so it can echo the
    // identifier and carry a correct Response Authenticator (NET-32).
    send: jest.fn((packet, port, address) => {
      if (!respond) return;
      const replies = [].concat(respond(packet, port, address));
      for (const { msg, rinfo } of replies) process.nextTick(() => handlers.message?.(msg, rinfo));
    }),
    close: jest.fn(),
  };
  return socket;
}

// An authenticated reply: MD5(code|id|length|request auth (zeros)|attrs|secret).
function signedReply(code, request, secret, { identifier = request[1], tamper = false } = {}) {
  const msg = Buffer.alloc(20);
  msg[0] = code;
  msg[1] = identifier;
  msg.writeUInt16BE(20, 2);
  const auth = crypto.createHash('md5')
    .update(msg.subarray(0, 4)).update(Buffer.alloc(16, 0)).update(Buffer.from(secret)).digest();
  auth.copy(msg, 4);
  if (tamper) msg[4] ^= 0xff;
  return msg;
}

const replyFrom = (code, { secret = 'testing', rinfo, ...opts } = {}) => (packet, port, address) => ({
  msg: signedReply(code, packet, secret, opts),
  rinfo: rinfo || { address, port },
});

describe('nasHealthService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  // ---------------------------------------------------------------------------
  // probeNas
  // ---------------------------------------------------------------------------
  describe('probeNas()', () => {
    test('returns up=true when NAS responds with Access-Accept (code 2)', async () => {
      // buf[0] = 2 (Access-Accept), followed by 3 padding bytes
      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(2)));

      const result = await probeNas({
        id: 1,
        ip_address: '10.0.0.1',
        coa_port: 3799,
        secret: 'testing',
      });

      expect(result.up).toBe(true);
      expect(result.responseCode).toBe(2);
      expect(typeof result.responseMs).toBe('number');
    });

    test('returns up=true when NAS responds with Access-Reject (code 3)', async () => {
      // code 3 = Access-Reject — also means the NAS is reachable
      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(3)));

      const result = await probeNas({
        id: 2,
        ip_address: '10.0.0.2',
        coa_port: 3799,
        secret: 'testing',
      });

      expect(result.up).toBe(true);
      expect(result.responseCode).toBe(3);
    });

    test('returns up=false when NAS secret is not configured', async () => {
      const result = await probeNas({
        id: 3,
        ip_address: '10.0.0.3',
        coa_port: 3799,
        secret: '',
      });

      expect(result.up).toBe(false);
      expect(result.responseCode).toBeNull();
    });

    test('returns up=false when NAS secret is null', async () => {
      const result = await probeNas({
        id: 4,
        ip_address: '10.0.0.4',
        coa_port: null,
        secret: null,
      });

      expect(result.up).toBe(false);
    });

    test('returns up=false on socket error', async () => {
      const handlers = {};
      const socket = {
        on: jest.fn((event, cb) => {
          handlers[event] = cb;
          if (event === 'error') {
            process.nextTick(() => cb(new Error('ECONNREFUSED')));
          }
        }),
        send: jest.fn(),
        close: jest.fn(),
      };
      dgram.createSocket.mockReturnValue(socket);

      const result = await probeNas({
        id: 5,
        ip_address: '10.0.0.5',
        coa_port: 3799,
        secret: 'testing',
      });

      expect(result.up).toBe(false);
      expect(result.responseCode).toBeNull();
    });

    test('returns up=false when probe times out', async () => {
      jest.useFakeTimers();

      // Socket that never fires the 'message' event
      const socket = {
        on: jest.fn(),
        send: jest.fn(),
        close: jest.fn(),
      };
      dgram.createSocket.mockReturnValue(socket);

      const probePromise = probeNas({
        id: 6,
        ip_address: '10.0.0.6',
        coa_port: 3799,
        secret: 'testing',
      });

      // Advance past the 5-second timeout
      jest.advanceTimersByTime(5001);

      const result = await probePromise;
      expect(result.up).toBe(false);
      expect(result.responseCode).toBeNull();
    });

    test.each([
      ['a reply from another address', { rinfo: { address: '203.0.113.9', port: 3799 } }],
      ['a reply from another port', { rinfo: { address: '10.0.0.8', port: 1812 } }],
      ['a reply with the wrong identifier', { identifier: 999 & 0xff }],
      ['a reply with a forged authenticator', { tamper: true }],
      ['a reply signed with another secret', { secret: 'not-the-secret' }],
    ])('ignores %s and times out down (NET-32)', async (_label, opts) => {
      jest.useFakeTimers();
      const respond = (packet, port, address) => {
        const o = { ...opts };
        if (o.identifier !== undefined) o.identifier = (packet[1] + 1) % 256;
        return replyFrom(2, o)(packet, port, address);
      };
      dgram.createSocket.mockImplementation(() => makeMockSocket(respond));
      const probe = probeNas({ id: 8, ip_address: '10.0.0.8', coa_port: 3799, secret: 'testing' });
      await Promise.resolve();
      jest.advanceTimersByTime(5001);
      const result = await probe;
      expect(result.up).toBe(false);
    });

    test('uses port 3799 as default when coa_port is null', async () => {
      const socket = makeMockSocket(replyFrom(2));
      dgram.createSocket.mockReturnValue(socket);

      await probeNas({
        id: 7,
        ip_address: '10.0.0.7',
        coa_port: null,
        secret: 'testing',
      });

      expect(socket.send).toHaveBeenCalledWith(
        expect.any(Buffer),
        3799,
        '10.0.0.7',
      );
    });
  });

  // ---------------------------------------------------------------------------
  // runHealthChecks
  // ---------------------------------------------------------------------------
  // RouterOS never answers Status-Server, so silence there must not mean down.
  describe('runHealthChecks() — other signs of life', () => {
    const ROUTER = { id: 9, ip_address: '10.0.0.9', coa_port: 3799, api_port: 8728, secret: null, health_status: 'up', organization_id: 1 };

    // A socket that emits one event, or stays silent.
    function tcp(event, payload) {
      net.createConnection.mockImplementation(() => {
        const socket = new EventEmitter();
        socket.destroy = jest.fn();
        process.nextTick(() => socket.emit(event, payload));
        return socket;
      });
    }
    function database({ tunnel = [], sessions = [] } = {}) {
      db.query.mockImplementation(async (sql) => {
        if (sql.includes('FROM nas\n')) return [[ROUTER]];
        if (sql.includes('FROM nas_wg_tunnels')) return [tunnel];
        if (sql.includes('FROM connection_logs')) return [sessions];
        return [{ affectedRows: 1 }];
      });
    }
    const unreachable = Object.assign(new Error('no route'), { code: 'EHOSTUNREACH' });
    const refused = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });

    test.each([
      ['the API port accepts', 'connect', undefined, {}, null, 'up'],
      ['the API port refuses', 'error', refused, {}, null, 'up'],
      ['the tunnel is fresh', 'error', unreachable, { tunnel: [{ id: 1 }] }, 30, 'up'],
      ['the tunnel is stale', 'error', unreachable, { tunnel: [{ id: 1 }] }, 600, 'down'],
      ['it reported a session lately', 'error', unreachable, { sessions: [{ 1: 1 }] }, null, 'up'],
      ['everything is silent', 'error', unreachable, {}, null, 'down'],
    ])('%s', async (_name, event, payload, rows, handshakeAge, expected) => {
      tcp(event, payload);
      database(rows);
      wireguard.lastNasHandshake.mockResolvedValue(handshakeAge === null ? null : new Date(Date.now() - handshakeAge * 1000));
      const result = await runHealthChecks();
      expect(result[expected]).toBe(1);
      const update = db.query.mock.calls.find(([sql]) => sql.startsWith('UPDATE nas SET health_status'));
      expect(update[1]).toEqual([expected, 9]);
    });
  });

  describe('runHealthChecks()', () => {
    test('returns summary with checked=1, up=1, down=0 when NAS responds', async () => {
      db.query
        // 1. SELECT active NAS devices
        .mockResolvedValueOnce([[{
          id: 1,
          ip_address: '10.0.0.1',
          coa_port: 3799,
          secret: 'test',
          health_status: 'unknown',
          organization_id: 1,
        }]])
        // 2. UPDATE nas SET health_status
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      // Simulate Access-Accept response
      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(2, { secret: 'test' })));

      const result = await runHealthChecks();

      expect(result.checked).toBe(1);
      expect(result.up).toBe(1);
      expect(result.down).toBe(0);
    });

    test('returns summary with down=1 when NAS has no secret', async () => {
      db.query
        .mockResolvedValueOnce([[{
          id: 2,
          ip_address: '10.0.0.2',
          coa_port: 3799,
          secret: null,
          health_status: 'up',
          organization_id: 1,
        }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const result = await runHealthChecks();

      expect(result.checked).toBe(1);
      expect(result.down).toBe(1);
      expect(result.up).toBe(0);
    });

    test('returns checked=0 when no active NAS devices exist', async () => {
      db.query.mockResolvedValueOnce([[]]);

      const result = await runHealthChecks();

      expect(result.checked).toBe(0);
      expect(result.up).toBe(0);
      expect(result.down).toBe(0);
      expect(result.transitions).toEqual([]);
    });

    test('records a transition when NAS changes from "up" to "down"', async () => {
      db.query
        .mockResolvedValueOnce([[{
          id: 3,
          ip_address: '10.0.0.3',
          coa_port: 3799,
          secret: null,   // no secret → probe returns down
          health_status: 'up',
          organization_id: 1,
        }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const result = await runHealthChecks();

      expect(result.transitions).toHaveLength(1);
      expect(result.transitions[0]).toEqual({ id: 3, from: 'up', to: 'down' });
    });

    test('records a transition when NAS changes from "down" to "up"', async () => {
      db.query
        .mockResolvedValueOnce([[{
          id: 4,
          ip_address: '10.0.0.4',
          coa_port: 3799,
          secret: 'test',
          health_status: 'down',
          organization_id: 1,
        }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(2, { secret: 'test' })));

      const result = await runHealthChecks();

      expect(result.transitions).toHaveLength(1);
      expect(result.transitions[0]).toEqual({ id: 4, from: 'down', to: 'up' });
    });

    test('does not record a transition when health_status is already up', async () => {
      db.query
        .mockResolvedValueOnce([[{
          id: 5,
          ip_address: '10.0.0.5',
          coa_port: 3799,
          secret: 'test',
          health_status: 'up',
          organization_id: 1,
        }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(2, { secret: 'test' })));

      const result = await runHealthChecks();

      expect(result.transitions).toHaveLength(0);
    });

    test('scopes NAS query to organizationId when provided', async () => {
      db.query.mockResolvedValueOnce([[]]);

      await runHealthChecks(42);

      const [sql, params] = db.query.mock.calls[0];
      expect(sql).toContain('organization_id = ?');
      expect(params).toContain(42);
    });

    test('updates health_status in the nas table after each probe', async () => {
      db.query
        .mockResolvedValueOnce([[{
          id: 6,
          ip_address: '10.0.0.6',
          coa_port: 3799,
          secret: 'test',
          health_status: 'unknown',
          organization_id: 1,
        }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(2, { secret: 'test' })));

      await runHealthChecks();

      // Second query should be the UPDATE
      const [updateSql, updateParams] = db.query.mock.calls[1];
      expect(updateSql).toContain('UPDATE nas SET health_status');
      expect(updateParams[0]).toBe('up');
      expect(updateParams[1]).toBe(6);
    });

    test('handles multiple NAS devices in one run', async () => {
      db.query
        .mockResolvedValueOnce([[
          { id: 10, ip_address: '10.0.0.10', coa_port: 3799, secret: 'test', health_status: 'unknown', organization_id: 1 },
          { id: 11, ip_address: '10.0.0.11', coa_port: 3799, secret: null,   health_status: 'unknown', organization_id: 1 },
        ]])
        // UPDATE for NAS 10
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        // UPDATE for NAS 11
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      // Only the first NAS gets a real socket (NAS 11 has no secret)
      dgram.createSocket.mockImplementation(() => makeMockSocket(replyFrom(2, { secret: 'test' })));

      const result = await runHealthChecks();

      expect(result.checked).toBe(2);
      expect(result.up).toBe(1);
      expect(result.down).toBe(1);
    });
  });
});
