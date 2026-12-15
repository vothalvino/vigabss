// =============================================================================
// Who receives a cashier's cash, and what each receiver still holds
// =============================================================================
// The people named as receivers of one person's cashier, the hand-overs
// waiting for a receiver, and the bank deposits a receiver records: what a
// receiver holds is their confirmed pickups minus their deposits.
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));
jest.mock('../src/utils/logger', () => {
  const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn(() => mock) };
  return mock;
});
jest.mock('../src/models/User', () => ({ getPermissions: jest.fn() }));

const db = require('../src/config/database');
const User = require('../src/models/User');
const service = require('../src/services/cashierReceiverService');

function database(state = {}) {
  const calls = [];
  db.query.mockReset();
  db.query.mockImplementation(async (sql, params) => {
    const text = sql.replace(/\s+/g, ' ').trim();
    calls.push([text, params]);
    if (/^SELECT u\.id, u\.first_name, u\.last_name, u\.role FROM users u/.test(text)) return [state.staff || []];
    if (/FROM reseller_user_bindings/.test(text)) return [(state.points || []).map((id) => ({ user_id: id }))];
    if (/^SELECT receiver_user_id FROM cashier_receivers/.test(text)) return [(state.receivers || []).map((id) => ({ receiver_user_id: id }))];
    if (/^INSERT INTO cash_deposits/.test(text)) return [{ insertId: 4 }];
    if (/^SELECT taken_by AS user_id/.test(text)) return [state.received || []];
    if (/^SELECT receiver_user_id AS user_id, SUM\(amount\) AS deposited/.test(text)) return [state.deposited || []];
    if (/^SELECT k\.id, k\.session_id, k\.amount/.test(text)) return [state.pending || []];
    if (/^SELECT id, amount, deposited_on, reference, note, created_at FROM cash_deposits/.test(text)) return [state.deposits || []];
    if (/FROM users WHERE id IN/.test(text)) return [state.users || []];
    return [[]];
  });
  db.getConnection.mockResolvedValue({
    beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
    query: (...args) => db.query(...args),
  });
  return { calls, find: (re) => calls.find(([text]) => re.test(text)), all: (re) => calls.filter(([text]) => re.test(text)) };
}

const STAFF = [
  { id: 1, first_name: 'Olga', last_name: 'Mena', role: 'admin' },
  { id: 5, first_name: 'Sara', last_name: 'Vela', role: 'billing' },
  { id: 6, first_name: 'Tito', last_name: 'Rey', role: 'support' },
  { id: 7, first_name: 'Punto', last_name: 'Uno', role: 'billing' },
];

beforeEach(() => {
  User.getPermissions.mockReset();
  User.getPermissions.mockImplementation(async (id) => (id === 6 ? ['cash_reconciliation.create'] : ['cash_reconciliation.approve']));
});

describe('who can be a receiver', () => {
  test('admins and people who may review cashiers; never the login of a point', async () => {
    database({ staff: STAFF, points: [7] });
    expect(await service.candidates(1)).toEqual([{ user_id: 1, name: 'Olga Mena' }, { user_id: 5, name: 'Sara Vela' }]);
  });

  test('naming receivers replaces the list, inside the organization', async () => {
    const q = database({ staff: STAFF, points: [7], receivers: [5], users: [{ id: 5, first_name: 'Sara', last_name: 'Vela' }] });
    const out = await service.setReceivers(1, 10, [5, 5, 1], 2);
    expect(q.find(/^DELETE FROM cashier_receivers WHERE organization_id = \? AND cashier_user_id = \?/)[1]).toEqual([1, 10]);
    expect(q.all(/^INSERT INTO cashier_receivers/).map(([, params]) => params)).toEqual([[1, 10, 5, 2], [1, 10, 1, 2]]);
    expect(out).toEqual([{ user_id: 5, name: 'Sara Vela' }]);
  });

  test('not the cashier themself, and not someone who cannot be a receiver', async () => {
    const q = database({ staff: STAFF, points: [7] });
    await expect(service.setReceivers(1, 5, [5], 2)).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.setReceivers(1, 10, [6], 2)).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.setReceivers(1, 10, [7], 2)).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.setReceivers(1, 10, ['x'], 2)).rejects.toMatchObject({ statusCode: 422 });
    expect(q.find(/^DELETE FROM cashier_receivers/)).toBeUndefined();
  });

  test('an empty list puts the cashier back on any supervisor', async () => {
    const q = database({ staff: STAFF });
    expect(await service.setReceivers(1, 10, [], 2)).toEqual([]);
    expect(q.find(/^DELETE FROM cashier_receivers/)).toBeDefined();
    expect(q.find(/^INSERT INTO cashier_receivers/)).toBeUndefined();
  });
});

