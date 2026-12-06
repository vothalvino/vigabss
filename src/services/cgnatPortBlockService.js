'use strict';

// =============================================================================
// VigaBSS 5.0 — fixed port blocks for shared IPv4 (CGNAT)
// =============================================================================
// Every private address of a NAT pool is given one public address and one
// fixed range of ports on it (RFC 7422). Nothing is logged per connection: a
// public address and port lead back to the private address by arithmetic, and
// the RADIUS session log says which subscriber held that private address at
// the time.
//
// The mapping is a pure function of the pool's settings:
//   index  = private address - first address of the internal subnet
//   public = first public address + floor(index / blocks per public address)
//   ports  = first port + (index mod blocks per public address) * ports each
//
// Changing the internal subnet, the public range, the port range or the ports
// per subscriber changes the mapping, so a lookup about the past must be made
// with the settings in force then.
//
// The router commands are for MikroTik RouterOS 7.
// =============================================================================

const net = require('net');

const DEFAULT_PORT_START = 1024;
const DEFAULT_PORT_END = 65535;
/** A plan larger than this is refused: the rule list would not be workable. */
const MAX_SUBSCRIBERS = 65536;

function invalid(message) {
  return Object.assign(new Error(message), { status: 422 });
}

function ipToInt(ip) {
  return String(ip).split('.').reduce((acc, part) => (acc * 256) + Number(part), 0);
}

function intToIp(n) {
  return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

/**
 * Read a NAT pool's settings into the numbers the mapping needs.
 * @param {object} pool nat_pools row
 * @throws 422 with the setting that is missing or wrong
 */
function planFor(pool) {
  const [subnetAddr, subnetLenText, ...rest] = String(pool.internal_subnet || '').trim().split('/');
  const subnetLen = Number(subnetLenText);
  if (rest.length || !net.isIPv4(subnetAddr) || !Number.isInteger(subnetLen) || subnetLen < 8 || subnetLen > 32) {
    throw invalid('Set the pool\'s internal subnet as an IPv4 block, for example 100.64.0.0/22');
  }
  if (!net.isIPv4(String(pool.external_ip_start || '')) || !net.isIPv4(String(pool.external_ip_end || ''))) {
    throw invalid('Set the pool\'s first and last public IPv4 address');
  }
  const privateCount = 2 ** (32 - subnetLen);
  const privateStart = Math.floor(ipToInt(subnetAddr) / privateCount) * privateCount;
  const publicStart = ipToInt(pool.external_ip_start);
  const publicEnd = ipToInt(pool.external_ip_end);
  if (publicEnd < publicStart) throw invalid('The last public address comes before the first');

  const portStart = Number(pool.port_range_start) || DEFAULT_PORT_START;
  const portEnd = Number(pool.port_range_end) || DEFAULT_PORT_END;
  const portsEach = Number(pool.max_ports_per_subscriber);
  if (portEnd < portStart) throw invalid('The last port comes before the first');
  if (!Number.isInteger(portsEach) || portsEach < 1) throw invalid('Set the ports per subscriber');

  const blocksPerPublic = Math.floor((portEnd - portStart + 1) / portsEach);
  if (blocksPerPublic < 1) throw invalid('The port range is smaller than the ports per subscriber');
  const publicCount = publicEnd - publicStart + 1;
  const capacity = publicCount * blocksPerPublic;
  if (privateCount > MAX_SUBSCRIBERS) throw invalid('The internal subnet is too large for fixed port blocks; use a /16 or smaller');

  return {
    privateStart, privateCount, publicStart, publicCount,
    portStart, portEnd, portsEach, blocksPerPublic, capacity,
    // Every private address needs a block, or some subscribers would have no way out.
    fits: capacity >= privateCount,
    publicNeeded: Math.ceil(privateCount / blocksPerPublic),
  };
}

/** A summary for the screen: sizes, and whether every private address has a block. */
function summarize(pool) {
  const plan = planFor(pool);
  return {
    internal_subnet: `${intToIp(plan.privateStart)}/${32 - Math.log2(plan.privateCount)}`,
    private_addresses: plan.privateCount,
    public_addresses: plan.publicCount,
    port_range_start: plan.portStart,
    port_range_end: plan.portEnd,
    ports_per_subscriber: plan.portsEach,
    subscribers_per_public_address: plan.blocksPerPublic,
    capacity: plan.capacity,
    fits: plan.fits,
    public_addresses_needed: plan.publicNeeded,
  };
}

function blockAt(plan, index) {
  const first = plan.portStart + ((index % plan.blocksPerPublic) * plan.portsEach);
  return {
    private_ip: intToIp(plan.privateStart + index),
    public_ip: intToIp(plan.publicStart + Math.floor(index / plan.blocksPerPublic)),
    port_start: first,
    port_end: first + plan.portsEach - 1,
  };
}

/** Private address → its public address and port block; null when it has none. */
function forward(pool, privateIp) {
  if (!net.isIPv4(String(privateIp || ''))) throw invalid('Enter a private IPv4 address');
  const plan = planFor(pool);
  const index = ipToInt(privateIp) - plan.privateStart;
  if (index < 0 || index >= plan.privateCount || index >= plan.capacity) return null;
  return blockAt(plan, index);
}

/** Public address and port → the private address that owns that block; null when nobody does. */
function reverse(pool, publicIp, port) {
  if (!net.isIPv4(String(publicIp || ''))) throw invalid('Enter a public IPv4 address');
  const portNumber = Number(port);
  if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) throw invalid('Enter a port between 1 and 65535');
  const plan = planFor(pool);
  const publicIndex = ipToInt(publicIp) - plan.publicStart;
  if (publicIndex < 0 || publicIndex >= plan.publicCount) return null;
  const blockIndex = Math.floor((portNumber - plan.portStart) / plan.portsEach);
  if (portNumber < plan.portStart || blockIndex >= plan.blocksPerPublic) return null;
  const index = (publicIndex * plan.blocksPerPublic) + blockIndex;
  if (index >= plan.privateCount) return null;
  return blockAt(plan, index);
}

