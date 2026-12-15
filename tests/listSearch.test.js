'use strict';
// `search` on the ticket, service order and work order lists.

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(),
  withPrimaryContext: (fn) => fn(),
}));
jest.mock('../src/middleware/auth', () => ({
  authenticate: (req, _res, next) => { req.user = { id: 1, role: 'admin', organization_id: 10 }; next(); },
}));
jest.mock('../src/middleware/orgScope', () => ({ orgScope: (req, _res, next) => { req.orgId = 10; next(); } }));
jest.mock('../src/middleware/rbac', () => ({
  requirePermission: () => (_req, _res, next) => next(),
  userHasPermission: jest.fn(async () => true),
}));

const express = require('express');
const request = require('supertest');
const db = require('../src/config/database');

function appFor(routePath) {
  const app = express();
  app.use(express.json());
  app.use('/x', require(routePath));
  return app;
}

function listSql() {
  return db.query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params })).filter((c) => /LIMIT/.test(c.sql));
}

beforeEach(() => {
  jest.clearAllMocks();
  db.query.mockImplementation(async (sql) => (/COUNT\(\*\)/.test(String(sql)) ? [[{ total: 0 }]] : [[]]));
});

test('tickets: search matches the subject, the number or the client name, inside the organization', async () => {
  const res = await request(appFor('../src/routes/tickets')).get('/x?search=slow%20link');
  expect(res.status).toBe(200);
  const [{ sql, params }] = listSql();
  expect(sql).toMatch(/subject LIKE \?/);
  expect(sql).toMatch(/sc\.organization_id = tickets\.organization_id/);
  expect(params).toEqual([10, '%slow link%', 'slow link', '%slow link%']);
});

test('service orders: search matches the order number, client or prospect', async () => {
  const res = await request(appFor('../src/routes/serviceOrders')).get('/x?search=roble');
  expect(res.status).toBe(200);
  const [{ sql, params }] = listSql();
  expect(sql).toMatch(/so\.order_number LIKE \?/);
  expect(sql).toMatch(/FROM leads sl/);
  expect(params).toEqual([10, '%roble%', 'roble', '%roble%', '%roble%']);
});

test('work orders: search matches the title, the number or the client name', async () => {
  const res = await request(appFor('../src/routes/workOrders')).get('/x?search=antenna');
  expect(res.status).toBe(200);
  const [{ sql, params }] = listSql();
  expect(sql).toMatch(/wo\.title LIKE \?/);
  expect(params).toEqual([10, '%antenna%', 'antenna', '%antenna%']);
});

test('inventory items: search matches the name, SKU, maker or model, and counts the same rows', async () => {
  const res = await request(appFor('../src/routes/inventory')).get('/x/items?search=lite');
  expect(res.status).toBe(200);
  const calls = db.query.mock.calls.map(([sql, params]) => ({ sql: String(sql), params })).filter((c) => /inventory_items i/.test(c.sql));
  expect(calls).toHaveLength(2);
  for (const c of calls) {
    expect(c.sql).toMatch(/i\.name LIKE \? OR i\.sku LIKE \?/);
    expect(c.params).toEqual([10, '%lite%', '%lite%', '%lite%', '%lite%']);
  }
});
