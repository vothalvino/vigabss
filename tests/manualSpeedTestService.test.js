'use strict';
// =============================================================================
// VigaBSS 5.0 — review of speed tests typed in by hand (migration 073)
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(), execute: jest.fn(), getConnection: jest.fn(), close: jest.fn(), pool: { end: jest.fn() },
}));

const db = require('../src/config/database');
const svc = require('../src/services/manualSpeedTestService');

const ROW = { id: 55, client_id: 77, contract_id: 33, work_order_id: 13, manual_reason: 'No session on site', review_status: 'pending' };

function wire(row) {
  const conn = {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
    query: jest.fn(async (sql) => {
      if (/FROM speed_tests/.test(sql) && /FOR UPDATE/.test(sql)) return [row ? [{ ...row }] : []];
      if (/INSERT INTO work_orders/.test(sql)) return [{ insertId: 901 }];
      return [{ affectedRows: 1 }];
    }),
  };
  db.getConnection.mockResolvedValue(conn);
  return conn;
}
const sqlOf = (conn, re) => conn.query.mock.calls.find(([sql]) => re.test(sql));

beforeEach(() => jest.clearAllMocks());

describe('manualSpeedTestService', () => {
  test('lists only the caller organization\'s manual results that still need attention', async () => {
    db.query.mockResolvedValue([[{ id: 55 }]]);
    expect(await svc.listOpen(42, 9)).toEqual([{ id: 55 }]);
    const [sql, params] = db.query.mock.calls[0];
    expect(params).toEqual([9, 42]);
    expect(sql).toMatch(/st\.organization_id = \?/);
    expect(sql).toMatch(/st\.entry_method = 'manual'/);
    expect(sql).toMatch(/st\.review_status = 'pending'/);
    expect(sql).toMatch(/rwo\.status <> 'completed'/);
  });

  test('one approval settles it and records who gave it', async () => {
    const conn = wire(ROW);
    expect(await svc.approve(55, { orgId: 42, userId: 1 })).toEqual({ id: 55, contract_id: 33, review_status: 'approved' });
    const [sql, params] = sqlOf(conn, /UPDATE speed_tests/);
    expect(sql).toMatch(/review_status = 'approved'/);
    expect(params).toEqual([1, 55, 42]);
    expect(sqlOf(conn, /FOR UPDATE/)[1]).toEqual([55, 42]);
    expect(conn.commit).toHaveBeenCalledTimes(1);
  });

  test('a rejected result can still be approved, an approved one cannot be approved again', async () => {
    wire({ ...ROW, review_status: 'rejected' });
    await expect(svc.approve(55, { orgId: 42, userId: 1 })).resolves.toMatchObject({ review_status: 'approved' });
    const conn = wire({ ...ROW, review_status: 'approved' });
    await expect(svc.approve(55, { orgId: 42, userId: 1 })).rejects.toThrow(/already approved/);
    expect(conn.rollback).toHaveBeenCalledTimes(1);
  });

  test('the person who typed a result in cannot approve it, and can still reject it', async () => {
    const conn = wire({ ...ROW, manual_entered_by: 7 });
    await expect(svc.approve(55, { orgId: 42, userId: 7 })).rejects.toMatchObject({ statusCode: 403 });
    expect(sqlOf(conn, /UPDATE speed_tests/)).toBeUndefined();
    await expect(svc.approve(55, { orgId: 42, userId: 8 })).resolves.toMatchObject({ review_status: 'approved' });
    await expect(svc.reject(55, { orgId: 42, userId: 7 })).resolves.toMatchObject({ review_status: 'rejected' });
  });

  test('rejecting opens a work order for a measured test and links it', async () => {
    const conn = wire(ROW);
    expect(await svc.reject(55, { orgId: 42, userId: 1 })).toEqual({
      id: 55, contract_id: 33, review_status: 'rejected', review_work_order_id: 901,
    });
    const [, woParams] = sqlOf(conn, /INSERT INTO work_orders/);
    expect(woParams.slice(0, 3)).toEqual([42, 77, 33]);
    expect(woParams[4]).toContain('No session on site');
    expect(sqlOf(conn, /UPDATE speed_tests/)[1]).toEqual([1, 901, 55, 42]);
  });

  test('only a waiting result can be rejected', async () => {
    const conn = wire({ ...ROW, review_status: 'approved' });
    await expect(svc.reject(55, { orgId: 42, userId: 1 })).rejects.toThrow(/already reviewed/);
    expect(sqlOf(conn, /INSERT INTO work_orders/)).toBeUndefined();
  });

  test('a result of another organization, or a measured one, is not found', async () => {
    wire(null);
    await expect(svc.approve(55, { orgId: 7, userId: 1 })).rejects.toThrow(/not found/i);
    await expect(svc.reject(55, { orgId: 7, userId: 1 })).rejects.toThrow(/not found/i);
  });
});
