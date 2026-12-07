// Labels for clients: made up by an organization, any number on a client.
jest.mock('../src/config/database', () => ({ query: jest.fn(), getConnection: jest.fn() }));
const db = require('../src/config/database');
const svc = require('../src/services/clientLabelService');
const fs = require('fs');
const path = require('path');

function connection(answers) {
  const calls = [];
  const conn = {
    beginTransaction: jest.fn(), commit: jest.fn(), rollback: jest.fn(), release: jest.fn(),
    query: jest.fn(async (sql, params) => { calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params }); return answers(sql); }),
  };
  db.getConnection.mockResolvedValue(conn);
  return { conn, calls };
}

beforeEach(() => { db.query.mockReset(); db.getConnection.mockReset(); });

describe('labels of an organization', () => {
  it('lists them inside the organization, with how many clients carry each', async () => {
    db.query.mockResolvedValue([[{ id: 1, name: 'VIP', color: '#ff0000', clients: 3 }]]);
    expect(await svc.list(7)).toEqual([{ id: 1, name: 'VIP', color: '#ff0000', clients: 3 }]);
    expect(db.query.mock.calls[0][0]).toMatch(/l\.organization_id <=> \?/);
    expect(db.query.mock.calls[0][0]).toMatch(/c\.deleted_at IS NULL/);
    expect(db.query.mock.calls[0][1]).toEqual([7]);
  });

  it('creates one with a default colour, and says so when the name is taken', async () => {
    db.query.mockResolvedValueOnce([[{ total: 0 }]]).mockResolvedValueOnce([{ insertId: 5 }]).mockResolvedValueOnce([[{ id: 5, name: 'Moroso', color: '#64748b' }]]);
    expect(await svc.create(7, { name: ' Moroso ' })).toEqual({ id: 5, name: 'Moroso', color: '#64748b' });
    expect(db.query.mock.calls[1][1]).toEqual([7, 'Moroso', '#64748b']);
    db.query.mockReset();
    db.query.mockResolvedValueOnce([[{ total: 1 }]]).mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }));
    await expect(svc.create(7, { name: 'Moroso' })).rejects.toThrow(/already exists/);
  });

  it('refuses more than the limit', async () => {
    db.query.mockResolvedValueOnce([[{ total: svc.MAX_LABELS }]]);
    await expect(svc.create(7, { name: 'x' })).rejects.toThrow(/at most/);
  });

  it('does not find a label of another organization', async () => {
    db.query.mockResolvedValue([[]]);
    await expect(svc.update(7, 99, { name: 'x' })).rejects.toThrow(/Client label/);
    await expect(svc.remove(7, 99)).rejects.toThrow(/Client label/);
    expect(db.query.mock.calls.every(([sql]) => /organization_id <=> \?/.test(sql))).toBe(true);
  });
});

describe('labels on a client', () => {
  it('replaces the set in one transaction', async () => {
    const { conn, calls } = connection((sql) => {
      if (/FROM clients/.test(sql)) return [[{ id: 12 }]];
      if (/FROM client_labels/.test(sql)) return [[{ id: 1 }, { id: 2 }]];
      return [{ affectedRows: 1 }];
    });
    db.query.mockResolvedValue([[{ client_id: 12, id: 1, name: 'VIP', color: '#ff0000' }]]);
    expect(await svc.setForClient(7, 12, [1, 2, 2])).toEqual([{ id: 1, name: 'VIP', color: '#ff0000' }]);
    expect(calls.map(c => c.sql.split(' ').slice(0, 3).join(' '))).toEqual([
      'SELECT id FROM', 'SELECT id FROM', 'DELETE FROM client_label_assignments', 'INSERT INTO client_label_assignments', 'INSERT INTO client_label_assignments',
    ]);
    expect(calls[3].params).toEqual([12, 1, 7]);
    expect(conn.commit).toHaveBeenCalled();
  });

  it('refuses a label of another organization and changes nothing', async () => {
    const { conn, calls } = connection((sql) => (/FROM clients/.test(sql) ? [[{ id: 12 }]] : [[{ id: 1 }]]));
    await expect(svc.setForClient(7, 12, [1, 2])).rejects.toThrow(/does not exist in this organization/);
    expect(calls.some(c => /^DELETE|^INSERT/.test(c.sql))).toBe(false);
    expect(conn.rollback).toHaveBeenCalled();
  });

  it('does not find a client of another organization, and refuses a list that is not label numbers', async () => {
    connection(() => [[]]);
    await expect(svc.setForClient(7, 12, [])).rejects.toThrow(/Client/);
    await expect(svc.setForClient(7, 12, ['x'])).rejects.toThrow(/label numbers/);
    await expect(svc.setForClient(7, 12, 'all')).rejects.toThrow(/must be a list/);
  });

  it('reads the labels of many clients in one statement', async () => {
    db.query.mockResolvedValue([[{ client_id: 2, id: 1, name: 'VIP', color: '#ff0000' }]]);
    const map = await svc.forClients(7, [1, 2, 2]);
    expect(map.get(1)).toEqual([]);
    expect(map.get(2)).toEqual([{ id: 1, name: 'VIP', color: '#ff0000' }]);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(await svc.forClients(7, [])).toEqual(new Map());
  });
});

describe('the routes', () => {
  const clients = fs.readFileSync(path.join(__dirname, '../src/routes/clients.js'), 'utf8');
  const labels = fs.readFileSync(path.join(__dirname, '../src/routes/clientLabels.js'), 'utf8');
  it('the client list filters by a label inside the organization and carries each row\'s labels', () => {
    expect(clients).toContain('cla.label_id = ? AND cla.organization_id <=> c.organization_id');
    expect(clients).toContain('clientLabelService.forClients(req.orgId, rows.map(r => r.id))');
  });
  it('changing labels needs clients.update and refreshes the cached client list', () => {
    expect(clients).toMatch(/router\.put\('\/:id\/labels', requirePermission\('clients\.update'\)/);
    expect(clients.indexOf("router.get('/:id/labels'")).toBeLessThan(clients.indexOf("router.get('/:id', requirePermission('clients.view'), ctrl.get)"));
    expect((labels.match(/bustCache\(req\.orgId, 'clients'\)/g) || []).length).toBe(2);
    expect((labels.match(/requirePermission\('clients\.update'\)/g) || []).length).toBe(3);
  });
});
