'use strict';

// =============================================================================
// IP attribution through the record collector
// =============================================================================
// A lookup with a port finds no CGNAT binding here, so the collector is asked
// which private address held the public address and port; the access session
// that held the private address names the subscriber.
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/models/User', () => ({ getPermissions: jest.fn() }));
jest.mock('../src/services/orgPrincipalService', () => ({ resolveOrgPrincipal: jest.fn() }));
jest.mock('../src/services/flowCollectorService', () => ({ lookup: jest.fn() }));

const fs = require('fs');
const path = require('path');
const db = require('../src/config/database');
const flowCollector = require('../src/services/flowCollectorService');
const { lookupAttribution, attributionToCsv } = require('../src/services/cgnatAttributionService');
const { governmentRequestRowHash } = require('../src/utils/govDataRequestIntegrity');

const ORG = 10;
const OBSERVED_AT = '2026-08-01T00:30:00.000Z';
const PUBLIC_IP = '8.8.4.4';
const PRIVATE_IP = '100.64.0.9';

function requestCase(over = {}) {
  const row = {
    id: 81, organization_id: ORG, request_type: 'ip_traceability', status: 'processing',
    authority_name: 'Authority', authority_ref: 'AUTH-7', legal_basis: 'Exact source attribution request',
    legal_reviewed_at: new Date('2026-07-31T00:00:00.000Z'), legal_reviewed_by: 1,
    client_id: null, contract_id: null, ip_address: PUBLIC_IP, public_port: 40000, protocol: 6,
    observed_at: new Date(OBSERVED_AT), created_at: new Date('2026-07-31T00:00:00.000Z'),
    ...over,
  };
  row.row_hash = governmentRequestRowHash(row);
  return row;
}

function sessionRow(over = {}) {
  return {
    connection_log_id: 31, client_id: 41, contract_id: 51, username: 'subscriber-7',
    radius_session_id: 'radius-7', session_instance_id: '77777777-7777-4777-8777-777777777777',
    public_ipv4: PRIVATE_IP,
    assigned_at: new Date('2026-08-01T00:05:00.000Z'),
    assignment_evidence_id: 61,
    assignment_evidence_event_at: new Date('2026-08-01T00:05:00.000Z'),
    assignment_evidence_received_at: new Date('2026-08-01T00:07:00.000Z'),
    assignment_evidence_integrity_hash: 'a'.repeat(64),
    closure_evidence_id: null, released_at: null,
    closure_evidence_received_at: null, closure_evidence_integrity_hash: null,
    last_accounting_at: new Date('2026-08-01T00:45:00.000Z'),
    last_accounting_received_at: new Date('2026-08-01T00:40:00.000Z'),
    client_name: 'Subscriber Seven',
    ...over,
  };
}

function databaseWith({ pools = [{ id: 5 }], sessions = [sessionRow()], blockers = 0, bindings = [] } = {}) {
  db.query.mockImplementation(async (sql) => {
    if (/FROM gov_data_requests/.test(sql)) return [[requestCase()]];
    if (/FROM cgnat_attribution_bindings/.test(sql)) return [bindings];
    if (/FROM nat_pools/.test(sql)) return [pools];
    if (/SELECT COUNT\(\*\) AS blockers/.test(sql)) return [[{ blockers }]];
    if (/FROM connection_logs cl/.test(sql)) return [sessions];
    if (/INSERT INTO ip_attribution_case_evidence/.test(sql)) return [{ affectedRows: 1 }];
    throw new Error(`Unexpected SQL: ${sql.slice(0, 80)}`);
  });
}

function collectorAnswers(over = {}) {
  flowCollector.lookup.mockResolvedValue({
    found: true, held: true, source: 'router-1',
    mapping: {
      event: 'create', at: '2026-08-01T00:29:50.000Z', protocol: 6,
      private_ip: PRIVATE_IP, private_port: 51000,
      public_ip: PUBLIC_IP, public_port_start: 40000, public_port_end: 40000,
    },
    searched_from: '2026-08-01T00:00:00.000Z', lost_records: 0,
    ...over,
  });
}

const body = { gov_data_request_id: 81, public_ipv4: PUBLIC_IP, public_port: 40000, protocol: 'tcp', observed_at: OBSERVED_AT };
const sql = pattern => db.query.mock.calls.filter(([text]) => pattern.test(text));

beforeEach(() => jest.clearAllMocks());

