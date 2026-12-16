'use strict';
// =============================================================================
// redeploy.sh sizes the services to the machine
// =============================================================================
// Every deploy works each service's memory and CPU allowance out from the
// server's size and writes it into .env.prod, the secrets file. These tests
// run the real functions: the arithmetic for small and large machines, and the
// rewrite of a live file, where the failure that matters is losing or changing
// a line the operator wrote.
// =============================================================================

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'redeploy.sh');
let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigabss-sizing-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const bash = (body, args = [], env = {}) => execFileSync(
  'bash', ['-c', `set -euo pipefail; VIGABSS_LIB_ONLY=1 source "$1"; shift; ${body}`, 'bash', SCRIPT, ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } },
);

/** The allowances for a machine, as numbers (megabytes, cores, connections). */
function sizing(memMb, cpus) {
  const out = {};
  for (const line of bash('compute_sizing "$1" "$2"', [String(memMb), String(cpus)]).trim().split('\n')) {
    const [key, value] = line.split('=');
    out[key] = Number.parseFloat(value);
  }
  return out;
}
const MEMORY = ['VIGABSS_DB_PRIMARY_MEMORY', 'VIGABSS_DB_REPLICA_MEMORY', 'VIGABSS_APP_MEMORY', 'VIGABSS_REDIS_MEMORY'];
const GENIEACS = ['VIGABSS_GENIEACS_MEMORY', 'VIGABSS_GENIEACS_DB_MEMORY'];
const total = (s) => [...MEMORY, ...(s.VIGABSS_GENIEACS_REPLICAS ? GENIEACS : [])].reduce((sum, key) => sum + s[key], 0);

const MACHINES = [[1960, 1], [1960, 2], [3828, 4], [7900, 4], [16000, 8], [32000, 16], [64000, 32], [128000, 64]];

describe.each(MACHINES)('a server with %i MB and %i CPUs', (mem, cpus) => {
  const s = sizing(mem, cpus);

  test('the allowances fit in the machine and leave room for the operating system', () => {
    expect(total(s)).toBeLessThanOrEqual(mem - 400);
  });

  test('no CPU limit exceeds the cores the machine has: Docker refuses one that does', () => {
    for (const key of Object.keys(s).filter(k => k.endsWith('_CPUS'))) {
      expect(s[key]).toBeGreaterThan(0);
      expect(s[key]).toBeLessThanOrEqual(cpus);
    }
  });

  test('each buffer pool leaves mysqld what it needs outside the pool', () => {
    for (const db of ['PRIMARY', 'REPLICA']) {
      const limit = s[`VIGABSS_DB_${db}_MEMORY`];
      const pool = s[`VIGABSS_DB_${db}_BUFFER_POOL`];
      expect(pool).toBeGreaterThanOrEqual(128);
      // mysqld rounds anything else up to its next 128 MB chunk: 416 became 512.
      expect(pool % 128).toBe(0);
      expect(pool).toBeLessThanOrEqual(limit * 0.6);
      // Above the smallest container, the pool never eats into the 700 MB.
      if (limit >= 1024) expect(limit - pool).toBeGreaterThanOrEqual(700);
    }
  });

  test('Redis keeps half its container for itself and the app pool stays within the server\'s connections', () => {
    expect(s.VIGABSS_REDIS_MAXMEMORY).toBeLessThanOrEqual(s.VIGABSS_REDIS_MEMORY / 2);
    expect(s.DB_POOL_SIZE).toBeGreaterThanOrEqual(10);
    expect(s.DB_POOL_SIZE).toBeLessThanOrEqual(60);
  });
});

test('a larger machine never gets less of anything', () => {
  let previous = null;
  for (const [mem, cpus] of MACHINES.filter(([, c], i, all) => i === 0 || c >= all[i - 1][1])) {
    const s = sizing(mem, cpus);
    if (previous) for (const key of Object.keys(s)) expect(s[key]).toBeGreaterThanOrEqual(previous[key]);
    previous = s;
  }
});

