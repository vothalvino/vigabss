// Providers that only accept registered IP addresses: the flag, and the list
// of addresses to register (src/services/serverAddresses.js).

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('dns', () => ({ promises: { lookup: jest.fn() } }));
const db = require('../src/config/database');
const dns = require('dns').promises;
const config = require('../src/config');
const serverAddresses = require('../src/services/serverAddresses');

describe('the addresses a restricted provider must accept', () => {
  const appUrl = config.appUrl;
  beforeAll(() => { config.appUrl = 'https://bss.example.com'; });
  afterAll(() => { config.appUrl = appUrl; });
  beforeEach(() => { db.query.mockReset(); dns.lookup.mockReset(); });

  test('lists this server by what its name resolves to, then each standby', async () => {
    dns.lookup.mockResolvedValue([{ address: '203.0.113.10' }, { address: '203.0.113.10' }, { address: '2001:db8::1' }]);
    db.query.mockResolvedValueOnce([[
      { name: 'second site', last_address: '::ffff:198.51.100.7' },
      { name: 'not yet', last_address: null },
    ]]);
    expect(await serverAddresses.servers()).toEqual([
      { role: 'main', name: 'bss.example.com', addresses: ['203.0.113.10', '2001:db8::1'] },
      { role: 'standby', name: 'second site', addresses: ['198.51.100.7'] },
      { role: 'standby', name: 'not yet', addresses: [] },
    ]);
    expect(dns.lookup).toHaveBeenCalledWith('bss.example.com', { all: true });
    expect(db.query.mock.calls[0][0]).toMatch(/status <> 'revoked'/);
  });

  test('a name that does not resolve leaves this server without an address', async () => {
    dns.lookup.mockRejectedValue(new Error('ENOTFOUND'));
    db.query.mockResolvedValueOnce([[]]);
    expect(await serverAddresses.servers()).toEqual([{ role: 'main', name: 'bss.example.com', addresses: [] }]);
  });

  test('the restricted providers are the active, undeleted ones marked so', async () => {
    db.query.mockResolvedValueOnce([[{ name: 'Gateway A' }]]).mockResolvedValueOnce([[{ name: 'PAC B' }]]);
    expect(await serverAddresses.restrictedProviders()).toEqual([
      { kind: 'payment_gateway', name: 'Gateway A' },
      { kind: 'pac_provider', name: 'PAC B' },
    ]);
    for (const [sql] of db.query.mock.calls) {
      expect(sql).toMatch(/ip_restricted = 1 AND status = 'active' AND deleted_at IS NULL/);
    }
  });
});

describe('the IP-restricted flag', () => {
  test('both provider forms accept it and both models store it', () => {
    const gw = require('../src/middleware/schemas/paymentGateways');
    const pac = require('../src/middleware/schemas/pacProviders');
    for (const schema of [gw.createPaymentGateway, gw.updatePaymentGateway, pac.createPacProvider, pac.updatePacProvider]) {
      expect(schema.ip_restricted).toEqual({ type: 'boolean' });
    }
    expect(require('../src/models/PaymentGateway').fillable).toContain('ip_restricted');
    expect(require('../src/models/PacProvider').fillable).toContain('ip_restricted');
  });
});
