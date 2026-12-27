// =============================================================================
// Permission areas — the map behind the simple user-group editor
// =============================================================================
// Every permission an install has must sit in an area (or a new one would be
// invisible in the simple editor and handed to nobody), the built-in groups'
// simple choices must read back as themselves, and migration 077 must hold
// exactly the lists those choices stand for.
// Pure file parsing: no database, no app boot.
// =============================================================================
'use strict';

const fs = require('fs');
const path = require('path');
const { baselineRows } = require('./helpers/baseline');
const areas = require('../src/services/permissionAreas');

const MIGRATIONS = path.join(__dirname, '..', 'database', 'migrations');
const FILE = '077_simple_user_groups.sql';

/** Every permission slug seeded by the baseline and the migrations up to `upto`. */
function catalogue(upto) {
  const seeded = new Set(baselineRows('permissions').map((row) => row.name));
  const files = fs.readdirSync(MIGRATIONS).filter((f) => /^\d+_.*\.sql$/.test(f) && !f.startsWith('001_')).sort();
  for (const file of files) {
    if (upto && file.slice(0, 3) > upto) break;
    const sql = fs.readFileSync(path.join(MIGRATIONS, file), 'utf8');
    for (const block of sql.matchAll(/INSERT\s+(?:IGNORE\s+)?INTO\s+`?permissions`?\s*\([^)]*\)\s*VALUES([\s\S]*?);/gi)) {
      for (const [, slug] of block[1].matchAll(/\(\s*'([A-Za-z0-9_.]+)'/g)) seeded.add(slug);
    }
    for (const m of sql.matchAll(/INSERT\s+(?:IGNORE\s+)?INTO\s+`?permissions`?\s*\([^)]*\)\s*SELECT\s*'([A-Za-z0-9_.]+)'/gi)) {
      seeded.add(m[1]);
    }
  }
  return [...seeded].sort();
}

const ALL = catalogue();

describe('every permission has an area', () => {
  test('sanity: the catalogue is the real one', () => {
    expect(ALL.length).toBeGreaterThan(800);
  });

  test('no seeded permission is left unassigned', () => {
    // A new permission prefix must be added to AREA_PREFIXES (or OVERRIDES)
    // in src/services/permissionAreas.js.
    expect(ALL.filter((slug) => !areas.classify(slug))).toEqual([]);
  });

  test('levels are see, manage or a switch, in a known area', () => {
    const levels = new Set(['see', 'manage', ...areas.SWITCHES]);
    const known = new Set([...areas.AREAS, areas.FENCED]);
    const bad = ALL.filter((slug) => {
      const c = areas.classify(slug);
      return !levels.has(c.level) || !known.has(c.area);
    });
    expect(bad).toEqual([]);
  });

  test('looking is "see", changing is "manage", and the sensitive actions are switches', () => {
    expect(areas.classify('clients.view')).toEqual({ area: 'clients', level: 'see' });
    expect(areas.classify('clients.update')).toEqual({ area: 'clients', level: 'manage' });
    expect(areas.classify('clients.delete')).toEqual({ area: 'clients', level: 'delete' });
    expect(areas.classify('invoices.export')).toEqual({ area: 'billing', level: 'export' });
    expect(areas.classify('speed_tests.approve')).toEqual({ area: 'work_orders', level: 'approve' });
    expect(areas.classify('devices.reboot')).toEqual({ area: 'devices', level: 'restart' });
    expect(areas.classify('audit_logs.view')).toEqual({ area: 'settings', level: 'audit_log' });
    expect(areas.classify('reports.technicians')).toEqual({ area: 'reports', level: 'technicians_report' });
    expect(areas.classify('tickets.view_billing').area).toBe('billing');
    expect(areas.classify('reseller_app.collect').area).toBe(areas.FENCED);
    expect(areas.classify('brand_new_module.view')).toBeNull();
  });

  test('what an area brings along exists and is never a switch action', () => {
    const known = new Set(ALL);
    for (const area of areas.AREAS) {
      for (const slug of [...areas.EXTRAS[area].see, ...areas.EXTRAS[area].manage]) {
        expect(known.has(slug)).toBe(true);
        expect(areas.SWITCHES).not.toContain(areas.classify(slug).level);
      }
      for (const slug of areas.EXTRAS[area].see) expect(areas.classify(slug).level).toBe('see');
    }
    for (const slug of areas.ALWAYS) expect(known.has(slug)).toBe(true);
  });
});

