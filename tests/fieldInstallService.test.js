// =============================================================================
// Field installation status — the read behind the technician's checklist
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/services/legalDocumentService', () => ({ pendingGateError: jest.fn() }));

const db = require('../src/config/database');
const legalDocumentService = require('../src/services/legalDocumentService');
const { status, windowState } = require('../src/services/fieldInstallService');

const VISIT = {
  id: 5, status: 'in_progress', work_type: 'installation', assigned_to: 2, contract_id: 30, service_order_id: 10,
  acceptance_signal_dbm: null, acceptance_link_mbps: null, acceptance_rx_dbm: null, acceptance_waived: 0,
  order_id: 10, order_status: 'in_process', order_type: 'new_install', order_contract_id: 30,
  order_started_at: '2026-12-01 10:00:00',
  linked_contract_id: 30, contract_status: 'pending', connection_type: 'pppoe',
  test_window_expires_at: null, test_window_cleanup_pending: 0,
};

function mockDb({ visit = VISIT, speedTests = [], documents = [] } = {}) {
  db.query.mockImplementation((sql) => {
    if (/FROM work_orders wo/.test(sql)) return Promise.resolve([visit ? [visit] : []]);
    if (/FROM speed_tests/.test(sql)) return Promise.resolve([speedTests]);
    if (/FROM signed_documents/.test(sql)) return Promise.resolve([documents]);
    throw new Error(`unexpected query: ${sql}`);
  });
}
const holding = (...permissions) => (permission) => Promise.resolve(permissions.includes(permission));
const TECH = holding('speed_tests.create', 'signed_documents.view', 'signed_documents.sign', 'installations.activate', 'service_orders.update');
const run = (ctx = {}) => status(5, { orgId: 42, userId: 2, can: TECH, ...ctx });
const sqlOf = (re) => db.query.mock.calls.find(([sql]) => re.test(sql));

beforeEach(() => {
  jest.clearAllMocks();
  legalDocumentService.pendingGateError.mockResolvedValue(null);
});

describe('which visits it applies to', () => {
  test('a visit of another organization is not found', async () => {
    mockDb({ visit: null });
    await expect(run()).rejects.toThrow(/not found/i);
    const [sql, params] = sqlOf(/FROM work_orders wo/);
    expect(sql).toMatch(/wo\.id = \? AND wo\.organization_id = \? AND wo\.deleted_at IS NULL/);
    expect(sql).toMatch(/so\.organization_id = \? AND so\.deleted_at IS NULL/);
    expect(sql).toMatch(/c\.organization_id = \? AND c\.deleted_at IS NULL/);
    expect(params).toEqual([42, 42, 5, 42]);
  });

  test.each([
    ['a repair', { work_type: 'repair' }],
    ['an installation with no contract', { linked_contract_id: null }],
    ['an installation with no service order', { order_id: null }],
    ['an upgrade order', { order_type: 'upgrade' }],
    ['a visit whose contract is not the order\'s', { order_contract_id: 31 }],
  ])('%s has no installation steps', async (_name, over) => {
    mockDb({ visit: { ...VISIT, ...over } });
    await expect(run()).resolves.toEqual({ applies: false });
    expect(sqlOf(/FROM speed_tests/)).toBeUndefined();
  });
});

