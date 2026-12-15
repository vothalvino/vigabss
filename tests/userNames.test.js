'use strict';
// Staff names beside the user ids of a list (middleware/userNames).

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
const db = require('../src/config/database');
const { attachUserNames, withUserNames } = require('../src/middleware/userNames');

beforeEach(() => jest.resetAllMocks());

test('adds <field>_name for the users in the rows, with one query', async () => {
  db.query.mockResolvedValue([[{ id: 4, name: 'Billing Agent', email: 'agent@test.com' }, { id: 6, name: '', email: 'second@test.com' }]]);
  const rows = [{ id: 1, opened_by: 4 }, { id: 2, opened_by: 6 }, { id: 3, opened_by: null }, { id: 4, opened_by: 9 }];
  await attachUserNames(rows, ['opened_by']);
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query.mock.calls[0][1]).toEqual([4, 6, 9]);
  expect(rows.map((r) => r.opened_by_name)).toEqual(['Billing Agent', 'second@test.com', null, null]);
});

test('reads nothing when no row names a user', async () => {
  await attachUserNames([{ id: 1, opened_by: null }], ['opened_by']);
  expect(db.query).not.toHaveBeenCalled();
});

test('the middleware names the users of a list response and leaves errors alone', async () => {
  db.query.mockResolvedValue([[{ id: 4, name: 'Billing Agent', email: null }]]);
  const sent = [];
  const res = { statusCode: 200, json(body) { sent.push(body); return this; } };
  await new Promise((resolve) => {
    withUserNames('requested_by')({}, res, () => {
      res.json({ data: [{ id: 1, requested_by: 4 }] });
      setTimeout(resolve, 0);
    });
  });
  expect(sent[0].data[0].requested_by_name).toBe('Billing Agent');

  const errRes = { statusCode: 404, json(body) { sent.push(body); return this; } };
  withUserNames('requested_by')({}, errRes, () => errRes.json({ error: { message: 'no' } }));
  expect(sent[1]).toEqual({ error: { message: 'no' } });
});

test('a failed name lookup still sends the list', async () => {
  db.query.mockRejectedValue(new Error('db down'));
  const sent = [];
  const res = { statusCode: 200, json(body) { sent.push(body); return this; } };
  await new Promise((resolve) => {
    withUserNames('opened_by')({}, res, () => { res.json({ data: [{ id: 1, opened_by: 4 }] }); setTimeout(resolve, 0); });
  });
  expect(sent).toHaveLength(1);
});
