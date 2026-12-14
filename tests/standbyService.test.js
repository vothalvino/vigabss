// =============================================================================
// Standby servers: pairing, the link token, reports and revoking
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/services/standbyLink', () => ({ closeLinksOf: jest.fn() }));

const crypto = require('crypto');
const db = require('../src/config/database');
const standbyLink = require('../src/services/standbyLink');
const standbyService = require('../src/services/standbyService');

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const row = (over = {}) => ({
  id: 7, name: 'Second site', status: 'paired', pairing_expires_at: null, paired_at: new Date(),
  last_seen_at: new Date(), last_address: '203.0.113.5', io_running: 1, sql_running: 1,
  seconds_behind: 0, last_error: null, standby_version: '1.0.0', created_at: new Date(), revoked_at: null,
  ...over,
});

beforeEach(() => {
  jest.resetAllMocks();
  process.env.ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.DB_PASSWORD = 'app-db-password';
});

describe('create', () => {
  test('stores only the hash of the pairing secret and returns a code that carries it', async () => {
    db.query
      .mockResolvedValueOnce([{ insertId: 7 }])
      .mockResolvedValueOnce([[row({ status: 'pending', pairing_expires_at: new Date(Date.now() + 60000) })]]);
    const out = await standbyService.create({ name: '  Second site ', userId: 4 });

    const decoded = standbyService.decodeCode(out.pairing_code);
    expect(decoded.id).toBe(7);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO standby_servers/);
    expect(params[0]).toBe('Second site');
    expect(params[1]).toBe(sha256(decoded.secret));
    expect(JSON.stringify(params)).not.toContain(decoded.secret);
    expect(out.standby.status).toBe('pending');
  });

  test('refuses an empty name', async () => {
    await expect(standbyService.create({ name: '  ', userId: 4 })).rejects.toMatchObject({ statusCode: 422 });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('pair', () => {
  const code = standbyService.encodeCode({ url: 'https://main.example', id: 7, secret: 'the-secret-value' });

  test('claims the pending row with one UPDATE and answers with the token, database account and keys', async () => {
    db.query.mockResolvedValueOnce([{ affectedRows: 1 }]);
    const out = await standbyService.pair(code, { address: '203.0.113.5' });

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/status = 'pending' AND pairing_code_hash = \?/);
    expect(sql).toMatch(/pairing_expires_at >= UTC_TIMESTAMP\(\)/);
    expect(sql).toMatch(/pairing_code_hash = NULL/);
    expect(params).toEqual([sha256(out.link_token), '203.0.113.5', 7, sha256('the-secret-value')]);
    expect(out.database.password).toBe('app-db-password');
    expect(out.secrets.ENCRYPTION_KEY).toBe('a'.repeat(64));
  });

  test('a used, expired or wrong code gets the same refusal and no secrets', async () => {
    db.query.mockResolvedValueOnce([{ affectedRows: 0 }]);
    await expect(standbyService.pair(code)).rejects.toMatchObject({ statusCode: 403, code: 'PAIRING_REFUSED' });
  });

  test.each([[undefined], [''], ['nonsense'], ['vbs1_!!!'], [`vbs1_${Buffer.from('{"i":"7","s":"x"}').toString('base64url')}`]])(
    'a malformed code %p never reaches the database', async (bad) => {
      await expect(standbyService.pair(bad)).rejects.toMatchObject({ code: 'PAIRING_REFUSED' });
      expect(db.query).not.toHaveBeenCalled();
    },
  );
});

describe('authenticateLink', () => {
  test('looks the token up by its hash among paired standbys only', async () => {
    db.query.mockResolvedValueOnce([[{ id: 7, name: 'Second site' }]]);
    const token = 'x'.repeat(43);
    expect(await standbyService.authenticateLink(token)).toEqual({ id: 7, name: 'Second site' });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/status = 'paired'/);
    expect(params).toEqual([sha256(token)]);
  });

  test('a missing or implausible token is refused without a query', async () => {
    expect(await standbyService.authenticateLink(undefined)).toBeNull();
    expect(await standbyService.authenticateLink('short')).toBeNull();
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('report and list', () => {
  test('a report is clamped to what the columns hold', async () => {
    db.query.mockResolvedValueOnce([{ affectedRows: 1 }]);
    await standbyService.report(7, {
      io_running: true, sql_running: false, seconds_behind: -5, last_error: 'e'.repeat(900), version: 42,
      last_backup_at: '2026-01-02T03:04:05.000Z', last_backup_bytes: 2048, last_backup_error: 'b'.repeat(900),
    }, { address: '203.0.113.5' });
    const params = db.query.mock.calls[0][1];
    expect(params).toEqual(['203.0.113.5', 1, 0, null, 'e'.repeat(500), null,
      '2026-01-02 03:04:05', 2048, 'b'.repeat(300), null, null, null, null, null, null, null, 7]);
  });

  test('a report of the copied files is stored, and nonsense is not', async () => {
    db.query.mockResolvedValue([{ affectedRows: 1 }]);
    await standbyService.report(7, { last_files_at: '2026-01-02T03:04:05.000Z', last_files_count: 12, last_files_error: 'f'.repeat(900) });
    expect(db.query.mock.calls[0][1].slice(9, 12)).toEqual(['2026-01-02 03:04:05', 12, 'f'.repeat(300)]);
    await standbyService.report(7, { last_files_at: 'soon', last_files_count: -3, last_files_error: 5 });
    expect(db.query.mock.calls[1][1].slice(9, 12)).toEqual([null, null, null]);
  });

  test('a report of the WireGuard keys is stored, and nonsense is not', async () => {
    db.query.mockResolvedValue([{ affectedRows: 1 }]);
    await standbyService.report(7, { wireguard_keys_at: '2026-01-02T03:04:05.000Z', wireguard_keys: 'copied', wireguard_keys_error: 'k'.repeat(900) });
    expect(db.query.mock.calls[0][1].slice(12, 15)).toEqual(['2026-01-02 03:04:05', 'copied', 'k'.repeat(300)]);
    await standbyService.report(7, { wireguard_keys_at: 'soon', wireguard_keys: 'stolen', wireguard_keys_error: 5 });
    expect(db.query.mock.calls[1][1].slice(12, 15)).toEqual([null, null, null]);
  });

  test('the list reads the standby\'s own address, which the page links to', async () => {
    db.query.mockResolvedValue([[{ id: 1, name: 'B', status: 'paired', own_url: 'https://standby.example.com' }]]);
    const [row] = await standbyService.list();
    expect(db.query.mock.calls[0][0]).toMatch(/SELECT[^]*\bown_url\b[^]*FROM standby_servers/);
    expect(row.own_url).toBe('https://standby.example.com');
  });

  test('the standby\'s own address is kept only as a plain https address', async () => {
    db.query.mockResolvedValue([{ affectedRows: 1 }]);
    const stored = async (own_url) => { db.query.mockClear(); await standbyService.report(7, { own_url }); return db.query.mock.calls[0][1][15]; };
    expect(await stored('https://standby.example.com')).toBe('https://standby.example.com');
    expect(await stored('https://standby.example.com:8443')).toBe('https://standby.example.com:8443');
    for (const bad of ['http://standby.example.com', 'javascript:alert(1)', 'https://standby.example.com/path', 'https://user@standby.example.com', 'https://a.example.com"><script>', 7, undefined]) {
      expect(await stored(bad)).toBeNull();
    }
  });

  test('a report with no usable backup facts stores none', async () => {
    db.query.mockResolvedValueOnce([{ affectedRows: 1 }]);
    await standbyService.report(7, { last_backup_at: 'yesterday', last_backup_bytes: -1 });
    expect(db.query.mock.calls[0][1].slice(6, 9)).toEqual([null, null, null]);
  });

  test('a standby that stopped reporting is shown as not connected and not following', async () => {
    const old = new Date(Date.now() - (standbyService.STALE_AFTER_SECONDS + 60) * 1000);
    db.query.mockResolvedValueOnce([[row(), row({ id: 8, last_seen_at: old }), row({ id: 9, sql_running: 0 })]]);
    const [fresh, stale, broken] = await standbyService.list();
    expect(fresh).toMatchObject({ connected: true, following: true, seconds_behind: 0 });
    expect(stale).toMatchObject({ connected: false, following: false, seconds_behind: null });
    expect(broken).toMatchObject({ connected: true, following: false });
    expect(JSON.stringify(fresh)).not.toMatch(/hash/);
  });
});

describe('revoke', () => {
  test('clears the token and closes the open links', async () => {
    db.query.mockResolvedValueOnce([{ affectedRows: 1 }]);
    await standbyService.revoke(7);
    expect(db.query.mock.calls[0][0]).toMatch(/link_token_hash = NULL/);
    expect(standbyLink.closeLinksOf).toHaveBeenCalledWith(7);
  });

  test('an unknown or already revoked standby is a 404', async () => {
    db.query.mockResolvedValueOnce([{ affectedRows: 0 }]);
    await expect(standbyService.revoke(99)).rejects.toMatchObject({ statusCode: 404 });
    expect(standbyLink.closeLinksOf).not.toHaveBeenCalled();
  });
});
