// =============================================================================
// VigaBSS 5.0 — SNMP Poller Service Unit Tests
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
}));

jest.mock('../src/utils/encryption', () => ({
  decrypt: jest.fn(v => v),  // identity by default (no ENCRYPTION_KEY in tests)
}));

jest.mock('net-snmp', () => ({
  Version1: 0,
  Version2c: 1,
  Version3: 3,
  ObjectType: { OctetString: 4, Counter64: 70 },
  SecurityLevel: { noAuthNoPriv: 1, authNoPriv: 2, authPriv: 3 },
  AuthProtocols:  { none: 1, md5: 2, sha: 3, sha224: 4, sha256: 5, sha384: 6, sha512: 7 },
  PrivProtocols:  { none: 1, des: 2, aes: 4, aes256b: 6, aes256r: 8 },
  createSession:   jest.fn(),
  createV3Session: jest.fn(),
  isVarbindError:  jest.fn(),
}));

jest.mock('../src/utils/logger', () => {
  const mock = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    child: jest.fn(() => mock),
  };
  return mock;
});

const db = require('../src/config/database');
const snmp = require('net-snmp');
const { decrypt } = require('../src/utils/encryption');
const logger = require('../src/utils/logger');
const snmpPoller = require('../src/services/snmpPoller');

describe('snmpPoller', () => {
  let mockSession;

  beforeEach(() => {
    jest.clearAllMocks();
    // clearAllMocks does NOT drain a mockResolvedValueOnce queue — it only
    // clears calls/results. Every test here wires db.query as an ordered
    // once-chain, so a single unconsumed entry (which happens whenever a code
    // path issues fewer queries than the test queued) is inherited by the NEXT
    // test, which then reads someone else's row as its device list and sees
    // polled: 0. That is the shape of the flake this file had: ~2 full-suite
    // runs in 10, never reproducible when the file ran alone, because whether
    // the queue drains depends on async timing under parallel load.
    // mockReset drops the queue as well as the calls.
    db.query.mockReset();
    mockSession = {
      get: jest.fn(),
      subtree: jest.fn(),
      close: jest.fn(),
    };
    snmp.createSession.mockReturnValue(mockSession);
    snmp.createV3Session.mockReturnValue(mockSession);
    snmp.isVarbindError.mockReturnValue(false);
  });

  // =========================================================================
  // poll
  // =========================================================================
  describe('poll()', () => {
    test('returns counts when no devices are SNMP-enabled', async () => {
      db.query.mockResolvedValueOnce([[]]);

      const result = await snmpPoller.poll();
      expect(result).toEqual({ polled: 0, errors: 0, total: 0 });
    });

    test('polls devices and returns success counts', async () => {
      const device = {
        id: 1, ip_address: '192.168.1.1', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 10,
      };
      db.query
        .mockResolvedValueOnce([[device]])  // devices list
        .mockResolvedValueOnce([[{           // profile OIDs
          id: 1, oid: '1.3.6.1.2.1.1.3', metric_column: 'cpu_usage',
          label: 'CPU', oid_type: 'gauge', is_per_interface: false,
        }]])
        .mockResolvedValueOnce([])           // INSERT metric row
        // deviceStatusService.recordPollResult(1, true):
        .mockResolvedValueOnce([{ affectedRows: 0 }]) // flip-to-online UPDATE (already online, no match)
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // quiet bookkeeping UPDATE (last_polled_at/status)

      mockSession.get.mockImplementation((oids, cb) => {
        cb(null, [{ oid: '1.3.6.1.2.1.1.3', value: 55 }]);
      });

      const result = await snmpPoller.poll();
      expect(result.polled).toBe(1);
      expect(result.errors).toBe(0);
      expect(mockSession.close).toHaveBeenCalled();
    });

    test('counts errors when device polling fails', async () => {
      const device = {
        id: 2, ip_address: '10.0.0.1', snmp_community: 'private',
        snmp_version: 'v1', snmp_port: 161, snmp_profile_id: 5,
      };
      db.query
        .mockResolvedValueOnce([[device]])
        .mockResolvedValueOnce([[{
          id: 1, oid: '1.3.6.1.2.1.1.3', metric_column: 'cpu_usage',
          label: 'CPU', oid_type: 'gauge', is_per_interface: false,
        }]])
        // deviceStatusService.recordPollResult(2, false, ...):
        .mockResolvedValueOnce([{ affectedRows: 1 }]) // increment UPDATE (last_poll_error/consecutive_poll_failures)
        .mockResolvedValueOnce([{ affectedRows: 0 }]); // flip-to-offline UPDATE (below threshold, no match)

      mockSession.get.mockImplementation((oids, cb) => {
        cb(new Error('SNMP timeout'));
      });

      const result = await snmpPoller.poll();
      expect(result.errors).toBe(1);
      expect(result.polled).toBe(0);
    });
  });

  describe('poll() — a device that does not answer', () => {
    // Devices used to be polled in batches of SNMP_POLL_CONCURRENCY, and a
    // batch ended only when its slowest device did. One device that never
    // answered held up the nine beside it, and every batch behind them, for
    // its whole timeout: thirty such devices stretched a cycle to five minutes.
    test('does not hold up the devices beside it or queued behind it', async () => {
      const devices = Array.from({ length: 13 }, (_, i) => ({
        id: i + 1, ip_address: `10.0.0.${i + 1}`, snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 10,
      }));
      const SILENT_IP = '10.0.0.1';
      let silentCallback;

      db.query.mockImplementation(async (sql) => {
        if (/FROM devices d/.test(sql)) return [devices];
        if (/FROM snmp_profile_oids/.test(sql)) {
          return [[{ id: 1, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', is_per_interface: false }]];
        }
        return [{ affectedRows: 1 }]; // metric INSERT and device status UPDATEs
      });
      const answered = [];
      snmp.createSession.mockImplementation(ip => ({
        get: (oids, cb) => {
          if (ip === SILENT_IP) { silentCallback = cb; return; }
          answered.push(ip);
          cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 100 }]);
        },
        subtree: jest.fn(),
        close: jest.fn(),
      }));

      const cycle = snmpPoller.poll();
      for (let i = 0; i < 50; i += 1) await new Promise(resolve => setImmediate(resolve));

      // The silent device is still waiting, and all twelve others are done —
      // including the three that would have sat in the next batch.
      expect(silentCallback).toBeInstanceOf(Function);
      expect(answered).toHaveLength(12);
      expect(answered).toEqual(expect.arrayContaining(['10.0.0.11', '10.0.0.12', '10.0.0.13']));
      const statusUpdates = db.query.mock.calls.filter(([sql]) => /UPDATE devices/.test(sql));
      expect(statusUpdates.length).toBeGreaterThanOrEqual(12);

      silentCallback(new Error('Request timed out'));
      expect(await cycle).toEqual({ polled: 12, errors: 1, total: 13 });
    });
  });

  // =========================================================================
  // pollDevice
  // =========================================================================
  describe('pollDevice()', () => {
    test('skips device with no active OIDs', async () => {
      db.query.mockResolvedValueOnce([[]]);

      const device = { id: 1, ip_address: '10.0.0.1', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 1 };
      await snmpPoller.pollDevice(device);

      expect(snmp.createSession).not.toHaveBeenCalled();
      expect(snmp.createV3Session).not.toHaveBeenCalled();
    });

    test('handles per-interface OIDs via subtree walk', async () => {
      const device = {
        id: 3, ip_address: '10.0.0.2', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 2,
      };
      db.query
        .mockResolvedValueOnce([[{
          id: 1, oid: '1.3.6.1.2.1.2.2.1.10', metric_column: 'if_in_octets',
          label: 'In Octets', oid_type: 'counter', is_per_interface: true,
        }]])
        .mockResolvedValueOnce([]);  // INSERT metric row

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        feedCb([{ oid: '1.3.6.1.2.1.2.2.1.10.1', value: 12345 }]);
        doneCb(null);
      });

      await snmpPoller.pollDevice(device);
      expect(mockSession.subtree).toHaveBeenCalled();
      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeDefined();
      const [insertSql, insertParams] = insertCall;
      // Regression guard: §9.1 wireless cols + uptime must be in the INSERT list
      // (they were previously in VALID_METRIC_COLUMNS but silently dropped).
      expect(insertSql).toContain('noise_floor_dbm');
      expect(insertSql).toContain('uptime_ticks');
      // Placeholder count must match the params array length.
      expect((insertSql.match(/\?/g) || []).length).toBe(insertParams.length);
    });

    test('persists a typed IF-X Counter64 value in the interface row', async () => {
      const device = {
        id: 4, ip_address: '10.0.0.4', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 3,
      };
      db.query
        .mockResolvedValueOnce([[
          {
            id: 1, oid: '1.3.6.1.2.1.31.1.1.1.6', metric_column: 'if_in_octets',
            label: 'ifHCInOctets', oid_type: 'counter64', is_per_interface: true,
            aggregate: false, transform: null,
          },
        ]])
        .mockResolvedValueOnce([]);

      mockSession.subtree.mockImplementation((_oid, feedCb, doneCb) => {
        feedCb([{
          oid: '1.3.6.1.2.1.31.1.1.1.6.7',
          type: snmp.ObjectType.Counter64,
          value: Buffer.from('0000000123456789', 'hex'),
        }]);
        doneCb(null);
      });

      await snmpPoller.pollDevice(device);

      const insertCall = db.query.mock.calls.find(([sql]) =>
        typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeDefined();
      const [, params] = insertCall;
      expect(params[0]).toBe(4);
      expect(params[1]).toBe('7');
      expect(params[2]).toBe(0x123456789);
    });
  });

  // =========================================================================
  // pollDevice() — metric sanitation, ingest/reachability decoupling,
  // and honest reachability (migration 398)
  // =========================================================================
  describe('pollDevice() — sanitation & reachability (migration 398)', () => {
    test('nulls an out-of-range aggregate value but still inserts the row with the other valid (walked) columns; poll succeeds', async () => {
      // Post-migration-401 shape: both cpu_usage (hrProcessorLoad) and
      // memory_usage (hrStorageTable ratio) are is_per_interface=TRUE and
      // route through subtree walks, not session.get().
      const device = {
        id: 20, ip_address: '10.0.1.1', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 1,
      };
      db.query
        .mockResolvedValueOnce([[
          { id: 1, oid: '1.3.6.1.2.1.25.3.3.1.2', metric_column: 'cpu_usage', label: 'CPU', oid_type: 'gauge', is_per_interface: true, aggregate: true, transform: null },
          { id: 2, oid: '1.3.6.1.2.1.25.2.3.1.6', metric_column: 'memory_usage', label: 'Mem', oid_type: 'gauge', is_per_interface: true, aggregate: false, transform: null },
        ]])
        .mockResolvedValueOnce([]); // INSERT metric row

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        if (oid === '1.3.6.1.2.1.25.3.3.1.2') {
          // A misbehaving agent reporting a huge hrProcessorLoad value —
          // averaging still leaves it out of the SMALLINT cpu_usage range;
          // must be nulled, never overflow the column and abort the poll
          // (migration 398's fix, still true post-401's walk-based path).
          feedCb([{ oid: '1.3.6.1.2.1.25.3.3.1.2.1', value: 999999 }]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.2') { // hrStorageType
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.2.1', value: '1.3.6.1.2.1.25.2.1.2' }]); // hrStorageRam
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.6') { // hrStorageUsed
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.6.1', value: 300924 }]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.5') { // hrStorageSize
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.5.1', value: 1048576 }]);
        }
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeDefined();
      const [, params] = insertCall;
      // Param order: deviceId, interfaceId, if_in_octets, if_out_octets,
      // if_in_errors, if_out_errors, cpu_usage(6), memory_usage(7), ...
      expect(params[6]).toBeNull();
      expect(params[7]).toBeCloseTo(28.7, 1); // 300924/1048576*100, RAM row only

      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ column: 'cpu_usage', value: 999999 }),
        expect.stringContaining('out of range'),
      );
    });

    test('a scalar metric ingest (DB) failure does not abort per-interface polling and does not fail the poll', async () => {
      const device = {
        id: 21, ip_address: '10.0.1.2', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 2,
      };
      db.query
        .mockResolvedValueOnce([[
          { id: 1, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', label: 'Uptime', oid_type: 'timeticks', is_per_interface: false, transform: null },
          { id: 2, oid: '1.3.6.1.2.1.2.2.1.10', metric_column: 'if_in_octets', label: 'In Octets', oid_type: 'counter', is_per_interface: true, transform: null },
        ]])
        .mockRejectedValueOnce(new Error('DB write failed'))   // scalar INSERT rejects
        .mockResolvedValueOnce([]);                             // per-interface INSERT succeeds

      mockSession.get.mockImplementation((oids, cb) => {
        cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 12345 }]);
      });
      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        feedCb([{ oid: '1.3.6.1.2.1.2.2.1.10.1', value: 999 }]);
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      expect(mockSession.subtree).toHaveBeenCalled(); // pollInterfaces still ran
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: 21 }),
        expect.stringContaining('scalar metric ingest failed'),
      );
    });

    test('a per-interface-only profile with every subtree walk failing is reported unreachable', async () => {
      const device = {
        id: 22, ip_address: '10.0.1.3', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 3,
      };
      db.query.mockResolvedValueOnce([[
        { id: 1, oid: '1.3.6.1.2.1.2.2.1.10', metric_column: 'if_in_octets', label: 'In Octets', oid_type: 'counter', is_per_interface: true, transform: null },
      ]]);

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        doneCb(new Error('timeout'));
      });

      await expect(snmpPoller.pollDevice(device)).rejects.toThrow(/unreachable/);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: 22 }),
        expect.stringContaining('subtree walk failed'),
      );
    });

    test('a per-interface-only profile with a successful walk succeeds and inserts rows', async () => {
      const device = {
        id: 23, ip_address: '10.0.1.4', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 4,
      };
      db.query
        .mockResolvedValueOnce([[
          { id: 1, oid: '1.3.6.1.2.1.2.2.1.10', metric_column: 'if_in_octets', label: 'In Octets', oid_type: 'counter', is_per_interface: true, transform: null },
        ]])
        .mockResolvedValueOnce([]);

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        feedCb([{ oid: '1.3.6.1.2.1.2.2.1.10.7', value: 555 }]);
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();
      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeDefined();
    });

    test('a scalar varbind value of 0 (e.g. sysUpTime right after reboot) counts as reachable, not unreachable', async () => {
      const device = {
        id: 24, ip_address: '10.0.1.5', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 5,
      };
      db.query
        .mockResolvedValueOnce([[
          { id: 1, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', label: 'Uptime', oid_type: 'timeticks', is_per_interface: false, transform: null },
        ]])
        .mockResolvedValueOnce([]);

      mockSession.get.mockImplementation((oids, cb) => {
        cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 0 }]);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeDefined();
      const [, params] = insertCall;
      expect(params[params.length - 1]).toBe(0); // uptime_ticks is the last bound column
    });

    test('a profile whose OIDs all map to unrecognized metric_columns is a config issue, not a device failure — no session created, poll succeeds as a no-op', async () => {
      const device = {
        id: 27, ip_address: '10.0.1.8', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 8,
      };
      db.query.mockResolvedValueOnce([[
        { id: 1, oid: '1.3.6.1.4.1.99999.1.1', metric_column: 'totally_bogus_column', label: 'Bogus', oid_type: 'gauge', is_per_interface: true, transform: null },
      ]]);

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      // Nothing attemptable -> never even opens an SNMP session.
      expect(snmp.createSession).not.toHaveBeenCalled();
      expect(snmp.createV3Session).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: 27, profileId: 8 }),
        expect.stringContaining('no attemptable OIDs'),
      );
    });
  });

  // =========================================================================
  // pollDevice() — multi-core CPU averaging + RAM-matched memory percentage
  // (migration 401)
  // =========================================================================
  describe('pollDevice() — aggregate CPU averaging & hrStorageTable memory ratio (migration 401)', () => {
    function mockCpuAndMemoryOids() {
      return [[
        { id: 1, oid: '1.3.6.1.2.1.25.3.3.1.2', metric_column: 'cpu_usage', label: 'CPU', oid_type: 'gauge', is_per_interface: true, aggregate: true, transform: null },
        { id: 2, oid: '1.3.6.1.2.1.25.2.3.1.6', metric_column: 'memory_usage', label: 'Mem', oid_type: 'gauge', is_per_interface: true, aggregate: false, transform: null },
      ]];
    }

    test('averages a multi-core hrProcessorLoad walk into one device-level cpu_usage value', async () => {
      const device = { id: 30, ip_address: '10.0.2.1', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 10 };
      db.query
        .mockResolvedValueOnce([[
          { id: 1, oid: '1.3.6.1.2.1.25.3.3.1.2', metric_column: 'cpu_usage', label: 'CPU', oid_type: 'gauge', is_per_interface: true, aggregate: true, transform: null },
        ]])
        .mockResolvedValueOnce([]); // INSERT metric row

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        feedCb([
          { oid: '1.3.6.1.2.1.25.3.3.1.2.1', value: 10 },
          { oid: '1.3.6.1.2.1.25.3.3.1.2.2', value: 20 },
          { oid: '1.3.6.1.2.1.25.3.3.1.2.3', value: 90 },
        ]);
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      const [, params] = insertCall;
      expect(params[6]).toBe(40); // (10+20+90)/3
    });

    test('hrStorageTable: correlates type/used/size by trailing index and uses ONLY the RAM row, ignoring a disk row', async () => {
      const device = { id: 31, ip_address: '10.0.2.2', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 11 };
      db.query
        .mockResolvedValueOnce([[
          { id: 2, oid: '1.3.6.1.2.1.25.2.3.1.6', metric_column: 'memory_usage', label: 'Mem', oid_type: 'gauge', is_per_interface: true, aggregate: false, transform: null },
        ]])
        .mockResolvedValueOnce([]); // INSERT metric row

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        if (oid === '1.3.6.1.2.1.25.2.3.1.2') { // hrStorageType
          feedCb([
            { oid: '1.3.6.1.2.1.25.2.3.1.2.1', value: '1.3.6.1.2.1.25.2.1.4' }, // hrStorageFixedDisk — index 1
            { oid: '1.3.6.1.2.1.25.2.3.1.2.2', value: '1.3.6.1.2.1.25.2.1.2' }, // hrStorageRam — index 2
          ]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.6') { // hrStorageUsed
          feedCb([
            { oid: '1.3.6.1.2.1.25.2.3.1.6.1', value: 900000000 }, // disk — must be ignored
            { oid: '1.3.6.1.2.1.25.2.3.1.6.2', value: 300924 },     // RAM
          ]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.5') { // hrStorageSize
          feedCb([
            { oid: '1.3.6.1.2.1.25.2.3.1.5.1', value: 2000000000 }, // disk — must be ignored
            { oid: '1.3.6.1.2.1.25.2.3.1.5.2', value: 1048576 },     // RAM
          ]);
        }
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      const [, params] = insertCall;
      expect(params[7]).toBeCloseTo(28.7, 1); // 300924/1048576*100 — RAM row only
    });

    test('a zero-row walk for both aggregate cpu_usage and memory_usage folds null but still counts as reachable', async () => {
      const device = { id: 32, ip_address: '10.0.2.3', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 12 };
      db.query.mockResolvedValueOnce(mockCpuAndMemoryOids()); // no INSERT expected — scalarRow ends up empty

      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        // Every walk (cpu + all three hrStorageTable OIDs) completes with zero rows.
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeUndefined(); // scalarRow stayed empty — nothing to insert, but no throw
    });

    test('divide-by-zero guard: a zero hrStorageSize at the matched RAM index yields null, not Infinity/NaN', async () => {
      const device = { id: 33, ip_address: '10.0.2.4', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 13 };
      db.query
        .mockResolvedValueOnce([[
          { id: 2, oid: '1.3.6.1.2.1.25.2.3.1.6', metric_column: 'memory_usage', label: 'Mem', oid_type: 'gauge', is_per_interface: true, aggregate: false, transform: null },
          { id: 3, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', label: 'Uptime', oid_type: 'timeticks', is_per_interface: false, transform: null },
        ]])
        .mockResolvedValueOnce([]); // INSERT metric row (uptime_ticks still present)

      mockSession.get.mockImplementation((oids, cb) => {
        cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 500 }]);
      });
      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        if (oid === '1.3.6.1.2.1.25.2.3.1.2') {
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.2.1', value: '1.3.6.1.2.1.25.2.1.2' }]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.6') {
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.6.1', value: 12345 }]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.5') {
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.5.1', value: 0 }]); // zero size at the matched index
        }
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      const [, params] = insertCall;
      expect(params[7]).toBeNull(); // memory_usage
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: 33, used: 12345, size: 0 }),
        expect.stringContaining('zero hrStorageSize'),
      );
    });

    test('no hrStorageRam row found (only a disk row) yields null and logs once, without crashing', async () => {
      const device = { id: 34, ip_address: '10.0.2.5', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 14 };
      db.query
        .mockResolvedValueOnce([[
          { id: 2, oid: '1.3.6.1.2.1.25.2.3.1.6', metric_column: 'memory_usage', label: 'Mem', oid_type: 'gauge', is_per_interface: true, aggregate: false, transform: null },
          { id: 3, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', label: 'Uptime', oid_type: 'timeticks', is_per_interface: false, transform: null },
        ]])
        .mockResolvedValueOnce([]); // INSERT metric row (uptime_ticks still present)

      mockSession.get.mockImplementation((oids, cb) => {
        cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 500 }]);
      });
      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        if (oid === '1.3.6.1.2.1.25.2.3.1.2') {
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.2.1', value: '1.3.6.1.2.1.25.2.1.4' }]); // disk only, no RAM row
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.6') {
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.6.1', value: 900000000 }]);
        } else if (oid === '1.3.6.1.2.1.25.2.3.1.5') {
          feedCb([{ oid: '1.3.6.1.2.1.25.2.3.1.5.1', value: 2000000000 }]);
        }
        doneCb(null);
      });

      await expect(snmpPoller.pollDevice(device)).resolves.toBeUndefined();

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      const [, params] = insertCall;
      expect(params[7]).toBeNull(); // memory_usage
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ deviceId: 34 }),
        expect.stringContaining('no hrStorageRam row found'),
      );
    });
  });

  // =========================================================================
  // poll() — reachability semantics: transport completion, not row/varbind
  // counts (migration 398 review follow-up)
  // =========================================================================
  describe('poll() — reachability (migration 398 review follow-up)', () => {
    test('a scalar GET that resolves with only SNMP error varbinds (noSuchObject) still proves the agent responded — poll SUCCEEDS with no data rows', async () => {
      const device = {
        id: 25, ip_address: '10.0.1.6', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 6,
      };
      db.query
        .mockResolvedValueOnce([[device]]) // devices list
        .mockResolvedValueOnce([[           // profile OIDs — scalar only
          { id: 1, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', label: 'Uptime', oid_type: 'timeticks', is_per_interface: false, transform: null },
        ]])
        // deviceStatusService.recordPollResult(25, true):
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      // Every varbind comes back as an SNMP error (isVarbindError=true) — the
      // GET itself still completed, so the agent is up. This must NOT be
      // treated as unreachable (that was the confirmed review defect).
      snmp.isVarbindError.mockReturnValue(true);
      mockSession.get.mockImplementation((oids, cb) => {
        cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: null }]);
      });

      const result = await snmpPoller.poll();
      expect(result.errors).toBe(0);
      expect(result.polled).toBe(1);

      // No data was extracted (every varbind was an error varbind), so no row.
      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeUndefined();
    });

    test('a per-interface-only profile whose subtree walk resolves with zero varbinds is still reachable — poll SUCCEEDS, recordPollResult(true)', async () => {
      const device = {
        id: 26, ip_address: '10.0.1.7', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 7,
      };
      db.query
        .mockResolvedValueOnce([[device]]) // devices list
        .mockResolvedValueOnce([[           // profile OIDs — per-interface only
          { id: 1, oid: '1.3.6.1.2.1.2.2.1.10', metric_column: 'if_in_octets', label: 'In Octets', oid_type: 'counter', is_per_interface: true, transform: null },
        ]])
        // deviceStatusService.recordPollResult(26, true):
        .mockResolvedValueOnce([{ affectedRows: 0 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      // The walk completes without error but yields nothing — e.g. an AP
      // whose client/radio interface table is legitimately empty overnight.
      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        doneCb(null); // no feedCb invocation at all: zero varbinds
      });

      const result = await snmpPoller.poll();
      expect(result.errors).toBe(0);
      expect(result.polled).toBe(1);

      const insertCall = db.query.mock.calls.find(([sql]) => typeof sql === 'string' && sql.includes('INSERT INTO snmp_metrics'));
      expect(insertCall).toBeUndefined();
    });
  });

  // =========================================================================
  // applyTransform() — snmp_profile_oids.transform expression parser
  // =========================================================================
  describe('pollDevice() — 64-bit traffic counters and RouterOS 7 tables', () => {
    const DEVICE = { id: 40, ip_address: '10.0.3.1', snmp_community: 'public', snmp_version: 'v2c', snmp_port: 161, snmp_profile_id: 3 };
    const IN32 = '1.3.6.1.2.1.2.2.1.10';
    const IN64 = '1.3.6.1.2.1.31.1.1.1.6';
    const HEALTH = '1.3.6.1.4.1.14988.1.1.3';
    const inOctets = { id: 1, oid: IN32, metric_column: 'if_in_octets', oid_type: 'counter', is_per_interface: 1, aggregate: 0, transform: null };

    // tables: { oid: [[index, value], …] | Error }
    function agent(tables, scalars = {}) {
      mockSession.subtree.mockImplementation((oid, feedCb, doneCb) => {
        const rows = tables[oid];
        if (rows instanceof Error) return doneCb(rows);
        if (rows) feedCb(rows.map(([index, value]) => ({ oid: `${oid}.${index}`, value })));
        return doneCb(null);
      });
      mockSession.get.mockImplementation((oids, cb) => cb(null, oids.map(oid => ({ oid, value: scalars[oid] ?? null, missing: !(oid in scalars) }))));
      snmp.isVarbindError.mockImplementation(vb => Boolean(vb.missing));
    }
    async function poll(oids, device = DEVICE) {
      db.query.mockReset();
      db.query.mockResolvedValueOnce([oids]).mockResolvedValue([{}]);
      await snmpPoller.pollDevice(device);
      return db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO snmp_metrics')).map(([sql, params]) => {
        const columns = sql.slice(sql.indexOf('(') + 1, sql.indexOf(')')).split(',').map(c => c.trim());
        return Object.fromEntries(columns.slice(0, params.length).map((c, i) => [c, params[i]]));
      });
    }

    test('reads the 64-bit counter where the profile names the 32-bit one, and keeps the 32-bit one only where there is no other', async () => {
      agent({ [IN32]: [[1, 100], [2, 200]], [IN64]: [[1, 9e12]] });
      const rows = await poll([inOctets]);
      expect(rows.map(r => [r.interface_id, r.if_in_octets])).toEqual([['1', 9e12], ['2', 200]]);
    });

    test('a failed 64-bit walk leaves a gap instead of a 32-bit value', async () => {
      agent({ [IN32]: [[1, 100]], [IN64]: new Error('timeout') });
      await expect(poll([inOctets])).rejects.toThrow('device unreachable');
      expect(mockSession.subtree).not.toHaveBeenCalledWith(IN32, expect.anything(), expect.anything());
    });

    test('an SNMPv1 device keeps its 32-bit counters', async () => {
      agent({ [IN32]: [[1, 100]], [IN64]: [[1, 9e12]] });
      const rows = await poll([inOctets], { ...DEVICE, snmp_version: 'v1' });
      expect(rows[0].if_in_octets).toBe(100);
    });

    const mikrotik = [
      { id: 2, oid: `${HEALTH}.10.0`, metric_column: 'temperature_c', is_per_interface: 0, transform: 'value / 10' },
      { id: 3, oid: `${HEALTH}.8.0`, metric_column: 'voltage_mv', is_per_interface: 0, transform: 'value * 100' },
      { id: 4, oid: `${HEALTH}.17.0`, metric_column: 'fan_speed_rpm', is_per_interface: 0, transform: null },
      { id: 5, oid: '1.3.6.1.4.1.14988.1.1.1.2.1.3', metric_column: 'signal_strength', is_per_interface: 1, aggregate: 1, transform: null },
    ];

    test('MikroTik: the older single values, scaled', async () => {
      agent({ '1.3.6.1.4.1.14988.1.1.1.2.1.3': [['1.2.3.4.5.6.7', -60], ['1.2.3.4.5.8.7', -64]] },
        { [`${HEALTH}.10.0`]: 415, [`${HEALTH}.8.0`]: 241, [`${HEALTH}.17.0`]: 4200 });
      const [row] = await poll(mikrotik);
      expect(row).toMatchObject({ temperature_c: 41.5, voltage_mv: 24100, fan_speed_rpm: 4200, signal_strength: -62 });
    });

    test('MikroTik: RouterOS 7 gives them in its gauge and wifi tables', async () => {
      agent({
        [`${HEALTH}.100.1.3`]: [[13, 47], [14, 52], [15, 240], [16, 3900], [17, 1]],
        [`${HEALTH}.100.1.4`]: [[13, 1], [14, 1], [15, 3], [16, 2], [17, 6]],
        '1.3.6.1.4.1.14988.1.1.21.4.1.6': [['1.2.3.4.5.6.7', -55]],
      });
      const [row] = await poll(mikrotik);
      expect(row).toMatchObject({ temperature_c: 52, voltage_mv: 24000, fan_speed_rpm: 3900, signal_strength: -55 });
    });

    test('a profile without MikroTik entries never walks those tables', async () => {
      agent({ [IN32]: [[1, 1]] });
      await poll([inOctets]);
      expect(mockSession.subtree.mock.calls.map(([oid]) => oid)).toEqual([IN64, IN32]);
    });
  });

  describe('applyTransform()', () => {
    test('applies a division transform', () => {
      expect(snmpPoller.applyTransform(1000, 'value / 10')).toBe(100);
    });

    test('applies a multiplication transform', () => {
      expect(snmpPoller.applyTransform(5, 'value * -1')).toBe(-5);
    });

    test('is whitespace-tolerant', () => {
      expect(snmpPoller.applyTransform(20, '  value/4  ')).toBe(5);
    });

    test('falls back to the raw value and warns on an unrecognized expression', () => {
      expect(snmpPoller.applyTransform(42, 'value + 1')).toBe(42);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ expr: 'value + 1' }),
        expect.stringContaining('unrecognized transform expression'),
      );
    });

    test('never evaluates an injection attempt — falls back to the raw value', () => {
      const malicious = 'value; require("child_process").execSync("id")';
      expect(snmpPoller.applyTransform(7, malicious)).toBe(7);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ expr: malicious }),
        expect.any(String),
      );
    });

    test('rejects a division by zero operand and falls back to the raw value', () => {
      expect(snmpPoller.applyTransform(9, 'value / 0')).toBe(9);
    });

    test('returns null/undefined values unchanged without consulting the expression', () => {
      expect(snmpPoller.applyTransform(null, 'value / 10')).toBeNull();
      expect(snmpPoller.applyTransform(undefined, 'value / 10')).toBeUndefined();
    });

    test('passes through when there is no transform expression', () => {
      expect(snmpPoller.applyTransform(15, null)).toBe(15);
      expect(snmpPoller.applyTransform(15, undefined)).toBe(15);
    });
  });

  // =========================================================================
  // Counter64 decoding — required by IF-MIB ifHCInOctets/ifHCOutOctets
  // =========================================================================
  describe('extractNumericValue() — Counter64 buffers', () => {
    test('decodes an unsigned big-endian Counter64 exactly', () => {
      expect(snmpPoller.extractNumericValue({ type: snmp.ObjectType.Counter64, value: Buffer.from('0000000123456789', 'hex') }))
        .toBe(0x123456789);
    });

    test('keeps the largest exactly representable Counter64', () => {
      expect(snmpPoller.extractNumericValue({ type: snmp.ObjectType.Counter64, value: Buffer.from('001fffffffffffff', 'hex') }))
        .toBe(Number.MAX_SAFE_INTEGER);
    });

    test('rejects a Counter64 that would lose integer precision', () => {
      expect(snmpPoller.extractNumericValue({ type: snmp.ObjectType.Counter64, value: Buffer.from('0020000000000000', 'hex') }))
        .toBeNull();
    });

    test('rejects empty and over-wide buffers', () => {
      expect(snmpPoller.extractNumericValue({ type: snmp.ObjectType.Counter64, value: Buffer.alloc(0) })).toBeNull();
      expect(snmpPoller.extractNumericValue({ type: snmp.ObjectType.Counter64, value: Buffer.alloc(9) })).toBeNull();
    });

    test('does not reinterpret arbitrary OctetString buffers as counters', () => {
      expect(snmpPoller.extractNumericValue({
        type: snmp.ObjectType.OctetString,
        value: Buffer.from('1234'),
      })).toBeNull();
    });
  });

  // =========================================================================
  // SNMPv3 session creation
  // =========================================================================
  describe('createSnmpSession()', () => {
    test('uses createV3Session for snmp_version=v3', () => {
      const device = {
        id: 10, ip_address: '10.0.0.10', snmp_version: 'v3', snmp_port: 161,
        snmp_v3_security_name: 'fireadmin',
        snmp_v3_auth_protocol: 'sha',
        snmp_v3_auth_key_encrypted: 'authsecret',
        snmp_v3_priv_protocol: 'aes128',
        snmp_v3_priv_key_encrypted: 'privsecret',
        snmp_v3_context_name: '',
      };
      decrypt.mockImplementation(v => v + '_decrypted');

      snmpPoller.createSnmpSession(device);

      expect(snmp.createV3Session).toHaveBeenCalledWith(
        '10.0.0.10',
        expect.objectContaining({
          name: 'fireadmin',
          level: snmp.SecurityLevel.authPriv,
          authProtocol: snmp.AuthProtocols.sha,
          authKey: 'authsecret_decrypted',
          privProtocol: snmp.PrivProtocols.aes,
          privKey: 'privsecret_decrypted',
        }),
        expect.objectContaining({ port: 161 }),
      );
      expect(snmp.createSession).not.toHaveBeenCalled();
    });

    test('uses createV3Session with AES-256 priv protocol', () => {
      const device = {
        id: 11, ip_address: '10.0.0.11', snmp_version: 'v3', snmp_port: 161,
        snmp_v3_security_name: 'admin256',
        snmp_v3_auth_protocol: 'sha256',
        snmp_v3_auth_key_encrypted: 'authkey256',
        snmp_v3_priv_protocol: 'aes256',
        snmp_v3_priv_key_encrypted: 'privkey256',
        snmp_v3_context_name: 'ctx1',
      };
      decrypt.mockImplementation(v => v);

      snmpPoller.createSnmpSession(device);

      expect(snmp.createV3Session).toHaveBeenCalledWith(
        '10.0.0.11',
        expect.objectContaining({
          authProtocol: snmp.AuthProtocols.sha256,
          privProtocol: snmp.PrivProtocols.aes256b,
          level: snmp.SecurityLevel.authPriv,
        }),
        expect.objectContaining({ context: 'ctx1' }),
      );
    });

    test('resolves authNoPriv level when no priv key present', () => {
      const device = {
        id: 12, ip_address: '10.0.0.12', snmp_version: 'v3', snmp_port: 161,
        snmp_v3_security_name: 'authonly',
        snmp_v3_auth_protocol: 'sha',
        snmp_v3_auth_key_encrypted: 'authsecret',
        snmp_v3_priv_protocol: 'none',
        snmp_v3_priv_key_encrypted: null,
        snmp_v3_context_name: '',
      };
      decrypt.mockImplementation(v => v);

      snmpPoller.createSnmpSession(device);

      expect(snmp.createV3Session).toHaveBeenCalledWith(
        '10.0.0.12',
        expect.objectContaining({ level: snmp.SecurityLevel.authNoPriv }),
        expect.anything(),
      );
    });

    test('resolves noAuthNoPriv level when no credentials set', () => {
      const device = {
        id: 13, ip_address: '10.0.0.13', snmp_version: 'v3', snmp_port: 161,
        snmp_v3_security_name: 'noauth',
        snmp_v3_auth_protocol: 'none',
        snmp_v3_auth_key_encrypted: null,
        snmp_v3_priv_protocol: 'none',
        snmp_v3_priv_key_encrypted: null,
        snmp_v3_context_name: '',
      };

      snmpPoller.createSnmpSession(device);

      expect(snmp.createV3Session).toHaveBeenCalledWith(
        '10.0.0.13',
        expect.objectContaining({ level: snmp.SecurityLevel.noAuthNoPriv }),
        expect.anything(),
      );
    });

    test('pollDevice hands its session options (timeout, retries) to the session', async () => {
      db.query
        .mockResolvedValueOnce([[{ id: 1, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', is_per_interface: false }]])
        .mockResolvedValueOnce([]);
      mockSession.get.mockImplementation((oids, cb) => cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 5 }]));

      await snmpPoller.pollDevice(
        { id: 9, ip_address: '10.9.9.9', snmp_community: 'public', snmp_version: 'v2c', snmp_profile_id: 1 },
        { timeout: 1500, retries: 0 },
      );

      expect(snmp.createSession).toHaveBeenCalledWith('10.9.9.9', 'public',
        expect.objectContaining({ timeout: 1500, retries: 0 }));
    });

    test('pollDevice keeps the default timeout and one retry when given no options', async () => {
      db.query
        .mockResolvedValueOnce([[{ id: 1, oid: '1.3.6.1.2.1.1.3.0', metric_column: 'uptime_ticks', is_per_interface: false }]])
        .mockResolvedValueOnce([]);
      mockSession.get.mockImplementation((oids, cb) => cb(null, [{ oid: '1.3.6.1.2.1.1.3.0', value: 5 }]));

      await snmpPoller.pollDevice(
        { id: 9, ip_address: '10.9.9.9', snmp_community: 'public', snmp_version: 'v2c', snmp_profile_id: 1 },
      );

      expect(snmp.createSession).toHaveBeenCalledWith('10.9.9.9', 'public',
        expect.objectContaining({ timeout: 5000, retries: 1 }));
    });

    test('a v3 device with no security name uses the product default user', () => {
      snmpPoller.createSnmpSession({ ip_address: '10.9.9.8', snmp_version: 'v3' });
      expect(snmp.createV3Session).toHaveBeenCalledWith('10.9.9.8',
        expect.objectContaining({ name: 'vigabssv3' }), expect.any(Object));
    });

    test('falls back to createSession for v2c', () => {
      const device = {
        id: 14, ip_address: '10.0.0.14', snmp_community: 'public',
        snmp_version: 'v2c', snmp_port: 161,
      };

      snmpPoller.createSnmpSession(device);

      expect(snmp.createSession).toHaveBeenCalledWith(
        '10.0.0.14', 'public',
        expect.objectContaining({ version: snmp.Version2c }),
      );
      expect(snmp.createV3Session).not.toHaveBeenCalled();
    });

    test('falls back to createSession for v1', () => {
      const device = {
        id: 15, ip_address: '10.0.0.15', snmp_community: 'private',
        snmp_version: 'v1', snmp_port: 161,
      };

      snmpPoller.createSnmpSession(device);

      expect(snmp.createSession).toHaveBeenCalledWith(
        '10.0.0.15', 'private',
        expect.objectContaining({ version: snmp.Version1 }),
      );
    });
  });

  // =========================================================================
  // mapAuthProtocol / mapPrivProtocol / resolveSecurityLevel
  // =========================================================================
  describe('mapAuthProtocol()', () => {
    test('maps md5', () => expect(snmpPoller.mapAuthProtocol('md5')).toBe(snmp.AuthProtocols.md5));
    test('maps sha (default)', () => expect(snmpPoller.mapAuthProtocol('sha')).toBe(snmp.AuthProtocols.sha));
    test('maps sha256', () => expect(snmpPoller.mapAuthProtocol('sha256')).toBe(snmp.AuthProtocols.sha256));
    test('maps sha512', () => expect(snmpPoller.mapAuthProtocol('sha512')).toBe(snmp.AuthProtocols.sha512));
    test('defaults to sha for unknown', () => expect(snmpPoller.mapAuthProtocol(null)).toBe(snmp.AuthProtocols.sha));
  });

  describe('mapPrivProtocol()', () => {
    test('maps des', () => expect(snmpPoller.mapPrivProtocol('des')).toBe(snmp.PrivProtocols.des));
    test('maps aes128 (default)', () => expect(snmpPoller.mapPrivProtocol('aes128')).toBe(snmp.PrivProtocols.aes));
    test('maps aes256 to aes256b', () => expect(snmpPoller.mapPrivProtocol('aes256')).toBe(snmp.PrivProtocols.aes256b));
    test('defaults to aes for unknown', () => expect(snmpPoller.mapPrivProtocol(null)).toBe(snmp.PrivProtocols.aes));
  });

  describe('resolveSecurityLevel()', () => {
    test('authPriv when both keys set', () => {
      expect(snmpPoller.resolveSecurityLevel('authkey', 'privkey', 'sha', 'aes128'))
        .toBe(snmp.SecurityLevel.authPriv);
    });
    test('authNoPriv when only auth key set', () => {
      expect(snmpPoller.resolveSecurityLevel('authkey', '', 'sha', 'none'))
        .toBe(snmp.SecurityLevel.authNoPriv);
    });
    test('noAuthNoPriv when neither key set', () => {
      expect(snmpPoller.resolveSecurityLevel('', '', 'none', 'none'))
        .toBe(snmp.SecurityLevel.noAuthNoPriv);
    });
    test('noAuthNoPriv when auth proto is none even with key', () => {
      expect(snmpPoller.resolveSecurityLevel('somekey', 'privkey', 'none', 'aes128'))
        .toBe(snmp.SecurityLevel.noAuthNoPriv);
    });
  });
});
