'use strict';
// =============================================================================
// Fixed port blocks for shared IPv4 (CGNAT)
// =============================================================================
// Each private address of a NAT pool has one public address and one fixed port
// range, so a public address and port lead back to the private address with
// no connection log.
// =============================================================================

const fs = require('fs');
const path = require('path');
const svc = require('../src/services/cgnatPortBlockService');

const pool = (extra = {}) => ({
  id: 3, name: 'North', internal_subnet: '100.64.0.0/29',
  external_ip_start: '203.0.113.1', external_ip_end: '203.0.113.2',
  port_range_start: 1024, port_range_end: 9023, max_ports_per_subscriber: 2000, ...extra,
});

describe('the plan', () => {
  test('sizes come from the pool settings', () => {
    expect(svc.summarize(pool())).toEqual({
      internal_subnet: '100.64.0.0/29', private_addresses: 8, public_addresses: 2,
      port_range_start: 1024, port_range_end: 9023, ports_per_subscriber: 2000,
      subscribers_per_public_address: 4, capacity: 8, fits: true, public_addresses_needed: 2,
    });
  });

  test('with no port range set, ports 1024 to 65535 are used', () => {
    const s = svc.summarize(pool({ port_range_start: null, port_range_end: null }));
    expect([s.port_range_start, s.port_range_end, s.subscribers_per_public_address]).toEqual([1024, 65535, 32]);
  });

  test('a pool with too few public addresses says how many it needs', () => {
    const s = svc.summarize(pool({ internal_subnet: '100.64.0.0/27' }));
    expect(s).toMatchObject({ private_addresses: 32, capacity: 8, fits: false, public_addresses_needed: 8 });
  });

  test('an internal subnet that is not on its boundary is read as the block it is in', () => {
    expect(svc.summarize(pool({ internal_subnet: '100.64.0.5/29' })).internal_subnet).toBe('100.64.0.0/29');
  });

  test.each([
    [{ internal_subnet: null }, /internal subnet/],
    [{ internal_subnet: '2001:db8::/64' }, /internal subnet/],
    [{ external_ip_start: 'x' }, /public IPv4/],
    [{ external_ip_end: '203.0.113.0' }, /comes before/],
    [{ port_range_start: 9000, port_range_end: 8000 }, /last port/],
    [{ max_ports_per_subscriber: 9000 }, /smaller than the ports/],
    [{ internal_subnet: '10.0.0.0/8' }, /too large/],
  ])('refuses %j', (extra, message) => {
    expect(() => svc.summarize(pool(extra))).toThrow(message);
    try { svc.summarize(pool(extra)); } catch (err) { expect(err.status).toBe(422); }
  });
});

