'use strict';
// =============================================================================
// IPFIX decoder for NAT event records
// =============================================================================
// The decoder follows the layout the router announces in its templates, so
// these tests build messages byte by byte, with the fields in different orders
// and sizes, and with fields it must read past.
// =============================================================================

const { createDecoder } = require('../src/services/natEventIpfixDecoder');

const ip = (text) => Buffer.from(text.split('.').map(Number));
const u = (value, length) => {
  const b = Buffer.alloc(length);
  let v = BigInt(value);
  for (let i = length - 1; i >= 0; i -= 1) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
};

function set(id, body) {
  const padded = body.length % 4 ? Buffer.concat([body, Buffer.alloc(4 - (body.length % 4))]) : body;
  return Buffer.concat([u(id, 2), u(padded.length + 4, 2), padded]);
}
function template(id, fields) {
  return set(2, Buffer.concat([u(id, 2), u(fields.length, 2), ...fields.map(([fid, len, pen]) => (pen
    ? Buffer.concat([u(fid | 0x8000, 2), u(len, 2), u(pen, 4)])
    : Buffer.concat([u(fid, 2), u(len, 2)])))]));
}
function message(sets, { domain = 0, exportSeconds = 1800000000 } = {}) {
  const body = Buffer.concat(sets);
  return Buffer.concat([u(10, 2), u(body.length + 16, 2), u(exportSeconds, 4), u(1, 4), u(domain, 4), body]);
}

// sourceIPv4Address, postNATSourceIPv4Address, sourceTransportPort, postNAPTSourceTransportPort,
// protocolIdentifier, natEvent, observationTimeMilliseconds, then destination fields to skip.
const NAT_TEMPLATE = [[323, 8], [230, 1], [4, 1], [8, 4], [225, 4], [7, 2], [227, 2], [12, 4], [11, 2]];
const natRecord = ({ at = 1800000000123, event = 4, proto = 6, priv = '100.64.0.5', pub = '203.0.113.2', sport = 51000, nport = 3500 }) => Buffer.concat([
  u(at, 8), u(event, 1), u(proto, 1), ip(priv), ip(pub), u(sport, 2), u(nport, 2), ip('198.51.100.9'), u(443, 2),
]);

describe('reading NAT events', () => {
  test('a template and its records in one message', () => {
    const d = createDecoder();
    const out = d.decode(message([template(260, NAT_TEMPLATE), set(260, Buffer.concat([natRecord({}), natRecord({ event: 5, at: 1800000009000 })]))]));
    expect(out).toEqual([
      { event: 'create', at: 1800000000123, protocol: 6, privateIp: '100.64.0.5', privatePort: 51000, publicIp: '203.0.113.2', publicPortStart: 3500, publicPortEnd: 3500 },
      { event: 'delete', at: 1800000009000, protocol: 6, privateIp: '100.64.0.5', privatePort: 51000, publicIp: '203.0.113.2', publicPortStart: 3500, publicPortEnd: 3500 },
    ]);
    expect(d.counters).toMatchObject({ messages: 1, records: 2, templates: 1, withoutTemplate: 0, malformed: 0 });
  });

  test('the destination address and port are never kept', () => {
    const [record] = createDecoder().decode(message([template(260, NAT_TEMPLATE), set(260, natRecord({}))]));
    expect(JSON.stringify(record)).not.toMatch(/198\.51\.100\.9|443/);
  });

  test('the template is remembered for later messages', () => {
    const d = createDecoder();
    expect(d.decode(message([template(260, NAT_TEMPLATE)]))).toEqual([]);
    expect(d.decode(message([set(260, natRecord({ nport: 4000 }))]))).toHaveLength(1);
  });

  test('records whose template has not arrived are counted, not guessed at', () => {
    const d = createDecoder();
    expect(d.decode(message([set(260, natRecord({}))]))).toEqual([]);
    expect(d.counters.withoutTemplate).toBe(1);
  });

  test('templates are kept apart per observation domain', () => {
    const d = createDecoder();
    d.decode(message([template(260, NAT_TEMPLATE)], { domain: 1 }));
    expect(d.decode(message([set(260, natRecord({}))], { domain: 2 }))).toEqual([]);
    expect(d.decode(message([set(260, natRecord({}))], { domain: 1 }))).toHaveLength(1);
  });

  test('a different field order and sizes are followed', () => {
    const d = createDecoder();
    const fields = [[225, 4], [227, 2], [8, 4], [7, 2], [4, 1], [230, 1], [152, 8]];
    const record = Buffer.concat([ip('203.0.113.7'), u(9000, 2), ip('100.64.3.3'), u(40000, 2), u(17, 1), u(10, 1), u(1800000001000, 8)]);
    expect(d.decode(message([template(300, fields), set(300, record)]))).toEqual([
      { event: 'create', at: 1800000001000, protocol: 17, privateIp: '100.64.3.3', privatePort: 40000, publicIp: '203.0.113.7', publicPortStart: 9000, publicPortEnd: 9000 },
    ]);
  });

  test('vendor fields and variable-length fields are read past', () => {
    const d = createDecoder();
    const fields = [[8, 4], [1, 4, 14988], [371, 65535], [225, 4], [227, 2]];
    const record = Buffer.concat([ip('100.64.0.9'), u(7, 4), u(3, 1), Buffer.from('abc'), ip('203.0.113.1'), u(2222, 2)]);
    const out = d.decode(message([template(301, fields), set(301, record)]));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ privateIp: '100.64.0.9', publicIp: '203.0.113.1', publicPortStart: 2222, event: 'create' });
  });

  test('with no event time, the time the message was exported is used', () => {
    const d = createDecoder();
    const out = d.decode(message([template(302, [[8, 4], [225, 4], [227, 2]]), set(302, Buffer.concat([ip('100.64.0.9'), ip('203.0.113.1'), u(2222, 2)]))], { exportSeconds: 1800000500 }));
    expect(out[0].at).toBe(1800000500000);
  });

  test('a port block event carries its range and no private port', () => {
    const d = createDecoder();
    const fields = [[230, 1], [8, 4], [225, 4], [361, 2], [362, 2], [323, 8]];
    const record = Buffer.concat([u(16, 1), ip('100.64.0.5'), ip('203.0.113.2'), u(3024, 2), u(5023, 2), u(1800000002000, 8)]);
    expect(d.decode(message([template(303, fields), set(303, record)]))).toEqual([
      { event: 'block_allocate', at: 1800000002000, protocol: null, privateIp: '100.64.0.5', privatePort: null, publicIp: '203.0.113.2', publicPortStart: 3024, publicPortEnd: 5023 },
    ]);
  });
});

