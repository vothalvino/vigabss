// =============================================================================
// Standby servers: the sweep that tells somebody when one has a problem
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/services/opsContact', () => ({ opsAlertRecipients: jest.fn() }));
jest.mock('../src/models/Notification', () => ({ create: jest.fn() }));
jest.mock('../src/services/messageOutbox', () => ({ queueEmail: jest.fn() }));

const db = require('../src/config/database');
const { opsAlertRecipients } = require('../src/services/opsContact');
const Notification = require('../src/models/Notification');
const messageOutbox = require('../src/services/messageOutbox');
const watch = require('../src/services/standbyWatch');

const NOW = Date.parse('2026-01-02T12:00:00Z');
const ago = (seconds) => new Date(NOW - seconds * 1000);
const row = (over = {}) => ({
  id: 7, name: 'Second site', paired_at: ago(86400), last_seen_at: ago(20), last_address: '203.0.113.5',
  io_running: 1, sql_running: 1, seconds_behind: 0, last_error: null, last_backup_error: null, last_files_error: null,
  ...over,
});

// Answers each query by what it is, and records the claims table as a Map.
function wire(rows, { open = [], operators = [{ id: 4, email: 'owner@example.com' }] } = {}) {
  const claims = new Map(open.map((k) => [k, { resolved: false }]));
  db.query.mockImplementation(async (sql, params = []) => {
    if (/FROM standby_servers/.test(sql)) return [rows];
    if (/FROM users/.test(sql)) return [operators];
    const key = params[0];
    if (/SET channel/.test(sql)) {
      const c = claims.get(key);
      if (c?.resolved) { c.resolved = false; return [{ affectedRows: 1 }]; }
      return [{ affectedRows: 0 }];
    }
    if (/INSERT IGNORE/.test(sql)) {
      if (claims.has(key)) return [{ affectedRows: 0 }];
      claims.set(key, { resolved: false });
      return [{ affectedRows: 1 }];
    }
    if (/SET resolved_at/.test(sql)) {
      const c = claims.get(key);
      if (c && !c.resolved) { c.resolved = true; return [{ affectedRows: 1 }]; }
      return [{ affectedRows: 0 }];
    }
    if (/^DELETE/.test(sql)) { claims.delete(key); return [{ affectedRows: 1 }]; }
    throw new Error(`unexpected query: ${sql}`);
  });
  return claims;
}

beforeEach(() => {
  jest.resetAllMocks();
  opsAlertRecipients.mockResolvedValue([]);
  Notification.create.mockResolvedValue({});
  messageOutbox.queueEmail.mockResolvedValue({ status: 'queued' });
});

describe('problemsOf', () => {
  test('a failed copy of the WireGuard keys counts only while the WireGuard server is on', () => {
    const config = require('../src/config');
    const before = config.wireguard.serverEnabled;
    try {
      config.wireguard.serverEnabled = false;
      expect(watch.problemsOf(row({ wireguard_keys_error: 'no helper' }), NOW)).toEqual([]);
      config.wireguard.serverEnabled = true;
      expect(watch.problemsOf(row({ wireguard_keys_error: 'no helper' }), NOW).map((p) => p.kind)).toEqual(['keys']);
    } finally { config.wireguard.serverEnabled = before; }
  });

  test('a healthy standby has none', () => {
    expect(watch.problemsOf(row(), NOW)).toEqual([]);
  });

  test('a silent standby is only "disconnected", whatever it last said', () => {
    const out = watch.problemsOf(row({ last_seen_at: ago(watch.DISCONNECTED_AFTER_SECONDS + 60), last_backup_error: 'disk full' }), NOW);
    expect(out.map((p) => p.kind)).toEqual(['disconnected']);
  });

  test('a standby paired long ago that never reported is disconnected; a fresh one is left alone', () => {
    expect(watch.problemsOf(row({ last_seen_at: null }), NOW).map((p) => p.kind)).toEqual(['disconnected']);
    expect(watch.problemsOf(row({ last_seen_at: null, paired_at: ago(30) }), NOW)).toEqual([]);
  });

  test('not following, behind, a failed backup and failed files are told apart', () => {
    expect(watch.problemsOf(row({ sql_running: 0, seconds_behind: 99999 }), NOW).map((p) => p.kind)).toEqual(['not_following']);
    expect(watch.problemsOf(row({ seconds_behind: watch.BEHIND_AFTER_SECONDS + 1 }), NOW).map((p) => p.kind)).toEqual(['behind']);
    expect(watch.problemsOf(row({ last_backup_error: 'disk full', last_files_error: 'refused' }), NOW).map((p) => p.kind))
      .toEqual(['backup', 'files']);
  });
});