describe('finding a block', () => {
  test('every private address has its own block, and the way back finds it', () => {
    const seen = new Set();
    for (let i = 0; i < 8; i += 1) {
      const block = svc.forward(pool(), `100.64.0.${i}`);
      const key = `${block.public_ip}:${block.port_start}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      expect(block.port_end - block.port_start + 1).toBe(2000);
      for (const port of [block.port_start, block.port_end]) {
        expect(svc.reverse(pool(), block.public_ip, port)).toEqual(block);
      }
    }
  });

  test('the fifth address is the second block of the second public address', () => {
    expect(svc.forward(pool(), '100.64.0.5')).toEqual({ private_ip: '100.64.0.5', public_ip: '203.0.113.2', port_start: 3024, port_end: 5023 });
  });

  test('an address or port outside the plan belongs to nobody', () => {
    expect(svc.forward(pool(), '100.64.0.8')).toBeNull();
    expect(svc.forward(pool(), '10.0.0.1')).toBeNull();
    expect(svc.reverse(pool(), '203.0.113.3', 2000)).toBeNull();
    expect(svc.reverse(pool(), '203.0.113.1', 1023)).toBeNull();
    expect(svc.reverse(pool(), '203.0.113.1', 9024)).toBeNull();
  });

  test('when the pool is too small, the addresses past its room have no block', () => {
    const small = pool({ internal_subnet: '100.64.0.0/27' });
    expect(svc.forward(small, '100.64.0.7')).not.toBeNull();
    expect(svc.forward(small, '100.64.0.8')).toBeNull();
  });

  test('a wrong address or port is refused', () => {
    expect(() => svc.forward(pool(), 'abc')).toThrow(/private IPv4/);
    expect(() => svc.reverse(pool(), 'abc', 80)).toThrow(/public IPv4/);
    expect(() => svc.reverse(pool(), '203.0.113.1', 'x')).toThrow(/port/);
    expect(() => svc.reverse(pool(), '203.0.113.1', 70000)).toThrow(/port/);
  });
});

describe('the RouterOS 7 commands', () => {
  const script = svc.routerOsScript(pool());
  const lines = script.trim().split('\n').filter((l) => !l.startsWith('#'));

  test('replace its own earlier rules, and only its own', () => {
    expect(lines[0]).toBe('/ip firewall nat');
    expect(lines[1]).toBe('remove [find where comment="vigabss-cgnat-3"]');
    for (const line of lines.slice(2)) expect(line).toMatch(/comment="vigabss-cgnat-3"$/);
  });

  test('send the pool through one chain per public address', () => {
    expect(lines[2]).toBe('add chain=srcnat src-address=100.64.0.0/29 out-interface-list=WAN action=jump jump-target=vigabss-cgnat-3 comment="vigabss-cgnat-3"');
    expect(lines.filter((l) => l.startsWith('add chain=vigabss-cgnat-3 '))).toEqual([
      'add chain=vigabss-cgnat-3 src-address=100.64.0.0-100.64.0.3 action=jump jump-target=vigabss-cgnat-3-1 comment="vigabss-cgnat-3"',
      'add chain=vigabss-cgnat-3 src-address=100.64.0.4-100.64.0.7 action=jump jump-target=vigabss-cgnat-3-2 comment="vigabss-cgnat-3"',
    ]);
  });

  test('give each client its block for TCP and UDP, matching the lookup', () => {
    for (let i = 0; i < 8; i += 1) {
      const block = svc.forward(pool(), `100.64.0.${i}`);
      for (const protocol of ['tcp', 'udp']) {
        expect(script).toContain(`src-address=${block.private_ip} protocol=${protocol} action=src-nat to-addresses=${block.public_ip} to-ports=${block.port_start}-${block.port_end} `);
      }
    }
    // Ping and other protocols leave from the same public address.
    expect(lines).toContain('add chain=vigabss-cgnat-3-2 action=src-nat to-addresses=203.0.113.2 comment="vigabss-cgnat-3"');
  });

  test('the interface list name cannot carry a command', () => {
    const out = svc.routerOsScript(pool(), { wanInterfaceList: 'internet"; /system reset-configuration' });
    expect(out).toContain('out-interface-list=internet system reset-configuration action=jump');
    expect(out).not.toMatch(/[";]\s*\/system/);
    expect(svc.routerOsScript(pool({ name: 'A"\nremove' }))).toContain('NAT pool "Aremove"');
  });

  test('a pool that is too small gets no commands', () => {
    expect(() => svc.routerOsScript(pool({ internal_subnet: '100.64.0.0/27' }))).toThrow(/8 needed/);
  });
});

describe('the routes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'natManagement.js'), 'utf8');

  test('read the pool inside the caller\'s organization', () => {
    expect(src).toMatch(/SELECT \* FROM nat_pools WHERE id = \? AND organization_id = \? AND deleted_at IS NULL',\n\s+\[req\.params\.id, req\.orgId\]/);
    expect(src.match(/await loadPool\(req\)/g)).toHaveLength(3);
  });

  test('need the pool view permission', () => {
    for (const route of ["'/:id/port-blocks'", "'/:id/port-blocks/lookup'", "'/:id/port-blocks/routeros'"]) {
      expect(src).toContain(`router.get(${route}, requirePermission('nat_pools.view')`);
    }
  });
});