describe('what is left out', () => {
  test('a pool-exhausted event, an unknown event and a record with no public address', () => {
    const d = createDecoder();
    const sets = [template(260, NAT_TEMPLATE), set(260, Buffer.concat([natRecord({ event: 3 }), natRecord({ event: 99 })])),
      template(304, [[8, 4], [7, 2]]), set(304, Buffer.concat([ip('100.64.0.9'), u(1, 2)]))];
    expect(d.decode(message(sets))).toEqual([]);
    expect(d.counters.ignored).toBe(3);
  });

  test('a withdrawn template stops being used', () => {
    const d = createDecoder();
    d.decode(message([template(260, NAT_TEMPLATE)]));
    d.decode(message([template(260, [])]));
    expect(d.decode(message([set(260, natRecord({}))]))).toEqual([]);
    expect(d.templateCount()).toBe(0);
  });

  test('options templates describe the exporter and give no records', () => {
    const d = createDecoder();
    const options = set(3, Buffer.concat([u(400, 2), u(2, 2), u(1, 2), u(149, 4), u(41, 8)]));
    expect(d.decode(message([options]))).toEqual([]);
    expect(d.templateCount()).toBe(0);
  });
});

describe('damaged or foreign packets', () => {
  test.each([
    ['not a buffer', 'hello'],
    ['too short', Buffer.alloc(8)],
    ['NetFlow v9, not IPFIX', Buffer.concat([u(9, 2), Buffer.alloc(18)])],
  ])('%s is counted and gives nothing', (_name, packet) => {
    const d = createDecoder();
    expect(d.decode(packet)).toEqual([]);
    expect(d.counters.malformed).toBe(1);
  });

  test('a set that claims to run past the message is refused', () => {
    const d = createDecoder();
    const bad = Buffer.concat([u(260, 2), u(400, 2), Buffer.alloc(8)]);
    expect(d.decode(message([template(260, NAT_TEMPLATE), bad]))).toEqual([]);
    expect(d.counters.malformed).toBe(1);
  });

  test('a record cut short by a bad length field does not crash the decoder', () => {
    const d = createDecoder();
    const fields = [[8, 4], [371, 65535], [225, 4], [227, 2]];
    const record = Buffer.concat([ip('100.64.0.9'), u(200, 1), Buffer.from('abc'), ip('203.0.113.1'), u(2222, 2)]);
    expect(d.decode(message([template(305, fields), set(305, record)]))).toEqual([]);
    expect(d.counters.malformed).toBe(1);
  });

  test('random bytes never throw', () => {
    const d = createDecoder();
    let seed = 7;
    const next = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed & 0xff; };
    for (let i = 0; i < 300; i += 1) {
      const packet = Buffer.from(Array.from({ length: 16 + (next() % 120) }, next));
      packet.writeUInt16BE(10, 0);
      expect(() => d.decode(packet)).not.toThrow();
    }
  });
});
