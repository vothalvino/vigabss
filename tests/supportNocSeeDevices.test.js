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

describe('migration 075 — Support lead and Technician lead', () => {
  const sql = read('migrations', '075_support_and_technician_leads.sql');
  const extras = (role) => {
    const block = sql.split('INSERT IGNORE INTO role_permissions').find(b => b.includes('p.name IN') && b.includes(`r.name = '${role}'`));
    return [...block.slice(block.indexOf('p.name IN'), block.indexOf('WHERE')).matchAll(/'([a-z_.]+)'/g)].map(m => m[1]);
  };

  test('both groups are created once and are built-in', () => {
    for (const role of ['support_lead', 'technician_lead']) {
      expect(sql).toMatch(new RegExp(`SELECT '${role}',[^\\n]+, 1\\n\\s+FROM DUAL\\n\\s+WHERE NOT EXISTS \\(SELECT 1 FROM roles WHERE name = '${role}'\\)`));
    }
  });

  test('each lead starts from its team and can see devices', () => {
    expect(sql).toMatch(/base\.name = 'support'[\s\S]+?ld\.name = 'support_lead'/);
    expect(sql).toMatch(/base\.name = 'technician'[\s\S]+?ld\.name = 'technician_lead'/);
    expect(extras('support_lead')).toEqual(['devices.view', 'reports.generate', 'reports.export', 'ticket_attachments.delete']);
    expect(extras('technician_lead')).toEqual([
      'devices.view', 'reports.generate', 'reports.export',
      'work_orders.create', 'work_orders.delete',
      'work_order_attachments.delete', 'work_order_materials.delete',
      'installations.start', 'speed_tests.approve']);
  });

  test('no alias is a MySQL reserved word', () => {
    expect(sql).not.toMatch(/\broles lead\b/);
  });

  test('the rollback moves people back to the team before removing the groups', () => {
    const down = read('rollbacks', '075_support_and_technician_leads.sql');
    expect(down.indexOf('UPDATE users')).toBeLessThan(down.indexOf('DELETE FROM roles'));
  });
});
