'use strict';
// The channel the install operator picks on Settings -> Version: what the app
// reports, what it asks of the host agent, and that the agent only ever writes
// one of three fixed words into .env.prod.

const fs = require('fs');
const os = require('os');
const path = require('path');
const releaseChannel = require('../src/services/releaseChannel');

let dir;
let files;
const env = { ...process.env };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigabss-channel-svc-'));
  files = { want: path.join(dir, 'want-'), now: path.join(dir, 'now-') };
  delete process.env.VIGABSS_CHANNEL;
});
afterEach(() => {
  process.env = { ...env };
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the channel comes from the environment, alpha when unset or unknown', () => {
  expect(releaseChannel.current(files)).toBe('alpha');
  process.env.VIGABSS_CHANNEL = 'release';
  expect(releaseChannel.current(files)).toBe('alpha');
  process.env.VIGABSS_CHANNEL = 'nightly';
  expect(releaseChannel.current(files)).toBe('alpha');
  process.env.VIGABSS_CHANNEL = 'beta';
  expect(releaseChannel.current(files)).toBe('beta');
  process.env.VIGABSS_CHANNEL = 'main';
  expect(releaseChannel.current(files)).toBe('main');
});

test('a request is pending until the host answers, then it is the channel', () => {
  releaseChannel.request('stable', files);
  expect(releaseChannel.pending(files)).toBe('stable');
  expect(releaseChannel.current(files)).toBe('alpha');
  // What the deploy agent does.
  fs.rmSync(`${files.want}stable`);
  fs.writeFileSync(`${files.now}stable`, '');
  expect(releaseChannel.pending(files)).toBeNull();
  expect(releaseChannel.current(files)).toBe('stable');
});

test('a second choice replaces the first, and choosing the current channel asks for nothing', () => {
  releaseChannel.request('stable', files);
  releaseChannel.request('beta', files);
  expect(fs.readdirSync(dir)).toEqual(['want-beta']);
  releaseChannel.request('alpha', files);
  expect(fs.readdirSync(dir)).toEqual([]);
});

test.each([['main'], ['release'], ['../../etc/passwd'], [''], [undefined]])('%p cannot be asked for', (channel) => {
  expect(() => releaseChannel.request(channel, files)).toThrow(/stable, beta or alpha/);
  expect(fs.readdirSync(dir)).toEqual([]);
});

test('which releases a channel takes', () => {
  const takes = (channel) => ['v1.0.0', 'v1.1.0-rc.1', 'v1.1.0-beta.2', 'v1.1.0-beta', 'v1.2.0-alpha.1', 'v1.2.0-betamax.1']
    .filter((tag) => releaseChannel.allows(channel, tag));
  expect(takes('stable')).toEqual(['v1.0.0']);
  expect(takes('beta')).toEqual(['v1.0.0', 'v1.1.0-rc.1', 'v1.1.0-beta.2', 'v1.1.0-beta']);
  expect(takes('alpha')).toHaveLength(6);
});

describe('the deploy agent', () => {
  const agent = fs.readFileSync(path.join(__dirname, '..', 'deploy-agent.sh'), 'utf8');
  const block = agent.slice(agent.indexOf('for CHANNEL_NAME in stable beta alpha; do'), agent.indexOf('\ndone\n', agent.indexOf('for CHANNEL_NAME in')));

  test('asks only whether a file exists and writes one of three fixed words', () => {
    expect(block).toContain(`test -f "${releaseChannel.WANT_PREFIX}\${CHANNEL_NAME}"`);
    expect(block).toContain("printf 'VIGABSS_CHANNEL=%s\\n' \"$CHANNEL_NAME\"");
    // Nothing read out of the container reaches .env.prod.
    expect(block).not.toMatch(/\$\(\s*dc /);
    expect(block).not.toContain('main');
  });

  test('answers with the file the app reads, after .env.prod is written', () => {
    const written = block.indexOf('mv -f -- "$CHANNEL_TEMP" "$ENV_FILE"');
    const answered = block.indexOf(`: > ${releaseChannel.NOW_PREFIX}\${CHANNEL_NAME}`);
    expect(written).toBeGreaterThan(-1);
    expect(answered).toBeGreaterThan(written);
  });

  test('handles the channel before it claims a deploy, so one visit can do both', () => {
    expect(agent.indexOf('for CHANNEL_NAME in')).toBeLessThan(agent.indexOf("SET id = LAST_INSERT_ID(id), status = 'running'"));
  });
});
