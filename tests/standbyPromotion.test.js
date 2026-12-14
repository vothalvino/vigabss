// =============================================================================
// Making a standby the main server: the request, and the host agent's rules
// =============================================================================

jest.mock('../src/utils/logger', () => {
  const mock = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), child: jest.fn(() => mock) };
  return mock;
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const { createPromotion, verifyOperator, MAX_FAILURES, SESSION_MS } = require('../src/standby/promotion');
const { createHttpServer } = require('../src/standby/server');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const HASH = bcrypt.hashSync('right-password', 4);
const operator = { id: 4, role: 'admin', status: 'active', password_hash: HASH, is_install_operator: 1, totp_enabled: 0, totp_secret: null };
const queryFor = (row) => jest.fn(async () => [row ? [row] : []]);
const login = { email: 'op@example.com', password: 'right-password' };

describe('verifyOperator', () => {
  const check = (row, extra = {}) => verifyOperator({ query: queryFor(row), database: 'vb', env: {}, ...login, ...extra });

  test('the install operator with the right password is accepted, and the email is a bound value', async () => {
    const query = queryFor(operator);
    expect(await verifyOperator({ query, database: 'vb', env: {}, ...login })).toBe(true);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toContain('`vb`.users');
    expect(sql).not.toContain('op@example.com');
    expect(params).toEqual(['op@example.com']);
  });

  test('a wrong password, an unknown email, an inactive account and an unreadable database are all refused', async () => {
    expect(await check(operator, { password: 'wrong' })).toBe(false);
    expect(await check(null)).toBe(false);
    expect(await check({ ...operator, status: 'disabled' })).toBe(false);
    expect(await verifyOperator({ query: jest.fn().mockRejectedValue(new Error('down')), database: 'vb', env: {}, ...login })).toBe(false);
  });

  test('an admin who is not the install operator is refused', async () => {
    expect(await check({ ...operator, is_install_operator: 0 })).toBe(false);
    expect(await check({ ...operator, role: 'manager' })).toBe(false);
  });

  test('INSTALL_OPERATOR_USER_IDS decides alone when it is set', async () => {
    const run = (row, ids) => verifyOperator({ query: queryFor(row), database: 'vb', env: { INSTALL_OPERATOR_USER_IDS: ids }, ...login });
    expect(await run({ ...operator, is_install_operator: 0, role: 'manager' }, '4, 9')).toBe(true);
    expect(await run(operator, '9')).toBe(false);
  });

  test('an account with an authenticator needs a current code', async () => {
    const row = { ...operator, totp_enabled: 1, totp_secret: 'sealed' };
    const totp = jest.fn((secret, code) => secret === 'sealed' && code === '123456');
    expect(await check(row, { code: '123456', totp })).toBe(true);
    expect(await check(row, { code: '000000', totp })).toBe(false);
    expect(await check(row, { totp })).toBe(false);
  });
});

