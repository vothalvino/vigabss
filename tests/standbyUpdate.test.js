// =============================================================================
// A standby asks to be updated when the main server runs another version
// =============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { requestUpdateIfBehind, RETRY_MS } = require('../src/standby/update');

let dir;
let files;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standby-update-'));
  files = { flag: path.join(dir, 'flag'), tried: path.join(dir, 'backups', 'tried') };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the same version asks for nothing', () => {
  expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0', files })).toEqual({ behind: false, requested_at: null });
  expect(fs.existsSync(files.flag)).toBe(false);
});

test.each([[null], [undefined], [''], [42], ['1.2.0; rm -rf /'], ['x'.repeat(65)]])('a main version of %p asks for nothing', (mainVersion) => {
  expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion, files }).behind).toBe(false);
  expect(fs.existsSync(files.flag)).toBe(false);
});

test('another version leaves the request file once, then waits before asking again', () => {
  let clock = Date.parse('2026-01-02T03:04:05Z');
  const now = () => clock;
  const first = requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.3.0', files, now });
  expect(first).toEqual({ behind: true, requested_at: '2026-01-02T03:04:05.000Z' });
  expect(fs.existsSync(files.flag)).toBe(true);

  // The agent removed the request and the redeploy failed: not asked again yet.
  fs.unlinkSync(files.flag);
  clock += RETRY_MS - 1000;
  expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.3.0', files, now }).requested_at).toBe('2026-01-02T03:04:05.000Z');
  expect(fs.existsSync(files.flag)).toBe(false);

  clock += 2000;
  requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.3.0', files, now });
  expect(fs.existsSync(files.flag)).toBe(true);
});

test('a newer main version is asked for at once, whatever was tried before', () => {
  const now = () => Date.parse('2026-01-02T03:04:05Z');
  requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.3.0', files, now });
  fs.unlinkSync(files.flag);
  requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.4.0', files, now });
  expect(fs.existsSync(files.flag)).toBe(true);
});

test('a folder that cannot be written is not an error', () => {
  fs.writeFileSync(path.join(dir, 'backups'), 'a file where the folder should be');
  expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.3.0', files })).toEqual({ behind: true, requested_at: null });
});
