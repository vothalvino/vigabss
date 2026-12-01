// =============================================================================
// A standby keeps the main server's WireGuard hub keys
// =============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const transfer = require('../src/services/wireguardKeyTransfer');
const { syncKeys } = require('../src/standby/keySync');

const wgKey = () => crypto.randomBytes(32).toString('base64');
const INTERFACES = ['wg-vigabss', 'wg-clients'];
let mainDir;
let standbyDir;

beforeEach(() => {
  mainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-main-'));
  standbyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-standby-'));
});
afterEach(() => {
  fs.rmSync(mainDir, { recursive: true, force: true });
  fs.rmSync(standbyDir, { recursive: true, force: true });
});

describe('sealing', () => {
  test('only the receiver it was sealed for can open it', () => {
    const receiver = transfer.createReceiver();
    const sealed = transfer.seal('the keys', receiver.publicKey);
    expect(sealed).not.toContain('the keys');
    expect(transfer.open(sealed, receiver)).toBe('the keys');
    expect(() => transfer.open(sealed, transfer.createReceiver())).toThrow(/could not be opened/);
  });

  test('a changed blob is refused', () => {
    const receiver = transfer.createReceiver();
    const blob = Buffer.from(transfer.seal('the keys', receiver.publicKey), 'base64');
    blob[blob.length - 1] ^= 1;
    expect(() => transfer.open(blob.toString('base64'), receiver)).toThrow(/could not be opened/);
    expect(() => transfer.open('AAAA', receiver)).toThrow(/not readable/);
  });

  test('a recipient that is not a key is refused', () => {
    expect(() => transfer.seal('x', '../../etc/passwd')).toThrow(/receiving key/);
  });
});

