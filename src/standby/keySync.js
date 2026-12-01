// =============================================================================
// VigaBSS standby — keeping the main server's WireGuard hub keys
// =============================================================================
// Routers and tunnel clients pin the hub's public key, so a standby that is
// made the main server must hold the same keys. Each round the standby's
// WireGuard helper names a receiving key, the main server's helper seals its
// keys to it, and the standby's helper writes them into its own key folder
// (services/wireguardKeyTransfer.js). This program only carries the sealed
// blob: it cannot read it.
// =============================================================================

const http = require('http');

const SOCKET_PATH = process.env.WG_HELPER_SOCKET || '';

/** One operation on the local WireGuard helper. */
function callLocalHelper(operation, params = {}, socketPath = SOCKET_PATH) {
  const payload = JSON.stringify({ operation, params });
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath, path: '/v1/operation', method: 'POST', timeout: 15000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        let parsed = {};
        try { parsed = JSON.parse(body); } catch (_) { /* reported below */ }
        if (res.statusCode !== 200) reject(new Error(parsed.error || `the WireGuard helper answered ${res.statusCode}`));
        else resolve(parsed.data);
      });
    });
    req.on('timeout', () => req.destroy(new Error('the WireGuard helper did not answer in time')));
    req.on('error', reject);
    req.end(payload);
  });
}

/**
 * One round. Never throws.
 * @returns {Promise<{wireguard_keys_at: string|null, wireguard_keys: 'copied'|'none'|null, wireguard_keys_error: string|null}>}
 */
async function syncKeys({ mainUrl, token, helper = callLocalHelper, available = Boolean(SOCKET_PATH), fetchImpl = fetch, previous = {}, now = () => new Date() }) {
  const failed = (reason) => ({ wireguard_keys_at: previous.wireguard_keys_at ?? null, wireguard_keys: previous.wireguard_keys ?? null, wireguard_keys_error: String(reason).slice(0, 300) });
  if (!available) return failed('This server has no WireGuard helper');
  try {
    const { recipient } = await helper('keyTransferReceiver');
    const res = await fetchImpl(`${mainUrl}/api/v1/standby-link/wireguard-keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ recipient }),
      signal: globalThis.AbortSignal.timeout(30000),
    });
    if (!res.ok) return failed(`The main server answered ${res.status} to the WireGuard keys`);
    const sealed = (await res.json())?.data?.sealed;
    // The main server never turned its hub on: there are no keys to keep.
    if (!sealed) return { wireguard_keys_at: now().toISOString(), wireguard_keys: 'none', wireguard_keys_error: null };
    await helper('importHubKeys', { sealed });
    return { wireguard_keys_at: now().toISOString(), wireguard_keys: 'copied', wireguard_keys_error: null };
  } catch (err) {
    return failed(err.name === 'TimeoutError' ? 'The main server did not answer in time' : `The WireGuard keys could not be copied (${err.code || err.message})`);
  }
}

module.exports = { syncKeys, callLocalHelper };