test('the 4 GB server it was tuned on gets no less than the fixed allowances it had', () => {
  const s = sizing(3828, 4);
  expect(s.VIGABSS_DB_PRIMARY_MEMORY).toBeGreaterThanOrEqual(1024);
  expect(s.VIGABSS_DB_PRIMARY_BUFFER_POOL).toBeGreaterThanOrEqual(256);
  expect(s.VIGABSS_APP_MEMORY).toBeGreaterThanOrEqual(512);
  expect(s.DB_POOL_SIZE).toBe(20);
});

test('GenieACS stays off on a server too small for it', () => {
  expect(sizing(1960, 2).VIGABSS_GENIEACS_REPLICAS).toBe(0);
  expect(sizing(3828, 4).VIGABSS_GENIEACS_REPLICAS).toBe(1);
});

test('what a big machine cannot use in the app and Redis goes to the main database', () => {
  const s = sizing(128000, 64);
  expect(s.VIGABSS_APP_MEMORY).toBe(4096);
  expect(s.VIGABSS_REDIS_MEMORY).toBe(2048);
  expect(s.VIGABSS_DB_PRIMARY_MEMORY).toBeGreaterThan(128000 * 0.5);
});

// ---------------------------------------------------------------------------
// Writing it into .env.prod
// ---------------------------------------------------------------------------
const SECRETS = 'DB_PASSWORD=s3cret\n# a note the operator wrote\nJWT_SECRET="a b c"\n';
const apply = (file, mem = 3828, cpus = 4) => bash('apply_sizing "$1"', [file], { VIGABSS_SIZING_MEMORY_MB: String(mem), VIGABSS_SIZING_CPUS: String(cpus) });
const envFile = (content) => { const f = path.join(dir, '.env.prod'); fs.writeFileSync(f, content, { mode: 0o600 }); return f; };
const backups = () => fs.readdirSync(dir).filter(f => f.includes('.bak-'));

