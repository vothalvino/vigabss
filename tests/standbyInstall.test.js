// =============================================================================
// Installing and redeploying a standby server
// =============================================================================

const fs = require('fs');
const path = require('path');
const { pair, decode } = require('../src/scripts/standby-pair');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const code = (url) => `vbs1_${Buffer.from(JSON.stringify({ u: url, i: 7, s: 'secret' })).toString('base64url')}`;
const answer = (over = {}) => ({
  status: 200, ok: true,
  json: async () => ({
    data: {
      standby_id: 7, link_token: 'L'.repeat(43), main_version: '1.2.3',
      database: { name: 'vigabss', user: 'vigabss', password: 'Pw123' },
      secrets: { ENCRYPTION_KEY: 'a'.repeat(64), JWT_SECRET: 'b'.repeat(64) },
      ...over,
    },
  }),
});

describe('install.sh on a standby', () => {
  test('does not ask for an organization: the database is a copy of the main server\'s', () => {
    const install = read('install.sh');
    const at = install.indexOf('prompt ORG_NAME ');
    const guard = install.lastIndexOf('if [[', at);
    expect(install.slice(guard, at)).toMatch(/"\$STANDBY_ASKED" != "1"/);
  });
});

describe('standby-pair.js', () => {
  test('presents the code to the server it names and returns the settings to store', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(answer());
    const out = await pair(code('https://isp.example.com/'), { fetchImpl });
    const [url, options] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://isp.example.com/api/v1/standby-link/pair');
    expect(JSON.parse(options.body).code).toBe(code('https://isp.example.com/'));
    expect(out.settings).toEqual({
      STANDBY_MAIN_URL: 'https://isp.example.com', STANDBY_LINK_TOKEN: 'L'.repeat(43),
      DB_NAME: 'vigabss', DB_USER: 'vigabss', DB_PASSWORD: 'Pw123',
      ENCRYPTION_KEY: 'a'.repeat(64), JWT_SECRET: 'b'.repeat(64),
    });
  });

  test('only an https main server is accepted, so the keys never travel in clear text', () => {
    expect(() => decode(code('http://isp.example.com'))).toThrow(/https/);
    expect(() => decode(code('https://isp.example.com/path'))).toThrow(/https/);
    expect(() => decode('hello')).toThrow(/not a pairing code/);
    expect(() => decode('vbs1_%%%')).toThrow();
  });

  test('a value that could break out of its line in the env file is refused', async () => {
    const bad = answer({ database: { name: 'vigabss', user: 'vigabss', password: 'x\nSTANDBY_MODE=0' } });
    await expect(pair(code('https://isp.example.com'), { fetchImpl: jest.fn().mockResolvedValue(bad) }))
      .rejects.toThrow(/DB_PASSWORD/);
    const quoted = answer({ link_token: 'abc"def' });
    await expect(pair(code('https://isp.example.com'), { fetchImpl: jest.fn().mockResolvedValue(quoted) }))
      .rejects.toThrow(/STANDBY_LINK_TOKEN/);
  });

  test('a used or expired code, and an unreachable server, are said in plain words', async () => {
    const c = code('https://isp.example.com');
    await expect(pair(c, { fetchImpl: jest.fn().mockResolvedValue({ status: 403, ok: false }) })).rejects.toThrow(/already used or has expired/);
    await expect(pair(c, { fetchImpl: jest.fn().mockResolvedValue({ status: 404, ok: false }) })).rejects.toThrow(/Update it first/);
    await expect(pair(c, { fetchImpl: jest.fn().mockRejectedValue(new Error('x')) })).rejects.toThrow(/could not be reached/);
  });
});