describe('expand and describe', () => {
  test('See gives the looking permissions and what the pages need from other areas', () => {
    const list = areas.expand({ areas: { monitoring: 'see' }, switches: {} }, ALL);
    expect(list).toEqual(expect.arrayContaining(['noc.view', 'outages.view', 'devices.view', 'users.view']));
    expect(list).not.toContain('outages.create');
    expect(list).not.toContain('devices.update');
    // The device list came along; the Devices row still reads "No access".
    expect(areas.describe(list, ALL).areas).toMatchObject({ monitoring: 'see', devices: 'none' });
  });

  test('Manage leaves out delete, export and approve unless their switch is on', () => {
    const plain = areas.expand({ areas: { work_orders: 'manage' }, switches: {} }, ALL);
    expect(plain).toEqual(expect.arrayContaining(['work_orders.create', 'work_orders.update']));
    expect(plain).not.toContain('work_orders.delete');
    expect(plain).not.toContain('speed_tests.approve');
    const full = areas.expand({ areas: { work_orders: 'manage', clients: 'see' }, switches: { delete: true, approve: true, export: true } }, ALL);
    expect(full).toEqual(expect.arrayContaining(['work_orders.delete', 'speed_tests.approve', 'clients.export']));
    // Delete reaches only areas set to Manage.
    expect(full).not.toContain('clients.delete');
  });

  test('restart and the audit log are on or off whatever the rows say', () => {
    const list = areas.expand({ areas: { tickets: 'see' }, switches: { restart: true, audit_log: true } }, ALL);
    expect(list).toEqual(expect.arrayContaining(['devices.reboot', 'audit_logs.view']));
  });

  test('an empty choice is an empty list', () => {
    expect(areas.expand({ areas: {}, switches: {} }, ALL)).toEqual([]);
  });

  test('a custom row and an undecided switch keep what the group holds; fenced grants are carried over', () => {
    const held = ['clients.view', 'clients.delete', 'webauthn.view', 'reseller_app.use', 'invoices.view', 'invoices.export'];
    const before = areas.describe(held, ALL);
    expect(before.areas.clients).toBe('custom');
    const list = areas.expand({ areas: { clients: 'custom', tickets: 'see' }, switches: { export: null } }, ALL, held);
    expect(list).toEqual(expect.arrayContaining(['clients.view', 'clients.delete', 'webauthn.view', 'reseller_app.use', 'tickets.view']));
    expect(list).not.toContain('clients.update');
    // Billing was set to no access, so its permissions go.
    expect(list).not.toContain('invoices.view');
    expect(list).not.toContain('invoices.export');
  });

  test('a list that matches no level reads as custom', () => {
    const d = areas.describe(['clients.view', 'clients.update'], ALL);
    expect(d.areas.clients).toBe('custom');
    expect(d.areas.billing).toBe('none');
  });
});

