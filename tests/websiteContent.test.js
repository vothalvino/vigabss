'use strict';

// Branches and notices an organization keeps for its own website (migration 058).

const fs = require('fs');
const path = require('path');

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));
jest.mock('../src/utils/businessDate', () => ({
  ...jest.requireActual('../src/utils/businessDate'),
  businessToday: () => '2026-12-07',
}));

const request = require('supertest');
const db = require('../src/config/database');
const app = require('../src/app');
const content = require('../src/services/websiteContentService');
const websiteFeed = require('../src/services/websiteFeedService');
const schemas = require('../src/middleware/schemas/organizations');
const { validate } = require('../src/middleware/validate');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

function refused(schema, body) {
  let error = null;
  validate(schema)({ body: { ...body } }, {}, (err) => { error = err || null; });
  return error !== null;
}

let seen;
function wire(rows = {}) {
  seen = [];
  db.query.mockImplementation((sql, params) => {
    seen.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    if (/^INSERT/.test(sql.trim())) return Promise.resolve([{ insertId: 31 }]);
    if (/^UPDATE/.test(sql.trim())) return Promise.resolve([{ affectedRows: rows.affected ?? 1 }]);
    if (/FROM organization_branches/.test(sql)) return Promise.resolve([rows.branches ?? []]);
    if (/FROM organization_notices/.test(sql)) return Promise.resolve([rows.notices ?? []]);
    if (/WHERE o\.website_feed_key = \?/.test(sql)) return Promise.resolve([[{ id: 7, name: 'Red Norte', locale: 'global', currency: 'MXN' }]]);
    return Promise.resolve([[]]);
  });
}

beforeEach(() => jest.clearAllMocks());

