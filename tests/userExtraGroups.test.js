// A person can hold more than one user group (migration 076). Their main
// group (users.group_id) still says what kind of account it is; the extra
// ones only add permissions.
const fs = require('fs');
const path = require('path');

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/utils/primaryContext', () => ({ runInPrimaryContext: fn => fn() }));

const db = require('../src/config/database');
const User = require('../src/models/User');
const { sanitizeUser } = require('../src/utils/userSanitize');

const GROUPS = [
  { id: 3, name: 'support', kind: 'support', is_system: 1 },
  { id: 4, name: 'technician', kind: 'technician', is_system: 1 },
  { id: 6, name: 'super_admin', kind: 'admin', is_system: 1 },
  { id: 10, name: 'carrier', kind: 'readonly', is_system: 1 },
  { id: 12, name: 'collector', kind: 'billing', is_system: 1 },
  { id: 8, name: 'reseller_admin', kind: 'billing', is_system: 1 },
  { id: 20, name: 'carrier', kind: 'support', is_system: 0 }, // a custom group that only shares the name
  { id: 21, name: 'old custom', kind: null, is_system: 0 },
];
const groupRows = () => db.query.mockImplementation(async (_sql, params) => [GROUPS.filter(g => params.includes(g.id))]);

beforeEach(() => db.query.mockReset());

describe('checkExtraGroups', () => {
  test('cleans the list: numbers, no repeats, the main group left out', async () => {
    groupRows();
    await expect(User.checkExtraGroups(['4', 4, 3], 3)).resolves.toEqual([4]);
  });

  test('an empty list needs no lookup', async () => {
    await expect(User.checkExtraGroups([], 10)).resolves.toEqual([]);
    expect(db.query).not.toHaveBeenCalled();
  });

  test.each([[6, 'super_admin'], [10, 'carrier'], [12, 'collector'], [8, 'reseller_admin']])(
    'group %i (%s) can only be a main group', async (id) => {
      groupRows();
      await expect(User.checkExtraGroups([id], 3)).rejects.toThrow(/can only be a user's main group/);
    });

  test.each([6, 10, 12, 8])('an account whose main group is %i holds no extras', async (main) => {
    groupRows();
    await expect(User.checkExtraGroups([3], main)).rejects.toThrow(/cannot hold additional groups/);
  });

  test('a custom group that shares a fenced name is an ordinary group', async () => {
    groupRows();
    await expect(User.checkExtraGroups([20], 3)).resolves.toEqual([20]);
  });

  test('refuses a group that does not exist, has no kind, or is not a number', async () => {
    groupRows();
    await expect(User.checkExtraGroups([999], 3)).rejects.toThrow(/does not exist/);
    await expect(User.checkExtraGroups([21], 3)).rejects.toThrow(/has no kind/);
    await expect(User.checkExtraGroups(['x'], 3)).rejects.toThrow(/list of user group ids/);
    await expect(User.checkExtraGroups('4', 3)).rejects.toThrow(/list of user group ids/);
  });
});

describe('setExtraGroups', () => {
  test('adds and removes only the difference and says whether anything changed', async () => {
    db.query.mockResolvedValueOnce([[{ role_id: 3 }, { role_id: 4 }]]).mockResolvedValue([{}]);
    await expect(User.setExtraGroups(9, [4, 5], 1)).resolves.toBe(true);
    const sqls = db.query.mock.calls.map(c => c[0].replace(/\s+/g, ' '));
    expect(sqls[1]).toMatch(/DELETE FROM user_extra_groups WHERE user_id = \? AND role_id IN \(\?\)/);
    expect(db.query.mock.calls[1][1]).toEqual([9, 3]);
    expect(sqls[2]).toMatch(/INSERT IGNORE INTO user_extra_groups/);
    expect(db.query.mock.calls[2][1]).toEqual([9, 5, 1]);
    expect(db.query).toHaveBeenCalledTimes(3);
  });

  test('the same set writes nothing', async () => {
    db.query.mockResolvedValueOnce([[{ role_id: 4 }, { role_id: 3 }]]);
    await expect(User.setExtraGroups(9, [3, 4])).resolves.toBe(false);
    expect(db.query).toHaveBeenCalledTimes(1);
  });
});

describe('permissions add up', () => {
  test('getPermissions reads the main group and the live extra groups in one query', async () => {
    db.query
      .mockResolvedValueOnce([[{ group_id: 3, has_access: 1 }]])
      .mockResolvedValueOnce([[{ slug: 'tickets.view' }, { slug: 'work_orders.view' }]]);
    await expect(User.getPermissions(9, 2)).resolves.toEqual(['tickets.view', 'work_orders.view']);
    const [sql, params] = db.query.mock.calls[1];
    expect(sql).toMatch(/rp\.role_id = \?\s+OR rp\.role_id IN \(\s*SELECT xg\.role_id\s+FROM user_extra_groups xg\s+JOIN roles xr ON xr\.id = xg\.role_id AND xr\.deleted_at IS NULL\s+WHERE xg\.user_id = \?/);
    expect(params).toEqual([3, 9]);
  });

  test('extra groups never reach the legacy paths or the administrator bypass', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'models', 'User.js'), 'utf8');
    // Only the group path and the listing predicate read the table.
    const uses = src.split('\n').filter(l => /FROM user_extra_groups/.test(l)).length;
    expect(uses).toBe(6); // list column, getExtraGroupIds, setExtraGroups (read, delete), getPermissions, predicate
    // In the predicate an extra group counts only beside a live main group.
    expect(src).toMatch(/g\.id IN \(SELECT xg\.role_id FROM user_extra_groups xg WHERE xg\.user_id = u\.id\)\s+AND EXISTS \(SELECT 1 FROM roles gm WHERE gm\.id = u\.group_id AND gm\.deleted_at IS NULL\)/);
    const rbac = fs.readFileSync(path.join(__dirname, '..', 'src', 'middleware', 'rbac.js'), 'utf8');
    expect(rbac).not.toMatch(/user_extra_groups/);
  });
});