test('the block is appended, the operator\'s lines are untouched and the file keeps its mode', () => {
  const file = envFile(SECRETS);
  apply(file);
  const after = fs.readFileSync(file, 'utf8');
  expect(after.startsWith(SECRETS)).toBe(true);
  expect(after).toMatch(/# >>> vigabss sizing >>>\n[\s\S]*VIGABSS_DB_PRIMARY_MEMORY=1148M\n[\s\S]*# <<< vigabss sizing <<<\n$/);
  expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  expect(backups()).toHaveLength(1);
  expect(fs.readdirSync(dir).filter(f => f.includes('.sizing.'))).toEqual([]);
});

test('a second deploy on the same machine changes nothing and takes no backup', () => {
  const file = envFile(SECRETS);
  apply(file);
  const once = fs.readFileSync(file, 'utf8');
  apply(file);
  expect(fs.readFileSync(file, 'utf8')).toBe(once);
  expect(backups()).toHaveLength(1);
});

test('a resized machine replaces the block: one block, new values', () => {
  const file = envFile(SECRETS);
  apply(file, 3828, 4);
  apply(file, 16000, 8);
  const after = fs.readFileSync(file, 'utf8');
  expect(after.match(/# >>> vigabss sizing >>>/g)).toHaveLength(1);
  expect(after.match(/^VIGABSS_DB_PRIMARY_MEMORY=/gm)).toHaveLength(1);
  expect(after).toContain('VIGABSS_DB_PRIMARY_MEMORY=5235M');
  expect(after.startsWith(SECRETS)).toBe(true);
});

test('a key the operator set is left out of the block, so theirs is the only one', () => {
  const file = envFile(`${SECRETS}DB_POOL_SIZE=35\nexport VIGABSS_APP_MEMORY = 900M\n`);
  apply(file);
  const after = fs.readFileSync(file, 'utf8');
  expect(after.match(/DB_POOL_SIZE\s*=/g)).toHaveLength(1);
  expect(after).toContain('DB_POOL_SIZE=35');
  expect(after.match(/VIGABSS_APP_MEMORY\s*=/g)).toHaveLength(1);
  expect(after).toContain('VIGABSS_DB_PRIMARY_MEMORY=');
});

test('the installer\'s own REDIS_MAXMEMORY=256mb is not a choice: Redis is sized past it', () => {
  const file = envFile(`${SECRETS}REDIS_MAXMEMORY=256mb\n`);
  apply(file, 16000, 8);
  const after = fs.readFileSync(file, 'utf8');
  expect(after).toContain('VIGABSS_REDIS_MEMORY=1047M');
  expect(after).toContain('VIGABSS_REDIS_MAXMEMORY=523mb');
});

test('a Redis cache size the operator chose keeps Redis exactly as it was', () => {
  const file = envFile(`${SECRETS}REDIS_MAXMEMORY=200mb\n`);
  apply(file, 16000, 8);
  const after = fs.readFileSync(file, 'utf8');
  expect(after).not.toMatch(/VIGABSS_REDIS_(MAX)?MEMORY=/);
  expect(after).toContain('VIGABSS_REDIS_CPUS=');
});

test('VIGABSS_SIZING=manual leaves the file exactly as it is', () => {
  const file = envFile(SECRETS);
  apply(file);
  const pinned = `VIGABSS_SIZING=manual\n${fs.readFileSync(file, 'utf8').replace('=1148M', '=2000M')}`;
  fs.writeFileSync(file, pinned);
  expect(apply(file, 16000, 8)).toMatch(/manual/);
  expect(fs.readFileSync(file, 'utf8')).toBe(pinned);
});

test('a file with no final newline does not get the block glued to its last line', () => {
  const file = envFile('DB_PASSWORD=s3cret');
  apply(file);
  expect(fs.readFileSync(file, 'utf8')).toMatch(/^DB_PASSWORD=s3cret\n# >>> vigabss sizing >>>\n/);
});

test('an unreadable machine size or a missing file never fails the deploy', () => {
  const file = envFile(SECRETS);
  bash('apply_sizing "$1"', [file], { VIGABSS_SIZING_MEMORY_MB: 'lots', VIGABSS_SIZING_CPUS: '4' });
  expect(fs.readFileSync(file, 'utf8')).toBe(SECRETS);
  bash('apply_sizing "$1"', [path.join(dir, 'absent')]);
});

test('under 2 GB the deploy says the server is too small', () => {
  const file = envFile(SECRETS);
  const err = execFileSync('bash', ['-c', 'VIGABSS_LIB_ONLY=1 source "$1"; apply_sizing "$2" 2>&1 >/dev/null', 'bash', SCRIPT, file],
    { encoding: 'utf8', env: { ...process.env, VIGABSS_SIZING_MEMORY_MB: '900', VIGABSS_SIZING_CPUS: '1' } });
  expect(err).toMatch(/less than 2 GB/);
});

test('a standby server runs no replica, so the main database gets the replica\'s share', () => {
  const file = envFile(`${SECRETS}STANDBY_MODE=1\n`);
  apply(file, 7900, 4);
  const standby = Number(/VIGABSS_DB_PRIMARY_MEMORY=(\d+)M/.exec(fs.readFileSync(file, 'utf8'))[1]);
  expect(standby).toBeGreaterThan(sizing(7900, 4).VIGABSS_DB_PRIMARY_MEMORY * 1.4);
  expect(standby + 320 + 96).toBeLessThanOrEqual(7900 - 400);
});

// ---------------------------------------------------------------------------
// The compose file and the scripts use it
// ---------------------------------------------------------------------------
test('every key the sizing writes is read by the compose file or the app, with a default', () => {
  const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.prod.yml'), 'utf8');
  const database = fs.readFileSync(path.join(ROOT, 'src/config/database.js'), 'utf8');
  for (const key of Object.keys(sizing(3828, 4))) {
    if (key === 'DB_POOL_SIZE') expect(database).toContain("'DB_POOL_SIZE'");
    else expect(compose).toContain(`\${${key}:-`);
  }
});

test('redeploy sizes before it first talks to compose, and the installer before it starts the stack', () => {
  const redeploy = fs.readFileSync(SCRIPT, 'utf8');
  const sized = redeploy.indexOf('\napply_sizing "$ENV_FILE"');
  expect(sized).toBeGreaterThan(-1);
  expect(sized).toBeLessThan(redeploy.indexOf('\ndc() {'));
  const install = fs.readFileSync(path.join(ROOT, 'install.sh'), 'utf8');
  const installSized = install.indexOf('apply_sizing "$ENV_FILE"');
  expect(installSized).toBeGreaterThan(-1);
  expect(installSized).toBeLessThan(install.indexOf('$COMPOSE pull'));
});
