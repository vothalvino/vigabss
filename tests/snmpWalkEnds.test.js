// =============================================================================
// VigaBSS — an SNMP walk always ends (real net-snmp, agent on loopback)
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));

const dgram = require('node:dgram');
const snmp = require('net-snmp');
const { snmpSubtree } = require('../src/services/snmpPoller');

const TABLE = '1.3.6.1.2.1.2.2.1.10';

describe('snmpSubtree()', () => {
  let agent;
  let session;
  let port;

  // An agent with one value, below the table that is asked for. net-snmp's own
  // agent then answers every request for the table with the table's own OID.
  beforeAll(async () => {
    const probe = dgram.createSocket('udp4');
    await new Promise(resolve => probe.bind(0, '127.0.0.1', resolve));
    ({ port } = probe.address());
    await new Promise(resolve => probe.close(resolve));
    agent = snmp.createAgent({ port, address: '127.0.0.1', disableAuthorization: true }, () => {});
    const mib = agent.getMib();
    mib.registerProvider({
      name: 'uptime', type: snmp.MibProviderType.Scalar, oid: '1.3.6.1.2.1.1.3',
      scalarType: snmp.ObjectType.TimeTicks, maxAccess: snmp.MaxAccess['read-only'],
    });
    mib.setScalarValue('uptime', 100);
  });
  afterAll(() => {
    session?.close();
    agent.close();
  });

  test('an agent that keeps giving the same OID', async () => {
    session = snmp.createSession('127.0.0.1', 'public', { port, version: snmp.Version2c });
    expect(await snmpSubtree(session, TABLE)).toEqual([]);
  }, 5000);

  // Feed answers the way net-snmp does: ask again until the callback says stop.
  const walk = async (answers) => {
    let asked = 0;
    const rows = await snmpSubtree({
      subtree(_oid, feed, done) {
        for (; asked < 50; asked += 1) {
          if (!answers[asked % answers.length] || feed(answers[asked % answers.length])) break;
        }
        done(null);
      },
    }, TABLE);
    return { asked, rows: rows.map(row => Number(row.oid.split('.').pop())) };
  };
  const row = index => ({ oid: `${TABLE}.${index}`, type: snmp.ObjectType.Counter, value: index });

  test('an agent that starts the table again: every row once', async () => {
    expect(await walk([[row(1), row(2)], [row(3)]])).toEqual({ asked: 2, rows: [1, 2, 3] });
  });

  test('rows out of order are kept', async () => {
    expect(await walk([[row(1), row(10), row(2)], [row(3)], null])).toEqual({ asked: 2, rows: [1, 10, 2, 3] });
  });
});
