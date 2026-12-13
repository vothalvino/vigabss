// =============================================================================
// MySQL has to fit in its container
// =============================================================================
// The database containers are limited to a fixed amount of memory. mysqld
// allocates its buffer pool and log buffer up front and, with the performance
// schema on, a few hundred megabytes more. Configured for more than the limit
// allows, it is killed by the kernel whenever it fills up: on a 1 GB limit
// with a 512M pool, about twice a day. This pins the budget so a later edit
// of either file cannot put it back.
// =============================================================================

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const compose = fs.readFileSync(path.join(ROOT, 'docker-compose.prod.yml'), 'utf8');

const MB = { K: 1 / 1024, M: 1, G: 1024 };
const megabytes = (value) => {
  const m = /^(\d+(?:\.\d+)?)\s*([KMG])/i.exec(String(value).trim());
  if (!m) throw new Error(`not a size: ${value}`);
  return Number(m[1]) * MB[m[2].toUpperCase()];
};
const setting = (cnf, name) => {
  const m = new RegExp(`^${name}\\s*=\\s*(\\S+)`, 'm').exec(cnf);
  return m ? m[1] : null;
};
/** The memory limit of one compose service, in megabytes. */
function limitOf(service) {
  const start = compose.indexOf(`\n  ${service}:\n`);
  expect(start).toBeGreaterThan(-1);
  const body = compose.slice(start + 1, compose.indexOf('\n  # ──', start + 10));
  // The limit is sized to the machine by redeploy.sh; the value after ":-" is
  // the one that applies with the shipped mysql/*.cnf.
  const m = /limits:\s*\n\s*cpus:[^\n]*\n\s*memory:\s*\$\{VIGABSS_[A-Z_]+:-([^}]+)\}/.exec(body);
  expect(m).not.toBeNull();
  return megabytes(m[1]);
}

describe.each([
  ['db-primary', 'primary.cnf'],
  ['db-replica', 'replica.cnf'],
])('%s', (service, file) => {
  const cnf = fs.readFileSync(path.join(ROOT, 'mysql', file), 'utf8');
  const limit = limitOf(service);
  const pool = megabytes(setting(cnf, 'innodb-buffer-pool-size'));
  const logBuffer = megabytes(setting(cnf, 'innodb-log-buffer-size'));

  test('what mysqld allocates up front leaves at least half the container free', () => {
    expect(pool + logBuffer).toBeLessThanOrEqual(limit / 2);
  });

  test('the performance schema is off: it costs a quarter of the container and nothing reads it', () => {
    expect(setting(cnf, 'performance-schema')).toBe('OFF');
  });

  test('the buffer pool is still a useful size', () => {
    expect(pool).toBeGreaterThanOrEqual(256);
  });

  test('the table caches are bounded: the default of 4000 open tables grew to hundreds of megabytes', () => {
    expect(Number(setting(cnf, 'table-open-cache'))).toBeLessThanOrEqual(800);
    expect(Number(setting(cnf, 'table-definition-cache'))).toBeLessThanOrEqual(800);
  });

  test('pool, log buffer, table cache and prepared statements together leave half the container free', () => {
    // Measured on MySQL 8.4 with this schema: about 75 KB per prepared
    // statement and, as an allowance, 100 KB per cached table handle.
    const database = fs.readFileSync(path.join(ROOT, 'src', 'config', 'database.js'), 'utf8');
    const perConnection = Number(/'DB_MAX_PREPARED_STATEMENTS', (\d+)\)/.exec(database)[1]);
    const poolSize = (name) => Number(new RegExp(`'${name}', (\\d+)\\)`).exec(database)[1]);
    const connections = poolSize('DB_POOL_SIZE') + poolSize('DB_LOCK_POOL_SIZE') + poolSize('DB_ACCOUNTING_POOL_SIZE');
    const statements = connections * perConnection * 0.075;
    const tables = Number(setting(cnf, 'table-open-cache')) * 0.1;
    expect(pool + logBuffer + statements + tables).toBeLessThanOrEqual(limit / 2);
  });
});

test('redeploy applies a changed database configuration, since mysqld reads it only at start', () => {
  const redeploy = fs.readFileSync(path.join(ROOT, 'redeploy.sh'), 'utf8');
  expect(redeploy).toMatch(/reload_database_config\(\) \{/);
  // Only once the app is drained, and before anything is backed up or migrated.
  const drained = redeploy.indexOf('dc stop -t 30 app');
  const reload = redeploy.indexOf('if ! reload_database_config; then');
  const backup = redeploy.indexOf('preMigrationBackup.js');
  expect(drained).toBeGreaterThan(-1);
  expect(reload).toBeGreaterThan(drained);
  expect(backup).toBeGreaterThan(reload);
});

test('redeploy compares the settings, not the comments: the header carries the release version', () => {
  const redeploy = fs.readFileSync(path.join(ROOT, 'redeploy.sh'), 'utf8');
  const start = redeploy.indexOf('reload_database_config() {');
  const body = redeploy.slice(start, redeploy.indexOf('\n}\n', start));
  expect(body.match(/grep -Ev '\^\[\[:space:\]\]\*\(#\|\$\)'/g)).toHaveLength(2);
  expect(body).not.toMatch(/sha256sum "/);
});