describe('built-in groups', () => {
  const lists = Object.fromEntries(Object.entries(areas.PRESETS).map(([name, choice]) => [name, areas.expand(choice, ALL)]));

  test('each reads back as its own simple choice, with no custom row', () => {
    for (const [name, choice] of Object.entries(areas.PRESETS)) {
      const d = areas.describe(lists[name], ALL);
      for (const area of areas.AREAS) expect([name, area, d.areas[area]]).toEqual([name, area, choice.areas[area] || 'none']);
      expect([name, d.switches]).toEqual([name, choice.switches]);
    }
  });

  test('technicians see no invoices, payments, balances or cashier', () => {
    for (const name of ['technician', 'technician_lead']) {
      const money = lists[name].filter((slug) => ['billing', 'cashier'].includes(areas.classify(slug).area));
      expect(money).toEqual([]);
    }
  });

  test('Support and Support lead restart equipment; every Support member moves and closes tickets', () => {
    for (const name of ['support', 'support_lead']) {
      expect(lists[name]).toEqual(expect.arrayContaining(['devices.reboot', 'devices.view', 'tickets.update', 'tickets.create']));
    }
    expect(lists.support).not.toContain('tickets.delete');
    expect(lists.support_lead).toEqual(expect.arrayContaining(['tickets.delete', 'reports.view', 'reports.export']));
  });

  test('Read only has no audit log and no settings; the audit-log group is the audit log alone', () => {
    expect(lists.readonly).not.toContain('audit_logs.view');
    expect(lists.readonly.filter((slug) => areas.classify(slug).area === 'settings' && !areas.ALWAYS.includes(slug))).toEqual([]);
    expect(lists.readonly.filter((slug) => ['manage', 'delete', 'approve'].includes(areas.classify(slug).level))).toEqual([]);
    expect(lists.auditor).toEqual(['audit_logs.view', ...areas.ALWAYS].sort());
  });

  test('Office is one group over clients and billing, without deleting or approving', () => {
    expect(lists.billing).toEqual(expect.arrayContaining(['clients.create', 'contracts.update', 'invoices.create', 'payments.create', 'cash_reconciliation.create']));
    expect(lists.billing).not.toContain('payments.delete');
    expect(lists.billing).not.toContain('cash_reconciliation.approve');
  });

  test('only the technician lead has the Technicians report, and without the audit log', () => {
    expect(Object.keys(lists).filter((name) => lists[name].includes('reports.technicians'))).toEqual(['technician_lead']);
    expect(lists.technician_lead).not.toContain('audit_logs.view');
    const sql = fs.readFileSync(path.join(MIGRATIONS, '080_technicians_report_permission.sql'), 'utf8');
    expect(sql).toMatch(/r\.name IN \('admin', 'manager', 'technician_lead'\)\s+AND r\.is_system = 1;/);
  });

  test('a lead holds everything its team holds', () => {
    expect(lists.support.filter((slug) => !lists.support_lead.includes(slug))).toEqual([]);
    expect(lists.technician.filter((slug) => !lists.technician_lead.includes(slug))).toEqual([]);
  });
});

describe('migration 077', () => {
  const sql = fs.readFileSync(path.join(MIGRATIONS, FILE), 'utf8').replace(/--.*$/gm, '');
  // The lists were written from the permissions that existed when 077 was
  // made; a later permission reaches a group through its own migration.
  const at077 = catalogue('076');

  test.each(Object.keys(areas.PRESETS))('%s is set to exactly its simple choice', (name) => {
    const insert = sql.match(new RegExp(`INSERT IGNORE INTO role_permissions[^;]*?p\\.name IN \\(([^)]*)\\)[^;]*?r\\.name = '${name}' AND r\\.is_system = 1;`));
    expect(insert).not.toBeNull();
    const listed = [...insert[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(listed).toEqual(areas.expand(areas.PRESETS[name], at077));
    // Everything else the group held goes first, except the fenced grants.
    expect(sql).toMatch(new RegExp(`DELETE rp FROM role_permissions rp\\s+JOIN roles r ON r\\.id = rp\\.role_id AND r\\.name = '${name}' AND r\\.is_system = 1\\s+JOIN permissions p ON p\\.id = rp\\.permission_id\\s+WHERE p\\.name NOT REGEXP '\\^\\(reseller_app\\|reseller_portal\\|carrier_app\\|webauthn\\)\\[\\.\\]';`));
  });

  test('it leaves the administrator, manager and fenced groups alone', () => {
    for (const name of ['admin', 'super_admin', 'manager', 'reseller_admin', 'collector', 'carrier']) {
      expect(sql).not.toMatch(new RegExp(`r\\.name = '${name}'`));
    }
  });

  test('people in the auditor group move to Read only and keep the audit log beside it', () => {
    const extra = sql.indexOf('INSERT IGNORE INTO user_extra_groups');
    const move = sql.indexOf('SET u.group_id = ro.id');
    expect(extra).toBeGreaterThan(-1);
    expect(move).toBeGreaterThan(extra);
  });

  test('the rollback says what it cannot restore', () => {
    const rollback = fs.readFileSync(path.join(MIGRATIONS, '..', 'rollbacks', FILE), 'utf8');
    expect(rollback).toMatch(/NOT rebuilt/);
    expect(rollback).toMatch(/SET u\.group_id = a\.id/);
  });
});