describe('install.sh', () => {
  const install = read('install.sh');
  const pairing = install.indexOf('# ── Standby: pair with the main server');
  const branch = install.indexOf('# ── Standby: copy the main server');

  test('pairs before the database first starts: MySQL keeps the password it is first started with', () => {
    expect(pairing).toBeGreaterThan(-1);
    expect(pairing).toBeLessThan(install.indexOf('$COMPOSE up -d db-primary redis'));
  });

  test('an existing installation is refused, never overwritten', () => {
    const block = install.slice(pairing, install.indexOf('$COMPOSE up -d db-primary redis'));
    const refuse = block.indexOf('This server already has a VigaBSS installation');
    expect(refuse).toBeGreaterThan(-1);
    expect(refuse).toBeLessThan(block.indexOf('set_env_value "$ENV_FILE" STANDBY_MODE 1'));
  });

  test('the pairing code is asked for or passed by environment, never on a command line', () => {
    const block = install.slice(pairing, install.indexOf('$COMPOSE up -d db-primary redis'));
    expect(block).toMatch(/prompt STANDBY_CODE /);
    expect(block).toMatch(/-e STANDBY_CODE app node src\/scripts\/standby-pair\.js/);
    expect(block).not.toMatch(/STANDBY_CODE=\S*\$/);
    // Only named settings are taken from the answer.
    expect(block).toMatch(/DB_NAME\|DB_USER\|DB_PASSWORD\|ENCRYPTION_KEY\|ENCRYPTION_KEYS_PREVIOUS\|JWT_SECRET\|STANDBY_MAIN_URL\|STANDBY_LINK_TOKEN\)/);
  });

  test('a standby copies and follows instead of migrating, runs no replica, and stops before the bootstrap', () => {
    const migrations = install.indexOf('# ── Database migrations');
    expect(branch).toBeGreaterThan(install.indexOf('log "Database is ready."'));
    expect(branch).toBeLessThan(migrations);
    const block = install.slice(branch, migrations);
    expect(block.indexOf('$COMPOSE up -d --no-deps app')).toBeLessThan(block.indexOf('mysql/init-standby.sh'));
    expect(block).toMatch(/\$COMPOSE up -d --scale db-replica=0/);
    expect(block).toMatch(/\n {2}exit 0\nfi\n/);
    expect(block).not.toMatch(/migrate\.js|bootstrap\.js/);
  });
});

describe('redeploy.sh on a standby', () => {
  const redeploy = read('redeploy.sh');

  test('skips the backup, the grants and the migrations, and starts no replica', () => {
    const start = redeploy.indexOf('if (( ! STANDBY_MODE )); then');
    const end = redeploy.indexOf('fi  # not a standby');
    expect(start).toBeGreaterThan(redeploy.indexOf('STANDBY_MODE=0'));
    for (const skipped of ['preMigrationBackup.js', 'src/scripts/migrate.js', 'GRANT REPLICATION SLAVE']) {
      const at = redeploy.indexOf(skipped);
      expect(at).toBeGreaterThan(start);
      expect(at).toBeLessThan(end);
    }
    expect(redeploy).toMatch(/if \(\( STANDBY_MODE \)\); then\n[^\n]*\n {2}dc up -d --scale db-replica=0 --scale genieacs=0 --scale genieacs-db=0\nelse\n {2}dc up -d\nfi/);
  });
});