describe('check', () => {
  test('a new problem is sent once to the install operators, by bell and email', async () => {
    const claims = wire([row({ sql_running: 0 })]);
    expect(await watch.check({ now: NOW })).toEqual({ standbys: 1, alerted: 1, cleared: 0 });
    expect(Notification.create).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 4, type: 'error', entity_type: 'standby_server', entity_id: 7,
    }));
    expect(messageOutbox.queueEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.com', sourceType: 'standby_alert', operationalRecipient: true,
    }));
    expect(claims.get('standby:7:not_following')).toEqual({ resolved: false });

    jest.clearAllMocks();
    expect(await watch.check({ now: NOW })).toMatchObject({ alerted: 0 });
    expect(messageOutbox.queueEmail).not.toHaveBeenCalled();
    expect(Notification.create).not.toHaveBeenCalled();
  });

  test('a configured infrastructure contact gets the email instead of the operators', async () => {
    opsAlertRecipients.mockResolvedValue(['noc@example.com']);
    wire([row({ last_backup_error: 'disk full' })]);
    await watch.check({ now: NOW });
    expect(messageOutbox.queueEmail.mock.calls.map((c) => c[0].to)).toEqual(['noc@example.com']);
    expect(Notification.create).toHaveBeenCalledTimes(1);
  });

  test('when nobody could be reached the claim is dropped so the next sweep retries', async () => {
    const claims = wire([row({ sql_running: 0 })], { operators: [] });
    expect(await watch.check({ now: NOW })).toMatchObject({ alerted: 0 });
    expect(claims.has('standby:7:not_following')).toBe(false);
  });

  test('a problem that cleared is closed and reported as back to normal, then can alert again', async () => {
    const claims = wire([row()], { open: ['standby:7:disconnected'] });
    expect(await watch.check({ now: NOW })).toEqual({ standbys: 1, alerted: 0, cleared: 1 });
    expect(claims.get('standby:7:disconnected')).toEqual({ resolved: true });
    expect(messageOutbox.queueEmail.mock.calls[0][0].subject).toMatch(/back to normal/);

    jest.clearAllMocks();
    Notification.create.mockResolvedValue({});
    messageOutbox.queueEmail.mockResolvedValue({});
    db.query.mockImplementationOnce(async () => [[row({ last_seen_at: ago(3600) })]]);
    expect(await watch.check({ now: NOW })).toMatchObject({ alerted: 1 });
  });

  test('one problem clearing while another remains sends no "back to normal"', async () => {
    wire([row({ last_backup_error: 'disk full' })], { open: ['standby:7:behind', 'standby:7:backup'] });
    expect(await watch.check({ now: NOW })).toEqual({ standbys: 1, alerted: 0, cleared: 0 });
    expect(messageOutbox.queueEmail).not.toHaveBeenCalled();
  });
});

describe('a standby on another version', () => {
  const main = { version: '1.2.0', channel: 'release', runningFor: 7200 };
  const kinds = (over, m = main) => watch.problemsOf(row(over), NOW, m).map((p) => p.kind);

  test('is reported once this server has run its version for over an hour', () => {
    expect(kinds({ standby_version: '1.1.0' })).toEqual(['version']);
    expect(kinds({ standby_version: '1.2.0' })).toEqual([]);
    expect(kinds({ standby_version: null })).toEqual([]);
  });

  test('is not reported while this server has only just updated', () => {
    expect(kinds({ standby_version: '1.1.0' }, { ...main, runningFor: 600 })).toEqual([]);
  });

  test('the message says a standby cannot match a server on unreleased builds', () => {
    const [released] = watch.problemsOf(row({ standby_version: '1.1.0' }), NOW, main);
    expect(released.body).toMatch(/update may be failing/);
    const [unreleased] = watch.problemsOf(row({ standby_version: '1.1.0' }), NOW, { ...main, channel: 'main' });
    expect(unreleased.body).toMatch(/unreleased builds/);
    expect(unreleased.body).toMatch(/cannot match/);
  });
});