describe('the request', () => {
  let dir; let files; let verify; let promotion; let clock;
  const body = { ...login, main_is_off: true };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promote-'));
    files = { flag: path.join(dir, 'flag'), error: path.join(dir, 'error') };
    verify = jest.fn().mockResolvedValue(true);
    clock = 1_000_000;
    promotion = createPromotion({ query: jest.fn(), database: 'vb', env: {}, files, verify, now: () => clock });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a verified request leaves the file the host agent looks for, and holds no credential', async () => {
    const out = await promotion.request(body, { configured: true });
    expect(out.status).toBe(202);
    expect(out.body.data).toMatchObject({ requested: true, error: null });
    const written = fs.readFileSync(files.flag, 'utf8');
    expect(written).not.toMatch(/right-password|op@example/);
    expect(fs.statSync(files.flag).mode & 0o777).toBe(0o600);
  });

  test('refused without a copy, without the confirmation, and with wrong credentials', async () => {
    expect((await promotion.request(body, { configured: false })).status).toBe(409);
    expect((await promotion.request({ ...login }, { configured: true })).status).toBe(400);
    expect((await promotion.request({ ...login, main_is_off: 'yes' }, { configured: true })).status).toBe(400);
    expect(verify).not.toHaveBeenCalled();
    verify.mockResolvedValue(false);
    expect((await promotion.request(body, { configured: true })).status).toBe(401);
    expect(fs.existsSync(files.flag)).toBe(false);
  });

  test('after five failures nothing is checked for 15 minutes, not even the right password', async () => {
    verify.mockResolvedValue(false);
    for (let i = 0; i < MAX_FAILURES; i += 1) expect((await promotion.request(body, { configured: true })).status).toBe(401);
    verify.mockResolvedValue(true);
    expect((await promotion.request(body, { configured: true })).status).toBe(429);
    expect(verify).toHaveBeenCalledTimes(MAX_FAILURES);
    clock += 15 * 60 * 1000 + 1;
    expect((await promotion.request(body, { configured: true })).status).toBe(202);
  });

  test('a second request while one is pending changes nothing and checks nothing', async () => {
    await promotion.request(body, { configured: true });
    verify.mockClear();
    expect((await promotion.request({}, { configured: true })).status).toBe(202);
    expect(verify).not.toHaveBeenCalled();
  });

  test('a failure reported by the host agent is shown, and cleared by the next accepted request', async () => {
    fs.writeFileSync(files.error, 'The database could not be opened for changes.');
    expect(promotion.status()).toEqual({ requested: false, requested_at: null, error: 'The database could not be opened for changes.' });
    await promotion.request(body, { configured: true });
    expect(promotion.status().error).toBeNull();
  });
});

describe('signing in on the standby page', () => {
  let dir; let files; let verify; let promotion; let clock;
  const login = { email: 'op@example.com', password: 'pw' };
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'promote-session-'));
    files = { flag: path.join(dir, 'flag'), error: path.join(dir, 'error') };
    verify = jest.fn().mockResolvedValue(true);
    clock = 1_000_000;
    promotion = createPromotion({ query: jest.fn(), database: 'vb', env: {}, files, verify, now: () => clock });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('a good sign-in gives a token that works for fifteen minutes, in memory only', async () => {
    const out = await promotion.signIn(login);
    expect(out.status).toBe(200);
    const { token } = out.body.data;
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(promotion.signedIn(token)).toBe(true);
    expect(promotion.signedIn('x'.repeat(43))).toBe(false);
    expect(promotion.signedIn(undefined)).toBe(false);
    clock += SESSION_MS + 1;
    expect(promotion.signedIn(token)).toBe(false);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('a wrong sign-in gives nothing, and five of them lock sign-in and switch-over alike', async () => {
    verify.mockResolvedValue(false);
    for (let i = 0; i < MAX_FAILURES; i += 1) expect((await promotion.signIn(login)).status).toBe(401);
    verify.mockResolvedValue(true);
    expect((await promotion.signIn(login)).status).toBe(429);
    expect((await promotion.request({ ...login, main_is_off: true }, { configured: true })).status).toBe(429);
  });

  test('a signed-in operator switches over without typing the password again', async () => {
    const { token } = (await promotion.signIn(login)).body.data;
    verify.mockClear();
    const out = await promotion.request({ session: token, main_is_off: true }, { configured: true });
    expect(out.status).toBe(202);
    expect(verify).not.toHaveBeenCalled();
    expect(fs.existsSync(files.flag)).toBe(true);
  });

  test('a session that has ended, or one made up, does not switch over', async () => {
    verify.mockResolvedValue(false);
    const out = await promotion.request({ session: 'x'.repeat(43), main_is_off: true }, { configured: true });
    expect(out.status).toBe(401);
    expect(out.body.error.message).toMatch(/Sign in again/);
    expect(fs.existsSync(files.flag)).toBe(false);
  });
});