describe('a lookup with no binding held here', () => {
  test('asks the collector and names the session that held the private address', async () => {
    databaseWith(); collectorAnswers();
    const result = await lookupAttribution(ORG, body, { actorId: 3 });

    expect(flowCollector.lookup).toHaveBeenCalledWith({
      publicIp: PUBLIC_IP, port: 40000, at: new Date(OBSERVED_AT), protocol: 6,
    });
    expect(result).toMatchObject({
      status: 'matched', attributionMethod: 'flow_collector_mapping', candidate_count: 1,
      attribution: {
        client_id: 41, contract_id: 51, username: 'subscriber-7', connection_log_id: 31,
        public_ipv4: PUBLIC_IP, private_ipv4: PRIVATE_IP, private_port_start: 51000,
        public_port_start: 40000, public_port_end: 40000, protocol: 'tcp',
        binding_type: 'create', exporter_id: 'router-1', nat_pool_id: 5,
        allocated_at: '2026-08-01T00:29:50.000Z', collector_lost_records: 0,
      },
    });
    expect(result.attribution.evidence_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(result.attribution.evidence_hash).not.toBe(result.attribution.session_evidence_hash);
    // The session is searched by the private address, inside the organization.
    const [, params] = sql(/FROM connection_logs cl\n/)[0];
    expect(params).toContain(PRIVATE_IP);
    expect(params).toContain(ORG);
    expect(params).not.toContain(PUBLIC_IP);
  });

  test('pins the evidence as its own type', async () => {
    databaseWith(); collectorAnswers();
    const result = await lookupAttribution(ORG, body, { actorId: 3 });
    const [, params] = sql(/INSERT INTO ip_attribution_case_evidence/)[0];
    expect(params[2]).toBe('flow_collector_mapping');
    expect(params[4]).toBe(31);
    expect(result.evidence_snapshot_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  test('the CSV carries the mapping', async () => {
    databaseWith(); collectorAnswers();
    const csv = attributionToCsv(await lookupAttribution(ORG, body, { pin: false }));
    expect(csv).toMatch(/flow_collector_mapping/);
    expect(csv).toMatch(new RegExp(PRIVATE_IP.replace(/\./g, '\\.')));
    expect(csv.split('\r\n')[0]).toMatch(/collector_searched_from,collector_lost_records,session_evidence_hash/);
  });

  test('does not ask about a public address outside the organization\'s NAT pools', async () => {
    databaseWith({ pools: [] }); collectorAnswers();
    const result = await lookupAttribution(ORG, body);
    expect(flowCollector.lookup).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'unavailable', reason: 'no_attribution_evidence' });
    expect(sql(/FROM nat_pools/)[0][1]).toEqual([ORG, PUBLIC_IP]);
  });

  test('answers as before when no collector is set', async () => {
    databaseWith();
    flowCollector.lookup.mockRejectedValue(Object.assign(new Error('not set'), { code: 'FLOW_COLLECTOR_NOT_SET' }));
    expect(await lookupAttribution(ORG, body)).toMatchObject({ status: 'unavailable', reason: 'no_attribution_evidence' });
  });

  test('says so when the collector does not answer', async () => {
    databaseWith();
    flowCollector.lookup.mockRejectedValue(Object.assign(new Error('down'), { code: 'FLOW_COLLECTOR_UNREACHABLE' }));
    expect(await lookupAttribution(ORG, body)).toMatchObject({ status: 'unavailable', reason: 'collector_unreachable', attributionMethod: null });
  });

  test('refuses an answer read from hours with missing records', async () => {
    databaseWith(); collectorAnswers({ lost_records: 4 });
    const result = await lookupAttribution(ORG, body);
    expect(result).toMatchObject({ status: 'unavailable', reason: 'collector_records_lost' });
    expect(result.attribution).toBeUndefined();
    expect(sql(/FROM connection_logs cl/)).toHaveLength(0);
  });

  test.each([
    ['nothing was found', { found: false, held: false, mapping: null }],
    ['the last event released it', { held: false }],
  ])('has no evidence when %s', async (_name, over) => {
    databaseWith(); collectorAnswers(over);
    expect(await lookupAttribution(ORG, body)).toMatchObject({ status: 'unavailable', reason: 'no_attribution_evidence' });
  });

  test('has no answer when no session held the private address', async () => {
    databaseWith({ sessions: [] }); collectorAnswers();
    expect(await lookupAttribution(ORG, body)).toMatchObject({ status: 'unavailable', reason: 'no_session_for_private_address' });
  });

  test('is ambiguous when two sessions could have held it', async () => {
    databaseWith({ sessions: [sessionRow(), sessionRow({ connection_log_id: 32 })] }); collectorAnswers();
    expect(await lookupAttribution(ORG, body)).toMatchObject({ status: 'ambiguous', candidate_count: 2 });
    databaseWith({ blockers: 1 });
    expect(await lookupAttribution(ORG, body)).toMatchObject({ status: 'ambiguous', reason: 'overlapping_unverified_session' });
    expect(sql(/INSERT INTO ip_attribution_case_evidence/)).toHaveLength(0);
  });

  test('a lookup without a port never asks the collector', async () => {
    db.query.mockImplementation(async (text) => {
      if (/FROM gov_data_requests/.test(text)) return [[requestCase({ public_port: null, protocol: null })]];
      if (/FROM connection_logs cl/.test(text)) return [[]];
      throw new Error(`Unexpected SQL: ${text.slice(0, 80)}`);
    });
    await lookupAttribution(ORG, { gov_data_request_id: 81, public_ipv4: PUBLIC_IP, observed_at: OBSERVED_AT });
    expect(flowCollector.lookup).not.toHaveBeenCalled();
  });
});

describe('the database takes the new evidence type', () => {
  const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');
  test('migration 054 and schema.sql', () => {
    expect(read('database', 'migrations', '054_flow_collector_evidence.sql')).toMatch(/''direct_ipv6_assignment'',''flow_collector_mapping''\) NOT NULL/);
    const schema = read('database', 'schema.sql');
    const table = schema.slice(schema.indexOf('CREATE TABLE IF NOT EXISTS ip_attribution_case_evidence'));
    expect(table.slice(0, table.indexOf('ENGINE'))).toMatch(/'flow_collector_mapping'\) NOT NULL/);
  });
});
