// Support and NOC operators troubleshoot service, so they hold devices.view.
// The grant is a plain role_permissions row (it can be unticked on the role),
// added by migration 074. Pure file parsing — no DB, no app boot.
const fs = require('fs');
const path = require('path');

const read = (dir, file) => fs.readFileSync(path.join(__dirname, '..', 'database', dir, file), 'utf8');

test('migration 074 grants devices.view to support and noc_operator, and only that', () => {
  const sql = read('migrations', '074_support_noc_see_devices.sql');
  expect(sql).toMatch(/INSERT IGNORE INTO role_permissions/);
  expect(sql).toMatch(/p\.name = 'devices\.view'/);
  expect(sql).toMatch(/r\.name IN \('support', 'noc_operator'\)/);
  expect(sql).toMatch(/r\.is_system = 1/);
  expect(sql.match(/INSERT/g)).toHaveLength(1);
});

test('the rollback removes the same two grants', () => {
  const sql = read('rollbacks', '074_support_noc_see_devices.sql');
  expect(sql).toMatch(/p\.name = 'devices\.view' AND r\.name IN \('support', 'noc_operator'\)/);
});