describe('the standby web server', () => {
  let server; let base; let promotion;
  beforeEach(async () => {
    promotion = { request: jest.fn().mockResolvedValue({ status: 202, body: { data: { requested: true } } }), status: jest.fn(() => ({ requested: false, requested_at: null, error: null })) };
    server = createHttpServer(() => ({ configured: true }), promotion);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(() => new Promise((resolve) => server.close(resolve)));
  const post = (payload, url = '/api/v1/standby/promote') => fetch(base + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload });

  test('passes the request on with the current state, and the status carries the switch-over state', async () => {
    const res = await post(JSON.stringify({ email: 'a', password: 'b', main_is_off: true }));
    expect(res.status).toBe(202);
    expect(promotion.request).toHaveBeenCalledWith({ email: 'a', password: 'b', main_is_off: true }, { configured: true });
    const status = await (await fetch(`${base}/api/v1/standby/status`)).json();
    // Not signed in: whether a switch-over is under way, never why one failed.
    expect(status.data.promotion).toEqual({ requested: false, requested_at: null });
  });

  test('signs the operator in through the promotion check and refuses a body that is not JSON', async () => {
    promotion.signIn = jest.fn().mockResolvedValue({ status: 200, body: { data: { token: 't'.repeat(43), expires_in: 900 } } });
    const res = await post(JSON.stringify({ email: 'a', password: 'b', code: '123456' }), '/api/v1/standby/session');
    expect(res.status).toBe(200);
    expect(promotion.signIn).toHaveBeenCalledWith({ email: 'a', password: 'b', code: '123456' });
    expect((await post('nope', '/api/v1/standby/session')).status).toBe(400);
  });

  test('refuses a body that is not JSON or is too large, and every other change', async () => {
    expect((await post('not json')).status).toBe(400);
    expect((await post(JSON.stringify({ email: 'x'.repeat(5000) })).catch(() => ({ status: 400 }))).status).toBe(400);
    expect(promotion.request).not.toHaveBeenCalled();
    expect((await post('{}', '/api/v1/clients')).status).toBe(405);
  });

  test('the page has the form in all three languages and still loads nothing from elsewhere', () => {
    const html = read('src/standby/public/index.html');
    const js = read('src/standby/public/standby.js');
    expect(html).toMatch(/id="switchForm"/);
    expect(html).toMatch(/id="signInForm"/);
    // The switch-over form asks for no password: the operator signed in above.
    const switchForm = html.slice(html.indexOf('id="switchForm"'), html.indexOf('</form>', html.indexOf('id="switchForm"')));
    expect(switchForm).not.toMatch(/type="password"|type="email"/);
    expect(js.match(/signInButton:/g)).toHaveLength(3);
    expect(js.match(/upToDate:/g)).toHaveLength(3);
    expect(js).toContain("'/api/v1/standby/session'");
    // The sign-in is kept in the page only.
    expect(js).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
    expect(html).not.toMatch(/https?:\/\//);
    expect(js.match(/switchButton:/g)).toHaveLength(3);
    expect(js).toContain("'/api/v1/standby/promote'");
  });
});

describe('standby-agent.sh', () => {
  const agent = read('standby-agent.sh');

  test('asks the container only whether a request file exists', () => {
    // Making a main server a standby is tested separately (standbyDemotion).
    const switchOver = agent.slice(agent.indexOf('if [[ ! -e "$marker" ]] && ! is_standby; then'));
    const execs = switchOver.match(/dc exec[^\n]*/g);
    expect(execs).toEqual([
      expect.stringContaining('app test -f /tmp/vigabss-standby-promote >/dev/null'),
      // Fixed SQL run in the database container; nothing is read from the app.
      expect.stringContaining('db-primary bash -s < "$app_dir/mysql/keep-following.sh" || true'),
      expect.stringContaining('app test -f /tmp/vigabss-standby-update >/dev/null'),
      // Which channel to follow is asked the same way: does a file exist.
      expect.stringContaining('app test -f "/tmp/vigabss-standby-update-channel-${name}" >/dev/null'),
      expect.stringContaining('app rm -f /tmp/vigabss-standby-update /tmp/vigabss-standby-update-channel-stable'),
      expect.stringContaining('db-primary bash -s < "$app_dir/mysql/promote-standby.sh"'),
      expect.stringContaining("app sh -c 'cat > /tmp/vigabss-standby-promote-error; rm -f /tmp/vigabss-standby-promote'"),
    ]);
    // Nothing the container says is captured into a variable, but for the
    // name and the answer of the pairing program when a main server becomes a
    // standby.
    expect(agent.match(/\$\(\s*dc [^\n]*/g)).toEqual([
      expect.stringContaining('app cat /tmp/vigabss-become-standby-name'),
      expect.stringContaining('app cat /tmp/vigabss-become-standby 2>'),
    ]);
  });

  test('the file names match the ones the standby program uses', () => {
    const { FLAG_FILE, ERROR_FILE } = require('../src/standby/promotion');
    expect(agent).toContain(FLAG_FILE);
    expect(agent).toContain(ERROR_FILE);
  });

  test('releases the database before changing the settings, and redeploys last, with no arguments', () => {
    const release = agent.indexOf('mysql/promote-standby.sh');
    const settings = agent.indexOf('set_env STANDBY_MODE 0');
    const redeploy = agent.indexOf('if "$app_dir/redeploy.sh"; then', settings);
    expect(release).toBeGreaterThan(0);
    expect(settings).toBeGreaterThan(release);
    expect(redeploy).toBeGreaterThan(settings);
    expect(agent).toContain('set_env VIGABSS_DEPLOY_AGENT 1');
  });

  test('an update request is removed before the redeploy it starts, and never while a switch-over is asked for', () => {
    expect(agent).toContain(require('../src/standby/update').FLAG_FILE);
    const promote = agent.indexOf('app test -f /tmp/vigabss-standby-promote');
    const asked = agent.indexOf('test -f /tmp/vigabss-standby-update');
    const removed = agent.indexOf('rm -f /tmp/vigabss-standby-update');
    const redeploy = agent.indexOf('if "$app_dir/redeploy.sh"; then', removed);
    expect(asked).toBeGreaterThan(promote);
    expect(removed).toBeGreaterThan(asked);
    expect(redeploy).toBeGreaterThan(removed);
    expect(redeploy).toBeLessThan(agent.indexOf('mysql/promote-standby.sh"', removed));
  });

  test('does nothing on a server that is not a standby, and is read whole before it runs', () => {
    expect(agent).toMatch(/if \[\[ ! -e "\$marker" \]\] && ! is_standby; then/);
    expect(agent.trimEnd().endsWith('main "$@"; exit')).toBe(true);
  });
});

describe('taking the installation name after the switch-over', () => {
  const agent = read('standby-agent.sh');
  const adopt = agent.slice(agent.indexOf('adopt_name() {'), agent.indexOf('if [[ ! -e "$marker" ]] && ! is_standby; then'));

  test('the switch-over leaves the job for later runs, and redeploy keeps the timer for it', () => {
    expect(agent.indexOf(': > "$adopt_marker"')).toBeLessThan(agent.indexOf('set_env STANDBY_MODE 0'));
    const redeploy = read('redeploy.sh');
    const fn = redeploy.slice(redeploy.indexOf('install_standby_agent() {'), redeploy.indexOf('# Verify the pulled image'));
    expect(fn).toMatch(/&& \[\[ ! -e "\$APP_DIR\/\.standby-adopt-name" \]\]; then/);
  });

  test('asks the certificate authority only after the name is seen to reach this server', () => {
    const probe = agent.slice(agent.indexOf('name_reaches_here() {'), agent.indexOf('use_certificate_of() {'));
    expect(probe).toContain('vigabss-name-check');
    expect(probe).toContain('[[ "$answer" == "$token" ]]');
    const reaches = adopt.indexOf('name_reaches_here "$main_host" || return 0');
    expect(reaches).toBeGreaterThan(0);
    expect(adopt.indexOf('certbot certonly --webroot')).toBeGreaterThan(reaches);
  });

  test('only a plain host name reaches certbot, and the name is changed after the certificate is in place', () => {
    expect(adopt).toMatch(/\[\[ ! "\$main_host" =~ \^\[A-Za-z0-9\]/);
    expect(agent).toContain('install -m 0640 "$live/privkey.pem"');
    const installed = adopt.indexOf('use_certificate_of "$main_host"');
    expect(installed).toBeGreaterThan(adopt.indexOf('certbot certonly'));
    expect(adopt.indexOf('set_env DOMAIN "$main_host"')).toBeGreaterThan(installed);
    expect(adopt).toContain('set_env APP_URL "https://$main_host"');
    expect(adopt).toContain('certbot delete --cert-name "$own_host"');
  });

  test('a server that kept the installation name renews a certificate that ran out, and renames nothing', () => {
    const same = adopt.indexOf('if [[ "$main_host" == "$own_host" ]] \\');
    expect(same).toBeGreaterThan(0);
    expect(adopt.slice(same, same + 200)).toContain('openssl x509 -checkend 2592000');
    // With the same name it stops before the old certificate is deleted and the name is set.
    const done = adopt.indexOf('the certificate of $main_host is current again');
    expect(done).toBeGreaterThan(adopt.indexOf('use_certificate_of "$main_host"'));
    expect(adopt.indexOf('certbot delete --cert-name "$own_host"')).toBeGreaterThan(done);
  });

  test('gives up after two weeks and turns its timer off when done', () => {
    expect(adopt).toMatch(/14 \* 86400/);
    expect(agent).toMatch(/systemctl disable --now vigabss-standby-agent\.timer/);
  });
});

describe('promote-standby.sh', () => {
  const script = read('mysql/promote-standby.sh');
  test('lets received changes finish, forgets the main server, and opens the database for good', () => {
    const order = ['STOP REPLICA IO_THREAD', 'has read all relay log', 'RESET REPLICA ALL', 'SET GLOBAL super_read_only = OFF', 'RESET PERSIST IF EXISTS super_read_only', 'ENABLE"'];
    const at = order.map((piece) => script.indexOf(piece));
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
  test('the password is never in a command line', () => {
    expect(script).not.toMatch(/-p"?\$\{?MYSQL_ROOT_PASSWORD/);
    expect(script).toMatch(/MYSQL_PWD="\$\{MYSQL_ROOT_PASSWORD\}"/);
  });
});

describe('the standby agent timer', () => {
  const redeploy = read('redeploy.sh');
  const install = read('install.sh');
  test('redeploy installs it on a standby and removes it anywhere else', () => {
    const fn = redeploy.slice(redeploy.indexOf('install_standby_agent() {'), redeploy.indexOf('# Verify the pulled image'));
    expect(fn).toMatch(/STANDBY_MODE/);
    expect(fn).toMatch(/systemctl disable --now "\$timer"/);
    expect(fn).toMatch(/systemctl enable --now "\$timer"/);
    expect(redeploy).toMatch(/\ninstall_deploy_agent\ninstall_standby_agent\n/);
  });
  test('the standby installer turns it on, and the units run the agent from the checkout', () => {
    const block = install.slice(install.indexOf('# ── Standby: copy the main server'), install.indexOf('exit 0', install.indexOf('# ── Standby: copy the main server')));
    expect(block).toMatch(/install_standby_agent/);
    expect(read('deploy/vigabss-standby-agent.service')).toContain('ExecStart="__VIGABSS_INSTALL_DIR__/standby-agent.sh"');
    expect(read('deploy/vigabss-standby-agent.timer')).toContain('Unit=vigabss-standby-agent.service');
  });
});