describe('what a receiver holds', () => {
  const state = {
    received: [{ user_id: 5, received: '4000.00', waiting: 1, waiting_total: '250.00' }],
    deposited: [{ user_id: 5, deposited: '1500.00', last_deposit_on: '2026-12-10' }],
    pending: [{ id: 9, session_id: 3, amount: '250.00', note: null, created_at: '2026-12-15 10:00:00', agent_user_id: 10 }],
    deposits: [{ id: 4, amount: '1500.00', deposited_on: '2026-12-10', reference: 'Ficha 8841', note: null, created_at: '2026-12-10 12:00:00' }],
    users: [{ id: 10, first_name: 'Ana', last_name: 'Ruiz' }, { id: 5, first_name: 'Sara', last_name: 'Vela' }],
  };

  test('confirmed pickups minus deposits, with the hand-overs waiting for them', async () => {
    const q = database(state);
    const out = await service.received(1, 5);
    expect(out).toMatchObject({ received_total: 4000, deposited_total: 1500, holding: 2500, waiting: 1, waiting_total: 250 });
    expect(out.pending).toEqual([{ id: 9, session_id: 3, amount: 250, note: null, created_at: '2026-12-15 10:00:00', from_user_id: 10, from_name: 'Ana Ruiz' }]);
    expect(out.deposits[0]).toMatchObject({ id: 4, amount: 1500, reference: 'Ficha 8841' });
    // Every read is narrowed to the organization and to this person.
    expect(q.find(/^SELECT taken_by AS user_id/)[1]).toEqual([1, 5]);
    expect(q.find(/^SELECT k\.id/)[1]).toEqual([1, 5]);
    expect(q.find(/FROM cash_deposits WHERE organization_id = \? AND receiver_user_id = \?/)[1]).toEqual([1, 5]);
  });

  test('someone who never received cash holds nothing', async () => {
    database();
    expect(await service.received(1, 5)).toMatchObject({ holding: 0, received_total: 0, pending: [], deposits: [] });
  });

  test('supervisors see every receiver, the largest holding first', async () => {
    database({
      received: [{ user_id: 5, received: '4000.00', waiting: 0, waiting_total: '0.00' }, { user_id: 1, received: '9000.00', waiting: 0, waiting_total: '0.00' }],
      deposited: [{ user_id: 5, deposited: '1500.00', last_deposit_on: '2026-12-10' }],
      users: [{ id: 5, first_name: 'Sara', last_name: 'Vela' }, { id: 1, first_name: 'Olga', last_name: 'Mena' }],
    });
    const out = await service.holdings(1);
    expect(out.map((r) => [r.name, r.holding])).toEqual([['Olga Mena', 9000], ['Sara Vela', 2500]]);
  });

  test('a deposit is recorded for the person, never for more than they hold', async () => {
    let q = database(state);
    await service.recordDeposit(1, 5, { amount: 2500, deposited_on: '2026-12-15', reference: ' Ficha 9010 ', note: '' });
    expect(q.find(/^INSERT INTO cash_deposits/)[1]).toEqual([1, 5, 2500, '2026-12-15', 'Ficha 9010', null]);

    q = database(state);
    await expect(service.recordDeposit(1, 5, { amount: 2500.01, deposited_on: '2026-12-15', reference: 'Ficha' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.recordDeposit(1, 5, { amount: 0, deposited_on: '2026-12-15', reference: 'Ficha' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.recordDeposit(1, 5, { amount: 100, deposited_on: '15/12/2026', reference: 'Ficha' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(service.recordDeposit(1, 5, { amount: 100, deposited_on: '2026-12-15', reference: '  ' })).rejects.toMatchObject({ statusCode: 422 });
    expect(q.find(/^INSERT INTO cash_deposits/)).toBeUndefined();
  });
});
