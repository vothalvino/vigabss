// =============================================================================
// The installer names the program that holds a web port it needs
// =============================================================================
// Only port 80 was checked before starting. With 443 taken, the install ran for
// minutes and stopped on Docker's "failed to bind host port", which does not
// say what holds the port. The functions are run here with a stubbed `ss`.
// =============================================================================
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const install = fs.readFileSync(path.join(__dirname, '..', 'install.sh'), 'utf8');

function extractFunction(name) {
  const start = install.indexOf(`\n${name}() {`) + 1;
  return install.slice(start, install.indexOf('\n}\n', start) + 2);
}

const NGINX = 'LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("nginx",pid=10,fd=6),("nginx",pid=9,fd=6))';
const LOOPBACK = 'LISTEN 0 4096 127.0.0.2:443 0.0.0.0:* users:(("local-proxy",pid=11,fd=4))';
const LOOPBACK6 = 'LISTEN 0 4096 [::1]:443 [::]:* users:(("local-proxy",pid=11,fd=4))';
const DOCKER = 'LISTEN 0 4096 0.0.0.0:443 0.0.0.0:* users:(("docker-proxy",pid=12,fd=7))';
const OTHER_PORTS = 'LISTEN 0 4096 0.0.0.0:8443 0.0.0.0:* users:(("app",pid=13,fd=7))\nLISTEN 0 4096 0.0.0.0:4430 0.0.0.0:* users:(("app",pid=13,fd=7))';

function run(listening, script) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'vigabss-ports-'));
  try {
    fs.writeFileSync(path.join(bin, 'ss'), `#!/bin/sh\ncat <<'EOF'\n${listening}\nEOF\n`, { mode: 0o755 });
    const result = spawnSync('bash', ['-c', [
      'set -Eeuo pipefail',
      'RED= RESET= COMPOSE="docker compose"',
      'die() { echo "$*" >&2; exit 1; }',
      extractFunction('web_port_holder'),
      extractFunction('containers_failed'),
      script,
    ].join('\n')], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
    return { status: result.status, out: result.stdout.trim(), err: result.stderr };
  } finally {
    fs.rmSync(bin, { recursive: true, force: true });
  }
}

test.each([
  ['a web server', NGINX, 'nginx (0.0.0.0:443)', 'nginx (0.0.0.0:443)'],
  ['a loopback-only program', LOOPBACK, 'local-proxy (127.0.0.2:443)', ''],
  ['an IPv6 loopback-only program', LOOPBACK6, 'local-proxy ([::1]:443)', ''],
  ['our own containers', DOCKER, '', ''],
  ['ports that only look like 443', OTHER_PORTS, '', ''],
  ['nothing', '', '', ''],
  ['our containers beside a loopback program', `${DOCKER}\n${LOOPBACK}`, 'local-proxy (127.0.0.2:443)', ''],
])('port 443 held by %s', (_what, listening, any, early) => {
  expect(run(listening, 'web_port_holder 443')).toMatchObject({ status: 0, out: any });
  expect(run(listening, 'web_port_holder 443 skip-loopback')).toMatchObject({ status: 0, out: early });
});

test('a failed start names the program and says what to do', () => {
  const r = run(LOOPBACK, 'false || containers_failed');
  expect(r.status).toBe(1);
  expect(r.err).toMatch(/needs port 443.*local-proxy \(127\.0\.0\.2:443\)/);
  expect(r.err).toMatch(/run the installer again/);
});

test('a failed start for another reason does not blame a port', () => {
  expect(run(DOCKER, 'false || containers_failed').err).toMatch(/did not start \(the reason is above\)/);
  // Behind the host's nginx, that nginx is meant to hold the web ports.
  expect(run(NGINX, 'USE_HOST_NGINX=1; false || containers_failed').err).toMatch(/did not start/);
});

test('443 is checked before the download, and every start of the stack reports a clash', () => {
  const early = install.indexOf('_port443_owner="$(web_port_holder 443 skip-loopback)"');
  expect(early).toBeGreaterThan(-1);
  expect(early).toBeLessThan(install.indexOf('Downloading VigaBSS'));
  const starts = install.split('\n').filter((l) => /^\s*\$COMPOSE up -d($| \|\||.*(--scale|force-recreate nginx))/.test(l));
  expect(starts.length).toBeGreaterThanOrEqual(4);
  for (const line of starts) expect(line).toMatch(/\|\| containers_failed$/);
});