describe('the users routes', () => {
  const routes = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'users.js'), 'utf8');
  const guard = fs.readFileSync(path.join(__dirname, '..', 'src', 'middleware', 'restrictRoleAssignment.js'), 'utf8');

  test('only an administrator may set extra groups', () => {
    expect(guard).toMatch(/ALWAYS_PRIVILEGED = \['role', 'group_id', 'extra_group_ids', 'organization_ids'\]/);
  });

  test('the list is checked before the write, on create, update and the archived-group route', () => {
    expect(routes).toMatch(/beforeCreate: async \(req\) => \{[\s\S]+?await checkExtraGroupsFor\(req, probe\.group_id \?\? null\);/);
    expect(routes).toMatch(/await checkExtraGroupsFor\(req, req\.body\.group_id \?\? old\.group_id, old\.id\);/);
    expect(routes).toMatch(/await User\.checkExtraGroups\(await User\.getExtraGroupIds\(target\.id\), data\.group_id\);/);
  });

  test('a change of extra groups ends the account\'s sessions and is audited', () => {
    expect(routes).toMatch(/if \(extrasChanged \|\| sessionBoundChange\(req\._userBeforeUpdate, user\)\) await revokeUserSessions\(user\.id\);/);
    expect(routes).toMatch(/tableName: 'user_extra_groups'/);
  });

  test('removing a group removes it from everyone who held it as an extra', () => {
    const roles = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'roles.js'), 'utf8');
    expect(roles.indexOf('DELETE FROM user_extra_groups WHERE role_id = ?')).toBeGreaterThan(0);
    expect(roles.indexOf('DELETE FROM user_extra_groups WHERE role_id = ?')).toBeLessThan(roles.indexOf('UPDATE roles SET deleted_at = NOW()'));
  });
});

test('responses always carry the extra groups as a list of numbers', () => {
  expect(sanitizeUser({ id: 1, extra_group_ids: null }).extra_group_ids).toEqual([]);
  expect(sanitizeUser({ id: 1, extra_group_ids: '[4, 5]' }).extra_group_ids).toEqual([4, 5]);
  expect(sanitizeUser({ id: 1, extra_group_ids: [4] }).extra_group_ids).toEqual([4]);
  expect('extra_group_ids' in sanitizeUser({ id: 1 })).toBe(false);
});