describe('export and import', () => {
  test('the standby ends up with the same private keys, and the blob never shows them', () => {
    const keys = { 'wg-vigabss': wgKey(), 'wg-clients': wgKey() };
    for (const [iface, value] of Object.entries(keys)) fs.writeFileSync(path.join(mainDir, `${iface}.key`), `${value}\n`);
    fs.writeFileSync(path.join(standbyDir, 'wg-vigabss.key'), wgKey());
    fs.writeFileSync(path.join(standbyDir, 'wg-vigabss.pub'), 'the old public key');

    const receiver = transfer.createReceiver();
    const out = transfer.exportKeys({ keyDir: mainDir, interfaces: INTERFACES, recipient: receiver.publicKey });
    expect(out.interfaces).toEqual(INTERFACES);
    for (const value of Object.values(keys)) expect(Buffer.from(out.sealed, 'base64').toString('latin1')).not.toContain(value);

    const result = transfer.importKeys({ keyDir: standbyDir, interfaces: INTERFACES, sealed: out.sealed, receiver });
    expect(result).toEqual({ interfaces: INTERFACES, changed: 2 });
    for (const [iface, value] of Object.entries(keys)) {
      const file = path.join(standbyDir, `${iface}.key`);
      expect(fs.readFileSync(file, 'utf8')).toBe(value);
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
    // Worked out again from the new private key when the interface comes up.
    expect(fs.existsSync(path.join(standbyDir, 'wg-vigabss.pub'))).toBe(false);

    // A second round with nothing new touches nothing.
    const again = transfer.exportKeys({ keyDir: mainDir, interfaces: INTERFACES, recipient: receiver.publicKey });
    expect(transfer.importKeys({ keyDir: standbyDir, interfaces: INTERFACES, sealed: again.sealed, receiver }).changed).toBe(0);
  });

  test('a main server without hub keys has nothing to give', () => {
    const receiver = transfer.createReceiver();
    expect(transfer.exportKeys({ keyDir: mainDir, interfaces: INTERFACES, recipient: receiver.publicKey })).toEqual({ sealed: null, interfaces: [] });
  });

  test('only the configured interfaces are written, and only real keys', () => {
    const receiver = transfer.createReceiver();
    const sealed = transfer.seal(JSON.stringify({ '../../evil': wgKey(), 'wg-clients': 'not a key', 'wg-vigabss': wgKey() }), receiver.publicKey);
    const result = transfer.importKeys({ keyDir: standbyDir, interfaces: INTERFACES, sealed, receiver });
    expect(result.interfaces).toEqual(['wg-vigabss']);
    expect(fs.readdirSync(standbyDir)).toEqual(['wg-vigabss.key']);
  });
});

describe('the helper operations', () => {
  test('are offered by the helper and check what they are given', async () => {
    process.env.WG_KEY_DIR = standbyDir;
    let operations;
    jest.isolateModules(() => { ({ operations } = require('../src/scripts/wireguard-helper')); });
    const { recipient } = await operations.keyTransferReceiver({});
    expect(recipient).toMatch(transfer.KEY_RE);
    await expect(operations.exportHubKeys({ recipient: 'nope' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(operations.exportHubKeys({ recipient, keyDir: '/etc' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(operations.importHubKeys({ sealed: '../../x' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(operations.importHubKeys({ sealed: transfer.seal('{}', transfer.createReceiver().publicKey) })).rejects.toMatchObject({ statusCode: 422 });
    // Sealed for this helper: accepted.
    const sealed = transfer.seal(JSON.stringify({ 'wg-vigabss': wgKey() }), recipient);
    expect(await operations.importHubKeys({ sealed })).toEqual({ interfaces: ['wg-vigabss'], changed: 1 });
    delete process.env.WG_KEY_DIR;
  });
});

describe('the standby round', () => {
  const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });

  test('asks its helper for a receiving key, fetches the sealed keys and hands them to the helper', async () => {
    const helper = jest.fn(async (operation) => (operation === 'keyTransferReceiver' ? { recipient: 'R' } : { changed: 1 }));
    const fetchImpl = jest.fn(async () => answer(200, { data: { sealed: 'BLOB' } }));
    const out = await syncKeys({ mainUrl: 'https://isp.example.com', token: 'tok', helper, available: true, fetchImpl, now: () => new Date('2026-01-02T03:04:05Z') });
    expect(out).toEqual({ wireguard_keys_at: '2026-01-02T03:04:05.000Z', wireguard_keys: 'copied', wireguard_keys_error: null });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://isp.example.com/api/v1/standby-link/wireguard-keys');
    expect(options.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(options.body)).toEqual({ recipient: 'R' });
    expect(helper).toHaveBeenLastCalledWith('importHubKeys', { sealed: 'BLOB' });
  });

  test('a main server with no hub keys is not an error', async () => {
    const helper = jest.fn(async () => ({ recipient: 'R' }));
    const out = await syncKeys({ mainUrl: 'https://m', token: 't', helper, available: true, fetchImpl: async () => answer(200, { data: { sealed: null } }) });
    expect(out).toMatchObject({ wireguard_keys: 'none', wireguard_keys_error: null });
    expect(helper).toHaveBeenCalledTimes(1);
  });

  test('a failure keeps what was known and says why', async () => {
    const previous = { wireguard_keys_at: '2026-01-01T00:00:00.000Z', wireguard_keys: 'copied' };
    const helper = jest.fn(async () => ({ recipient: 'R' }));
    const refused = await syncKeys({ mainUrl: 'https://m', token: 't', helper, available: true, previous, fetchImpl: async () => answer(401, {}) });
    expect(refused).toEqual({ ...previous, wireguard_keys_error: 'The main server answered 401 to the WireGuard keys' });
    const down = await syncKeys({ mainUrl: 'https://m', token: 't', helper: async () => { throw new Error('connect ENOENT'); }, available: true, previous });
    expect(down.wireguard_keys_error).toMatch(/could not be copied/);
    expect((await syncKeys({ mainUrl: 'https://m', token: 't', available: false })).wireguard_keys_error).toMatch(/no WireGuard helper/);
  });
});