describe('the steps', () => {
  test('a fresh installation: nothing measured, documents listed, line off', async () => {
    mockDb({ documents: [{ id: 1, template_type: 'activation_contract', title: 'Contract', status: 'pending', signer_name: null, signed_at: null }] });
    legalDocumentService.pendingGateError.mockImplementation((_wo, target) => Promise.resolve(target === 'completed' ? 'sign first' : null));

    const result = await run();

    expect(result).toMatchObject({
      applies: true,
      work_order: { id: 5, status: 'in_progress', acceptance_recorded: false },
      service_order: { id: 10, status: 'in_process' },
      contract: { id: 30, status: 'pending', line: 'system', test_window: 'closed' },
      speed_test: null,
      blocked: { start: null, complete: 'sign first' },
    });
    expect(result.documents).toHaveLength(1);
    // The visit already started: only the completion gate is asked.
    expect(legalDocumentService.pendingGateError).toHaveBeenCalledTimes(1);
    expect(legalDocumentService.pendingGateError).toHaveBeenCalledWith({ work_type: 'installation', service_order_id: 10 }, 'completed');
  });

  test('the speed test must be this visit\'s, by a technician, since the order started', async () => {
    mockDb({ speedTests: [{ id: 8, download_mbps: '95.2', upload_mbps: '20.1', latency_ms: null, tested_at: '2026-12-02' }] });
    const result = await run();
    expect(result.speed_test).toMatchObject({ id: 8, download_mbps: '95.2' });
    const [sql, params] = sqlOf(/FROM speed_tests/);
    expect(sql).toMatch(/work_order_id = \? AND contract_id = \? AND organization_id = \?/);
    expect(sql).toMatch(/test_source = 'technician' AND tested_at >= \?/);
    expect(sql).toMatch(/deleted_at IS NULL/);
    expect(params).toEqual([5, 30, 42, '2026-12-01 10:00:00']);
  });

  test('documents are the order\'s own, in this organization', async () => {
    mockDb();
    await run();
    const [sql, params] = sqlOf(/FROM signed_documents/);
    expect(sql).toMatch(/service_order_id = \? AND organization_id = \? AND deleted_at IS NULL/);
    expect(params).toEqual([10, 42]);
  });

  test('without signed_documents.view the documents are not read', async () => {
    mockDb();
    const result = await run({ can: holding('speed_tests.create') });
    expect(result.documents).toBeNull();
    expect(sqlOf(/FROM signed_documents/)).toBeUndefined();
  });

  test('a visit not yet started also asks the start gate', async () => {
    mockDb({ visit: { ...VISIT, status: 'assigned' } });
    legalDocumentService.pendingGateError.mockImplementation((_wo, target) => Promise.resolve(target === 'in_progress' ? 'arrival' : null));
    const result = await run();
    expect(result.blocked).toEqual({ start: 'arrival', complete: null });
  });

  test('a completed visit asks no gate; a reading or a waive counts as acceptance', async () => {
    mockDb({ visit: { ...VISIT, status: 'completed', acceptance_waived: 1 } });
    const result = await run();
    expect(legalDocumentService.pendingGateError).not.toHaveBeenCalled();
    expect(result.work_order.acceptance_recorded).toBe(true);
  });

  test.each([['static', 'manual'], ['dual', 'manual'], ['pppoe_dual', 'system']])('a %s service has a %s line', async (type, line) => {
    mockDb({ visit: { ...VISIT, connection_type: type } });
    expect((await run()).contract.line).toBe(line);
  });
});

describe('the test line', () => {
  const now = new Date('2026-12-02T12:00:00Z').getTime();
  test('closed, open, and going off', () => {
    expect(windowState({ test_window_expires_at: null, test_window_cleanup_pending: 0 }, now)).toBe('closed');
    expect(windowState({ test_window_expires_at: '2026-12-02T12:10:00Z', test_window_cleanup_pending: 0 }, now)).toBe('open');
    expect(windowState({ test_window_expires_at: '2026-12-02T11:50:00Z', test_window_cleanup_pending: 0 }, now)).toBe('closing');
    expect(windowState({ test_window_expires_at: null, test_window_cleanup_pending: 1 }, now)).toBe('closing');
    expect(windowState({ test_window_expires_at: '2026-12-02T12:10:00Z', test_window_cleanup_pending: 1 }, now)).toBe('closing');
  });
});

describe('what this person may do', () => {
  test('the assigned technician works, tests, signs and activates, but does not invoice', async () => {
    mockDb();
    expect((await run()).can).toEqual({ work: true, test: true, sign: true, activate: true, invoice: false });
  });

  test('another technician with the same permissions can only sign', async () => {
    mockDb();
    expect((await run({ userId: 9 })).can).toEqual({ work: false, test: false, sign: true, activate: false, invoice: false });
  });

  test('a contract supervisor may act on any installation', async () => {
    mockDb();
    const can = holding('contracts.update', 'speed_tests.create', 'service_orders.update', 'invoices.create');
    expect((await run({ userId: 9, can })).can).toEqual({ work: true, test: true, sign: false, activate: true, invoice: true });
  });

  test('installations.activate alone is not enough without service_orders.update', async () => {
    mockDb();
    expect((await run({ can: holding('installations.activate') })).can.activate).toBe(false);
  });

  test('an unassigned visit belongs to nobody', async () => {
    mockDb({ visit: { ...VISIT, assigned_to: null } });
    expect((await run({ userId: null })).can.work).toBe(false);
  });
});
