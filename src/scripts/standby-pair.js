// =============================================================================
// VigaBSS — pair this server with a main server (run by install.sh)
// =============================================================================
// Reads the one-time pairing code from STANDBY_CODE (or from standard input
// with STANDBY_CODE_STDIN=1), presents it to the main
// server it names, and prints what the installer must write to .env.prod, one
// KEY=value per line. Nothing else goes to standard output; problems go to
// standard error with a non-zero exit.
//
// The code and everything in the answer are secrets: the code arrives in the
// environment and the answer leaves on standard output, never on a command
// line. A pairing code works once, so a run that fails after the main server
// answered needs a new code.
// =============================================================================

const SHARED = ['ENCRYPTION_KEY', 'ENCRYPTION_KEYS_PREVIOUS', 'JWT_SECRET'];
// A value is written to an env file: refuse anything that could break out of
// its line or be read as quoting.
const SAFE_VALUE = /^[A-Za-z0-9_.,:/+=@-]*$/;

function decode(code) {
  if (typeof code !== 'string' || !code.startsWith('vbs1_')) throw new Error('That is not a pairing code. Copy it again from the main server.');
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(code.slice(5), 'base64url').toString('utf8'));
  } catch (err) {
    throw new Error('The pairing code is incomplete. Copy it again from the main server.', { cause: err });
  }
  const url = String(parsed.u || '').replace(/\/+$/, '');
  const allowed = process.env.STANDBY_ALLOW_HTTP === '1' ? /^https?:\/\/[^/\s]+$/ : /^https:\/\/[^/\s]+$/;
  if (!allowed.test(url)) throw new Error('The pairing code does not name an https:// main server.');
  return { url };
}

async function pair(code, { fetchImpl = fetch } = {}) {
  const { url } = decode(code);
  let res;
  try {
    res = await fetchImpl(`${url}/api/v1/standby-link/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
      signal: globalThis.AbortSignal.timeout(30000),
    });
  } catch (err) {
    throw new Error(`The main server at ${url} could not be reached (${err.cause?.code || err.name}).`, { cause: err });
  }
  if (res.status === 403) throw new Error('The main server refused the pairing code: it was already used or has expired. Add the standby again there to get a new code.');
  if (res.status === 404) throw new Error(`The main server at ${url} does not support standby servers yet. Update it first.`);
  if (!res.ok) throw new Error(`The main server answered ${res.status} to the pairing request.`);
  const { data } = await res.json();
  if (!data?.link_token || !data.database?.password) throw new Error('The main server sent an incomplete answer.');

  const out = {
    STANDBY_MAIN_URL: url,
    STANDBY_LINK_TOKEN: data.link_token,
    DB_NAME: data.database.name,
    DB_USER: data.database.user,
    DB_PASSWORD: data.database.password,
  };
  for (const key of SHARED) {
    if (data.secrets?.[key]) out[key] = data.secrets[key];
  }
  for (const [key, value] of Object.entries(out)) {
    if (typeof value !== 'string' || !SAFE_VALUE.test(value)) {
      throw new Error(`The main server sent a value for ${key} that cannot be stored safely.`);
    }
  }
  return { settings: out, mainVersion: data.main_version || null };
}

// The agent that turns a main server into a standby pipes the code in, so
// that it is never in a shell variable on the host.
async function readStdin() {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    text += chunk;
    if (text.length > 4096) break;
  }
  return text.trim();
}

async function main() {
  const code = process.env.STANDBY_CODE_STDIN === '1' ? await readStdin() : process.env.STANDBY_CODE;
  const { settings } = await pair(code);
  process.stdout.write(`${Object.entries(settings).map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`standby-pair: ${err.message}\n`);
    process.exit(1);
  });
}

module.exports = { pair, decode };
