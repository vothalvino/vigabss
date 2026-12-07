'use strict';

// The read-only feed an operator's own website loads (migration 057).

const fs = require('fs');
const path = require('path');

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));

const request = require('supertest');
const db = require('../src/config/database');
const app = require('../src/app');
const websiteFeed = require('../src/services/websiteFeedService');
const planSchemas = require('../src/middleware/schemas/plans');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
const KEY = 'A'.repeat(43);

const ORG = {
  id: 7, name: 'Red Norte', locale: 'MX', email: 'hola@isp.example', phone: '800 000 0000', address: 'Calle 1',
  city: 'Jiménez', state: 'Chihuahua', zip_code: '33980', country: 'MX', currency: 'MXN',
  website: 'https://isp.example', online_payment_url: 'javascript:alert(1)', map_url: '',
  profeco_registro: '123-2026', carta_derechos_url: null,
  codigo_practicas_url: 'https://isp.example/practicas', codigo_etica_url: 'ftp://isp.example/etica',
};
const PLAN = {
  name: 'Hogar 100', description: '', download_speed_mbps: 100, upload_speed_mbps: 100, data_cap_gb: null,
  price: '399.00', currency: 'MXN', billing_cycle: 'monthly', access_technology: 'ftth', service_class: 'shared',
  tariff_registration_number: ' 1967810 ',
};

function wire({ org = ORG, plans = [PLAN] } = {}) {
  const seen = [];
  db.query.mockImplementation((sql, params) => {
    seen.push({ sql, params });
    if (/WHERE o\.website_feed_key = \?/.test(sql)) return Promise.resolve([org ? [org] : []]);
    if (/FROM plans/.test(sql)) return Promise.resolve([plans]);
    if (/^UPDATE organizations SET website_feed_key/.test(sql)) return Promise.resolve([{ affectedRows: 1 }]);
    if (/SELECT website_feed_key FROM organizations/.test(sql)) return Promise.resolve([[{ website_feed_key: KEY }]]);
    return Promise.resolve([[]]);
  });
  return seen;
}

beforeEach(() => jest.clearAllMocks());

describe('reading the feed', () => {
  test('no session is needed, any origin may read it and it can be cached', async () => {
    wire();
    const res = await request(app).get(`/api/v1/public/site/${KEY}`).set('Origin', 'https://isp.example');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('*');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.body.data.organization.name).toBe('Red Norte');
  });

  test('plans carry the tariff registration number and nothing internal', async () => {
    wire();
    const { plans } = await websiteFeed.feed(KEY);
    expect(plans).toEqual([{
      name: 'Hogar 100', description: null, download_speed_mbps: 100, upload_speed_mbps: 100, data_cap_gb: null,
      price: '399.00', currency: 'MXN', billing_cycle: 'monthly', access_technology: 'ftth', service_class: 'shared',
      tariff_registration_number: '1967810',
    }]);
  });

  test('only active plans marked for the website, of that organization', async () => {
    const seen = wire();
    await websiteFeed.feed(KEY);
    const query = seen.find(q => /FROM plans/.test(q.sql));
    expect(query.sql).toMatch(/organization_id = \? AND show_on_website = 1 AND status = 'active' AND deleted_at IS NULL/);
    expect(query.params).toEqual([7]);
  });

  test('only web addresses leave; anything else is left out', async () => {
    wire();
    const data = await websiteFeed.feed(KEY);
    expect(data.organization.website).toBe('https://isp.example');
    expect(data.organization.online_payment_url).toBeNull();
    expect(data.organization.map_url).toBeNull();
    expect(data.legal).toEqual({
      profeco_registro: '123-2026', carta_derechos_url: null,
      codigo_practicas_url: 'https://isp.example/practicas', codigo_etica_url: null,
    });
  });

  test('an organization outside Mexico has no legal links', async () => {
    wire({ org: { ...ORG, locale: 'global' } });
    expect((await websiteFeed.feed(KEY)).legal).toBeNull();
  });

  test('the organization must be active and not deleted', async () => {
    const seen = wire();
    await websiteFeed.feed(KEY);
    expect(seen[0].sql).toMatch(/o\.deleted_at IS NULL AND o\.status = 'active'/);
  });

  test.each(['short', `${'A'.repeat(42)}!`, 'A'.repeat(44)])('a malformed key (%s) is not looked up', async (key) => {
    wire();
    const res = await request(app).get(`/api/v1/public/site/${encodeURIComponent(key)}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('FEED_NOT_FOUND');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(db.query).not.toHaveBeenCalled();
  });

  test('an unknown key answers 404 with no detail', async () => {
    wire({ org: null });
    const res = await request(app).get(`/api/v1/public/site/${KEY}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'FEED_NOT_FOUND', message: 'Not found' } });
  });
});

