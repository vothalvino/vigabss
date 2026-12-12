// =============================================================================
// RTE-11 — churn and win-back reports ignore soft-deleted rows
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn(), queryReplica: jest.fn(async () => [[]]) }));
const db = require('../src/config/database');
const lifecycle = require('../src/services/lifecycleService');

beforeEach(() => jest.clearAllMocks());
const sql = () => db.queryReplica.mock.calls[0][0];

test('the churn report counts live contracts only', async () => {
  await lifecycle.churnReport(1);
  expect(sql()).toMatch(/c\.deleted_at IS NULL/);
});

test('win-back targets skip deleted contracts', async () => {
  await lifecycle.winbackTargets('all_cancelled', 1);
  expect(sql()).toMatch(/co\.deleted_at IS NULL/);
});