/** Only these characters go into a router command; anything else is dropped. */
function safeName(text) {
  return String(text || '').replace(/[^A-Za-z0-9 ._-]/g, '').trim();
}

/**
 * The RouterOS 7 commands that put the plan on the router. One chain per
 * public address keeps the rule a packet has to pass short: a packet meets
 * one jump per public address, then two rules per subscriber on that address.
 *
 * @param {object} pool nat_pools row
 * @param {{ wanInterfaceList?: string }} [opts]
 * @returns {string}
 */
function routerOsScript(pool, { wanInterfaceList = 'WAN' } = {}) {
  const plan = planFor(pool);
  if (!plan.fits) {
    throw invalid(`This pool has blocks for ${plan.capacity} subscribers but ${plan.privateCount} private addresses; add public addresses (${plan.publicNeeded} needed) or lower the ports per subscriber`);
  }
  const wan = safeName(wanInterfaceList) || 'WAN';
  const tag = `vigabss-cgnat-${Number(pool.id)}`;
  const subnet = `${intToIp(plan.privateStart)}/${32 - Math.log2(plan.privateCount)}`;
  const lines = [
    `# VigaBSS fixed port blocks for NAT pool "${safeName(pool.name)}" (RouterOS 7)`,
    `# ${plan.privateCount} private addresses, ${plan.portsEach} ports each, ${plan.blocksPerPublic} subscribers per public address.`,
    '# Running it again replaces the rules it made before.',
    '/ip firewall nat',
    `remove [find where comment="${tag}"]`,
    `add chain=srcnat src-address=${subnet} out-interface-list=${wan} action=jump jump-target=${tag} comment="${tag}"`,
  ];
  for (let publicIndex = 0; publicIndex * plan.blocksPerPublic < plan.privateCount; publicIndex += 1) {
    const first = publicIndex * plan.blocksPerPublic;
    const last = Math.min(first + plan.blocksPerPublic, plan.privateCount) - 1;
    const publicIp = intToIp(plan.publicStart + publicIndex);
    const chain = `${tag}-${publicIndex + 1}`;
    const range = `${intToIp(plan.privateStart + first)}-${intToIp(plan.privateStart + last)}`;
    lines.push(`add chain=${tag} src-address=${range} action=jump jump-target=${chain} comment="${tag}"`);
    for (let index = first; index <= last; index += 1) {
      const block = blockAt(plan, index);
      for (const protocol of ['tcp', 'udp']) {
        lines.push(`add chain=${chain} src-address=${block.private_ip} protocol=${protocol} action=src-nat to-addresses=${publicIp} to-ports=${block.port_start}-${block.port_end} comment="${tag}"`);
      }
    }
    // Ping and other protocols without ports leave from the same public address.
    lines.push(`add chain=${chain} action=src-nat to-addresses=${publicIp} comment="${tag}"`);
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { planFor, summarize, forward, reverse, routerOsScript, MAX_SUBSCRIBERS };