describe('init-standby.sh', () => {
  const script = read('mysql/init-standby.sh');

  test('gives the standby a server id of its own, before it starts to follow', () => {
    // The main server is 1 and its local replica 2, from the same files a
    // standby starts with; MySQL refuses to follow a server with its own id.
    expect(script).toMatch(/SET PERSIST server_id = @own_id/);
    expect(script).toMatch(/@own_id := 1000 \+ \(CRC32\(@@server_uuid\)/);
    expect(script.indexOf('SET PERSIST server_id')).toBeLessThan(script.indexOf('CHANGE REPLICATION SOURCE TO'));
    expect(script.indexOf('SET PERSIST server_id')).toBeLessThan(script.indexOf("SHOW REPLICA STATUS' 2>/dev/null"));
  });

  test('never overwrites a database that holds data it was not seeding itself', () => {
    const refuse = script.indexOf('never overwrites existing data');
    expect(refuse).toBeGreaterThan(-1);
    expect(refuse).toBeLessThan(script.indexOf('DROP DATABASE IF EXISTS'));
    expect(script).toMatch(/\(\( TABLES > 0 \)\) && \[\[ ! -e "\$\{MARKER\}" \]\]/);
  });

  test('copies with the GTID position, follows only the application database, then becomes read-only', () => {
    const order = ['RESET BINARY LOGS AND GTIDS', '--set-gtid-purged=ON', 'CHANGE REPLICATION SOURCE TO',
      'CHANGE REPLICATION FILTER REPLICATE_DO_DB', 'DISABLE ON REPLICA', 'START REPLICA;\nSET PERSIST super_read_only = ON']
      .map((needle) => script.indexOf(needle));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  test('passwords are never on a command line', () => {
    expect(script).not.toMatch(/-p"?\$\{?MYSQL/);
    expect(script).not.toMatch(/--password/);
  });
});

describe('the name a standby is installed under', () => {
  const install = read('install.sh');

  test('a standby is asked for its own name, and told not to use the main server\'s', () => {
    expect(install).toContain('prompt DOMAIN "This standby\'s own domain name (e.g. standby.example.com)"');
    expect(install).toContain('Do not use the main server\'s name.');
    // An ordinary installation keeps its question.
    expect(install).toContain('prompt DOMAIN "Public domain name (e.g. isp.example.com)"');
  });

  test('the main server\'s name is refused before the pairing code is spent', () => {
    const asked = install.indexOf('prompt STANDBY_CODE');
    const refused = install.indexOf('is the main server\'s name. A standby needs its own name');
    const paired = install.indexOf('node src/scripts/standby-pair.js');
    expect(refused).toBeGreaterThan(asked);
    expect(paired).toBeGreaterThan(refused);
  });

  test('the check reads the main server\'s name out of codes of any length', () => {
    const { execFileSync } = require('child_process');
    const start = install.indexOf('    _CODE_BODY="${STANDBY_CODE#vbs1_}"');
    const end = install.indexOf('    unset _CODE_BODY');
    const snippet = install.slice(start, end);
    for (const pad of ['', 'x', 'xy', '-?>>~~']) {
      const made = `vbs1_${Buffer.from(JSON.stringify({ u: 'https://bss.example.com', i: 7, s: `secret${pad}` })).toString('base64url')}`;
      const out = execFileSync('bash', ['-c', `set -euo pipefail\n${snippet}\nprintf '%s' "$_MAIN_HOST"`], { env: { ...process.env, STANDBY_CODE: made } }).toString();
      expect(out).toBe('bss.example.com');
    }
    const junk = execFileSync('bash', ['-c', `set -euo pipefail\n${snippet}\nprintf '[%s]' "$_MAIN_HOST"`], { env: { ...process.env, STANDBY_CODE: 'not a code' } }).toString();
    expect(junk).toBe('[]');
  });
});

describe('keep-following.sh', () => {
  const script = read('mysql/keep-following.sh');
  const agent = read('standby-agent.sh');

  test('MySQL never starts following by itself on a standby; the agent starts it every run', () => {
    expect(read('mysql/init-standby.sh')).toContain('SET PERSIST_ONLY skip_replica_start = ON');
    expect(script).toContain('SET PERSIST_ONLY skip_replica_start = ON');
    expect(agent).toContain('db-primary bash -s < "$app_dir/mysql/keep-following.sh" || true');
    // Before the version check, which leaves the run when there is no update.
    expect(agent.indexOf('mysql/keep-following.sh')).toBeLessThan(agent.indexOf('test -f /tmp/vigabss-standby-update '));
    // A promoted server follows nobody and keeps no such setting.
    expect(read('mysql/promote-standby.sh')).toContain('RESET PERSIST IF EXISTS skip_replica_start');
  });

  test('puts the limit to the application database back before starting', () => {
    const limit = script.indexOf('CHANGE REPLICATION FILTER REPLICATE_DO_DB');
    expect(limit).toBeGreaterThan(-1);
    expect(script.indexOf('STOP REPLICA SQL_THREAD')).toBeLessThan(limit);
    expect(limit).toBeLessThan(script.indexOf("'START REPLICA'"));
  });

  test('clears the received changes only when MySQL cannot read them, and leaves a real error alone', () => {
    expect(script).toMatch(/grep -q 'ERROR 1872'[^\n]*\n\s+root -e 'RESET REPLICA; START REPLICA'/);
    expect(script).not.toContain('RESET REPLICA ALL');
    expect(script.indexOf('Last_SQL_Error')).toBeLessThan(script.indexOf("'START REPLICA'"));
    expect(script).toContain('[[ -e "${MARKER}" ]] && exit 0');
  });

  test('the received-changes files are not named after the container', () => {
    expect(read('mysql/primary.cnf')).toMatch(/^relay-log\s+= relay-bin$/m);
  });
});
