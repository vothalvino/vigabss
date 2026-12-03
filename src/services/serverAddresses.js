// =============================================================================
// VigaBSS — the addresses outside providers see this installation call from
// =============================================================================
// A payment gateway or PAC provider marked "IP-restricted" only accepts calls
// from IP addresses registered with it. Those are this server's address and,
// because a standby server calls the provider after a switch-over, each
// standby's address too. The pages that edit a provider show this list.
// =============================================================================

const dns = require('dns').promises;
const config = require('../config');
const db = require('../config/database');

/** This server's public addresses: what its own name resolves to. */
async function ownAddresses() {
  let host;
  try { host = new URL(config.appUrl).hostname.replace(/^\[|\]$/g, ''); } catch (_err) { return { host: '', addresses: [] }; }
  try {
    const found = await dns.lookup(host, { all: true });
    return { host, addresses: [...new Set(found.map((entry) => entry.address))] };
  } catch (_err) {
    return { host, addresses: [] };
  }
}

/**
 * The servers whose addresses a restricted provider must accept.
 * `address` is null for a standby that has not connected yet.
 */
async function servers() {
  const own = await ownAddresses();
  const [standbys] = await db.query(
    `SELECT name, last_address FROM standby_servers
      WHERE status <> 'revoked' ORDER BY id ASC LIMIT 100`,
  );
  return [
    { role: 'main', name: own.host, addresses: own.addresses },
    ...standbys.map((row) => ({
      role: 'standby',
      name: row.name,
      addresses: row.last_address ? [String(row.last_address).replace(/^::ffff:/, '')] : [],
    })),
  ];
}

/**
 * Every provider of the installation marked IP-restricted, for the install
 * operator's standby page. Names only: the operator runs the servers, and the
 * organizations own the providers.
 */
async function restrictedProviders() {
  const [gateways] = await db.query(
    `SELECT name FROM payment_gateways
      WHERE ip_restricted = 1 AND status = 'active' AND deleted_at IS NULL ORDER BY name ASC LIMIT 100`,
  );
  const [pacs] = await db.query(
    `SELECT label AS name FROM pac_providers
      WHERE ip_restricted = 1 AND status = 'active' AND deleted_at IS NULL ORDER BY label ASC LIMIT 100`,
  );
  return [
    ...gateways.map((row) => ({ kind: 'payment_gateway', name: row.name })),
    ...pacs.map((row) => ({ kind: 'pac_provider', name: row.name })),
  ];
}

module.exports = { servers, restrictedProviders };
