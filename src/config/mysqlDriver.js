// =============================================================================
// VigaBSS — the MySQL driver, as every connection in this project opens it
// =============================================================================
// MySQL's default sign-in (caching_sha2_password) encrypts the password with
// the server's RSA public key when the connection has no TLS. The driver has
// to fetch that key first, and since mysql2 3.26 it refuses to unless told it
// may: on a network others can reach, whoever sits between could hand over a
// key of their own and read the password.
//
// The bundled database is a container on the same host, reached over that
// host's private container network, where nobody sits between. Such a
// connection is allowed to fetch the key. A database on another machine is
// not: it has to be reached over TLS (the `ssl` option).
//
// Use this file in place of require('mysql2/promise').
// =============================================================================

const mysql = require('mysql2/promise');

/**
 * Is this host on the same machine? "localhost", a loopback address, or a
 * name without a dot, which is how one container names another.
 */
function isLocalHost(host) {
  const name = String(host || 'localhost').trim().toLowerCase();
  if (name === 'localhost' || name === '::1' || /^127\./.test(name)) return true;
  return !name.includes('.') && !name.includes(':');
}

/** The options as given, plus leave to fetch the key where that is safe. */
function withKeyRetrieval(options) {
  if (!options || typeof options !== 'object') return options;
  if (options.ssl || options.allowPublicKeyRetrieval !== undefined) return options;
  if (!options.socketPath && !isLocalHost(options.host)) return options;
  return { ...options, allowPublicKeyRetrieval: true };
}

module.exports = Object.assign(Object.create(mysql), {
  createPool: (options) => mysql.createPool(withKeyRetrieval(options)),
  createConnection: (options) => mysql.createConnection(withKeyRetrieval(options)),
  isLocalHost,
  withKeyRetrieval,
});
