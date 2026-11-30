// =============================================================================
// The database replica actually becomes a replica
// =============================================================================
// replica.cnf used to set super-read-only. The MySQL image creates the root
// password, the database and the application user on first start, and that
// setting refused the first of those statements: the container restarted on a
// half-made data directory and ran from then on as an empty server with a
// passwordless root, never replicating. Nothing reported it.
// =============================================================================

const fs = require('fs');
const path = require('path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const settings = (cnf) => cnf.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');

test('replica.cnf does not make the server read-only before it is set up', () => {
  expect(settings(read('mysql/replica.cnf'))).not.toMatch(/read-only/);
});

describe('init-replica.sh', () => {
  const script = read('mysql/init-replica.sh');

  test('copies the databases from the primary with its GTID position, since old binary logs expire', () => {
    expect(script).toMatch(/RESET BINARY LOGS AND GTIDS/);
    expect(script).toMatch(/mysqldump[\s\S]*--single-transaction --set-gtid-purged=ON/);
    expect(script.indexOf('RESET BINARY LOGS AND GTIDS')).toBeLessThan(script.indexOf('mysqldump -h'));
  });

  test('turns read-only on persistently, after replication is configured', () => {
    const configured = script.indexOf('CHANGE REPLICATION SOURCE TO');
    const readOnly = script.indexOf('SET PERSIST super_read_only = ON');
    expect(configured).toBeGreaterThan(script.indexOf('mysqldump -h'));
    expect(readOnly).toBeGreaterThan(configured);
  });
});

test('redeploy rebuilds a replica that was never initialised, and only that one', () => {
  const redeploy = read('redeploy.sh');
  const start = redeploy.indexOf('rebuild_uninitialised_replica() {');
  expect(start).toBeGreaterThan(-1);
  const body = redeploy.slice(start, redeploy.indexOf('\n}\n', start));
  // Both proofs of the broken state come before anything is removed.
  const passwordless = body.indexOf("mysql -u root --protocol=SOCKET -e 'SELECT 1'");
  const noDatabase = body.indexOf('grep -qx "$MYSQL_DATABASE"');
  const removal = body.indexOf('docker volume rm');
  expect(passwordless).toBeGreaterThan(-1);
  expect(noDatabase).toBeGreaterThan(passwordless);
  expect(removal).toBeGreaterThan(noDatabase);
  // After the configuration reload, before the backup and the migrations.
  const call = redeploy.indexOf('\nrebuild_uninitialised_replica\n');
  expect(call).toBeGreaterThan(redeploy.indexOf('if ! reload_database_config; then'));
  expect(call).toBeLessThan(redeploy.indexOf('preMigrationBackup.js'));
});