describe('keeping the lists', () => {
  test('a branch is stored for its organization, text trimmed and empty text as NULL', async () => {
    wire({ branches: [{ id: 31, name: 'Centro', show_on_website: 1, sort_order: 0 }] });
    const row = await content.create('branches', 7, { name: ' Centro ', address: '', opening_hours: 'Lunes a Viernes 9-6', map_url: 'https://maps.example/x' });
    expect(seen[0].sql).toBe('INSERT INTO organization_branches (organization_id, name, address, opening_hours, map_url) VALUES (?, ?, ?, ?, ?)');
    expect(seen[0].params).toEqual([7, 'Centro', null, 'Lunes a Viernes 9-6', 'https://maps.example/x']);
    expect(row).toEqual({ id: 31, name: 'Centro', show_on_website: true, sort_order: 0 });
  });

  test('every read, change and removal names the organization', async () => {
    wire({ branches: [{ id: 31, name: 'Centro', show_on_website: 1 }] });
    await content.list('branches', 7);
    await content.update('branches', 7, 31, { phone: '800 000 0000' });
    await content.remove('branches', 7, 31);
    for (const q of seen) expect(q.sql).toMatch(/organization_id = \?/);
    expect(seen.find(q => /^UPDATE organization_branches SET phone/.test(q.sql)).params).toEqual(['800 000 0000', 31, 7]);
    expect(seen.at(-1).sql).toMatch(/SET deleted_at = NOW\(\) WHERE id = \? AND organization_id = \? AND deleted_at IS NULL/);
  });

  test('a row of another organization is not found, and nothing is written', async () => {
    wire({ branches: [] });
    expect(await content.update('branches', 8, 31, { name: 'X' })).toBeNull();
    expect(seen.some(q => /^UPDATE/.test(q.sql))).toBe(false);
    wire({ affected: 0 });
    expect(await content.remove('notices', 8, 31)).toBe(false);
  });

  test('a notice cannot end before it starts', async () => {
    wire();
    await expect(content.create('notices', 7, { title: 'Cambio de precios', published_on: '2026-12-10', expires_on: '2026-12-01' }))
      .rejects.toMatchObject({ statusCode: 422 });
    wire({ notices: [{ id: 5, title: 'Cambio', published_on: '2026-12-10', expires_on: null, show_on_website: 1 }] });
    await expect(content.update('notices', 7, 5, { expires_on: '2026-12-09' })).rejects.toMatchObject({ statusCode: 422 });
    expect(seen.some(q => /^UPDATE/.test(q.sql))).toBe(false);
  });

  test('a name or title cannot be cleared', async () => {
    wire({ branches: [{ id: 31, name: 'Centro', show_on_website: 1 }] });
    await expect(content.update('branches', 7, 31, { name: '  ' })).rejects.toMatchObject({ statusCode: 422 });
  });

  test('an unknown list is refused', async () => {
    await expect(content.list('clients', 7)).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe('what a request may send', () => {
  test('a branch needs a name; its map link must be a web address', () => {
    expect(refused(schemas.createBranch, { name: 'Centro', map_url: 'https://maps.example/x' })).toBe(false);
    expect(refused(schemas.createBranch, { address: 'Calle 1' })).toBe(true);
    expect(refused(schemas.createBranch, { name: 'Centro', map_url: 'javascript:alert(1)' })).toBe(true);
    expect(refused(schemas.updateBranch, { phone: '800' })).toBe(false);
  });

  test('a notice needs a title and a first day written as a date', () => {
    expect(refused(schemas.createNotice, { title: 'Aviso', published_on: '2026-12-07' })).toBe(false);
    expect(refused(schemas.createNotice, { title: 'Aviso' })).toBe(true);
    expect(refused(schemas.createNotice, { title: 'Aviso', published_on: '07/12/2026' })).toBe(true);
    expect(refused(schemas.updateNotice, { expires_on: '' })).toBe(false);
  });
});

describe('the routes', () => {
  test('all eight need a sign-in', async () => {
    for (const kind of ['branches', 'notices']) {
      expect((await request(app).get(`/api/v1/organizations/7/${kind}`)).status).toBe(401);
      expect((await request(app).post(`/api/v1/organizations/7/${kind}`).send({})).status).toBe(401);
      expect((await request(app).put(`/api/v1/organizations/7/${kind}/1`).send({})).status).toBe(401);
      expect((await request(app).delete(`/api/v1/organizations/7/${kind}/1`)).status).toBe(401);
    }
  });

  test('reading needs organizations.view and changing organizations.update, on one\'s own organization', () => {
    const routes = read('src', 'routes', 'organizations.js');
    expect(routes).toMatch(/router\.get\(`\/:id\/\$\{kind\}`, orgScope, requirePermission\('organizations\.view'\), assertCallerOwnsTargetOrg/);
    for (const verb of ['post', 'put', 'delete']) {
      expect(routes).toMatch(new RegExp(`router\\.${verb}\\(\`/:id/\\$\\{kind\\}[^,]*, orgScope, requirePermission\\('organizations\\.update'\\), assertCallerOwnsTargetOrg`));
    }
  });
});

describe('in the website feed', () => {
  test('branches marked for the website, and notices in force today', async () => {
    wire({
      branches: [{ name: 'Centro', address: 'Calle 1', city: null, state: null, zip_code: null, phone: null, opening_hours: 'L-V 9-6', map_url: 'ftp://x' }],
      notices: [{ title: 'Cambio de precios', body: null, published_on: '2026-12-01', expires_on: null }],
    });
    const data = await websiteFeed.feed('A'.repeat(43));
    expect(data.branches).toEqual([{ name: 'Centro', address: 'Calle 1', city: null, state: null, zip_code: null, phone: null, opening_hours: 'L-V 9-6', map_url: null }]);
    expect(data.notices).toEqual([{ title: 'Cambio de precios', body: null, published_on: '2026-12-01', expires_on: null }]);
    const branches = seen.find(q => /FROM organization_branches/.test(q.sql));
    expect(branches.sql).toMatch(/organization_id = \? AND show_on_website = 1 AND deleted_at IS NULL/);
    const notices = seen.find(q => /FROM organization_notices/.test(q.sql));
    expect(notices.sql).toMatch(/show_on_website = 1 AND deleted_at IS NULL AND published_on <= \? AND \(expires_on IS NULL OR expires_on >= \?\)/);
    expect(notices.params).toEqual([7, '2026-12-07', '2026-12-07']);
  });
});

test('migration 058, its rollback and schema.sql agree', () => {
  const migration = read('database', 'migrations', '058_website_branches_notices.sql');
  const schema = read('database', 'schema.sql');
  const rollback = read('database', 'rollbacks', '058_website_branches_notices.sql');
  for (const table of ['organization_branches', 'organization_notices']) {
    const created = migration.slice(migration.indexOf(`CREATE TABLE IF NOT EXISTS ${table}`)).split('ENGINE=InnoDB')[0];
    expect(schema).toContain(created);
    expect(rollback).toMatch(new RegExp(`DROP TABLE IF EXISTS ${table}`));
  }
});
