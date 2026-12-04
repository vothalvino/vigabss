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

describe('following the main server\'s channel', () => {
  const channelFile = (name) => `${files.flag}-channel-${name}`;

  test('the same version on another channel asks for an update and names the channel', () => {
    const result = requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0', ownChannel: 'alpha', mainChannel: 'main', files });
    expect(result.behind).toBe(true);
    expect(fs.existsSync(files.flag)).toBe(true);
    expect(fs.existsSync(channelFile('main'))).toBe(true);
    expect(fs.existsSync(channelFile('alpha'))).toBe(false);
  });

  test('going back to releases replaces the earlier request', () => {
    requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0+abc1234', ownChannel: 'alpha', mainChannel: 'main', files });
    requestUpdateIfBehind({ ownVersion: '1.2.0+abc1234', mainVersion: '1.2.0', ownChannel: 'main', mainChannel: 'stable', files });
    expect(fs.existsSync(channelFile('stable'))).toBe(true);
    expect(fs.existsSync(channelFile('main'))).toBe(false);
  });

  test.each([['stable'], ['beta'], ['alpha']])('a main server on %s is followed there', (mainChannel) => {
    const own = mainChannel === 'alpha' ? 'beta' : 'alpha';
    expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0', ownChannel: own, mainChannel, files }).behind).toBe(true);
    expect(fs.existsSync(channelFile(mainChannel))).toBe(true);
  });

  test('"release", from a main server on an older version, means alpha', () => {
    expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0', ownChannel: 'alpha', mainChannel: 'release', files }).behind).toBe(false);
    requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0', ownChannel: 'stable', mainChannel: 'release', files });
    expect(fs.existsSync(channelFile('alpha'))).toBe(true);
  });

  test('another build on the same channel names no channel', () => {
    requestUpdateIfBehind({ ownVersion: '1.2.0+abc1234', mainVersion: '1.2.0+def5678', ownChannel: 'main', mainChannel: 'main', files });
    expect(fs.existsSync(files.flag)).toBe(true);
    expect(fs.existsSync(channelFile('main'))).toBe(false);
    expect(fs.existsSync(channelFile('alpha'))).toBe(false);
  });

  test.each([[undefined], [null], ['nightly'], ['main; rm -rf /']])('a channel of %p is not followed', (mainChannel) => {
    expect(requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.2.0', ownChannel: 'alpha', mainChannel, files }).behind).toBe(false);
    requestUpdateIfBehind({ ownVersion: '1.2.0', mainVersion: '1.3.0', ownChannel: 'alpha', mainChannel, files });
    expect(fs.existsSync(files.flag)).toBe(true);
    expect(fs.readdirSync(dir).filter((name) => name.includes('channel'))).toEqual([]);
  });
});

describe('the build two servers compare', () => {
  const env = { ...process.env };
  afterEach(() => { process.env = { ...env }; });
  const buildIdentity = require('../src/services/buildIdentity');
  const { version } = require('../package.json');

  test('on releases it is the release version', () => {
    delete process.env.VIGABSS_CHANNEL;
    process.env.VIGABSS_GIT_SHA = 'abcdef1234567890';
    expect(buildIdentity.channel()).toBe('alpha');
    process.env.VIGABSS_CHANNEL = 'release';
    expect(buildIdentity.channel()).toBe('alpha');
    process.env.VIGABSS_CHANNEL = 'stable';
    expect(buildIdentity.channel()).toBe('stable');
    expect(buildIdentity.build()).toBe(version);
  });

  test('on unreleased builds the commit is added', () => {
    process.env.VIGABSS_CHANNEL = 'main';
    process.env.VIGABSS_GIT_SHA = 'ABCDEF1234567890';
    expect(buildIdentity.channel()).toBe('main');
    expect(buildIdentity.build()).toBe(`${version}+abcdef1`);
    process.env.VIGABSS_GIT_SHA = '';
    expect(buildIdentity.build()).toBe(version);
  });
});

describe('the host agent', () => {
  const agent = fs.readFileSync(path.join(__dirname, '..', 'standby-agent.sh'), 'utf8');
  test('writes one of four fixed channel names, before the redeploy', () => {
    expect(agent).toContain('for name in stable beta alpha main; do');
    expect(agent).toMatch(/follow="\$name"/);
    const set = agent.indexOf('set_env VIGABSS_CHANNEL "$follow"');
    expect(set).toBeGreaterThan(-1);
    expect(agent.indexOf('"$app_dir/redeploy.sh"', set)).toBeGreaterThan(set);
    // Never anything read out of the container.
    expect(agent).not.toMatch(/follow="?\$\(/);
  });
});