describe('the feed address', () => {
  test('a new key is random, 43 characters, and replaces the one before', async () => {
    const seen = wire();
    const first = await websiteFeed.createKey(7);
    const second = await websiteFeed.createKey(7);
    expect(first.path).toMatch(/^\/api\/v1\/public\/site\/[A-Za-z0-9_-]{43}$/);
    expect(second.path).not.toBe(first.path);
    expect(seen[0].params[1]).toBe(7);
    expect(websiteFeed.KEY_PATTERN.test(seen[0].params[0])).toBe(true);
  });

  test('turning it off clears the key', async () => {
    const seen = wire();
    expect(await websiteFeed.removeKey(7)).toEqual({ enabled: false, path: null });
    expect(seen[0].sql).toMatch(/SET website_feed_key = NULL/);
  });

  test('the state names the path while it is on', async () => {
    wire();
    expect(await websiteFeed.state(7)).toEqual({ enabled: true, path: `/api/v1/public/site/${KEY}` });
  });

  test('staff routes need a sign-in', async () => {
    for (const method of ['get', 'post', 'delete']) {
      expect((await request(app)[method]('/api/v1/organizations/7/website-feed')).status).toBe(401);
    }
  });

  test('changing it needs organizations.update on one\'s own organization', () => {
    const routes = read('src', 'routes', 'organizations.js');
    expect(routes).toMatch(/router\.post\('\/:id\/website-feed', orgScope, requirePermission\('organizations\.update'\), assertCallerOwnsTargetOrg/);
    expect(routes).toMatch(/router\.delete\('\/:id\/website-feed', orgScope, requirePermission\('organizations\.update'\), assertCallerOwnsTargetOrg/);
  });
});

describe('marking a plan for the website', () => {
  test('creating and changing a plan take the mark', () => {
    const withField = Object.values(planSchemas).filter(s => s && s.show_on_website);
    expect(withField).toHaveLength(3);
    for (const s of withField) expect(s.show_on_website.type).toBe('boolean');
    expect(read('src', 'models', 'Plan.js')).toMatch(/'show_on_website'/);
  });

  test('migration 057, its rollback and schema.sql agree', () => {
    const migration = read('database', 'migrations', '057_website_feed.sql');
    const schema = read('database', 'schema.sql');
    expect(migration).toMatch(/ADD COLUMN website_feed_key CHAR\(43\)/);
    expect(migration).toMatch(/ADD UNIQUE KEY uq_organizations_website_feed_key/);
    expect(migration).toMatch(/ADD COLUMN show_on_website TINYINT\(1\) NOT NULL DEFAULT 0/);
    expect(schema).toMatch(/website_feed_key\s+CHAR\(43\)/);
    expect(schema).toMatch(/UNIQUE KEY uq_organizations_website_feed_key/);
    expect(schema).toMatch(/show_on_website TINYINT\(1\) NOT NULL DEFAULT 0/);
    const rollback = read('database', 'rollbacks', '057_website_feed.sql');
    expect(rollback).toMatch(/DROP COLUMN website_feed_key/);
    expect(rollback).toMatch(/DROP COLUMN show_on_website/);
  });
});
