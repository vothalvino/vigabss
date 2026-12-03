// =============================================================================
// A main server is made a standby of another, from its Standby servers page
// =============================================================================

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
jest.mock('../src/models/User', () => ({ findById: jest.fn(), UNSCOPED: Symbol('unscoped') }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('../src/config/database');
const User = require('../src/models/User');
const standbyService = require('../src/services/standbyService');
const demotion = require('../src/services/standbyDemotion');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const CODE = standbyService.encodeCode({ url: 'https://isp.example.com', id: 7, secret: 'a-long-pairing-secret-value' });
const HASH = bcrypt.hashSync('right password', 4);
let dir;
let files;

beforeEach(() => {
  jest.resetAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'become-standby-'));
  files = { flag: path.join(dir, 'flag'), error: path.join(dir, 'error'), name: path.join(dir, 'name') };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const ask = (over = {}) => demotion.request({ code: CODE, password: 'right password', confirm: true, userId: 4, ...over }, files);

describe('the request', () => {
  test('leaves the code for the host once the password checks out and the code is not this server\'s own', async () => {
    User.findById.mockResolvedValue({ status: 'active', password_hash: HASH });
    db.query.mockResolvedValueOnce([[]]);
    fs.writeFileSync(files.error, 'an earlier failure');
    const out = await ask({ code: `  ${CODE}\n` });
    expect(out).toMatchObject({ requested: true, error: null });
    expect(fs.readFileSync(files.flag, 'utf8')).toBe(`${CODE}\n`);
    expect(fs.statSync(files.flag).mode & 0o777).toBe(0o600);
    expect(User.findById).toHaveBeenCalledWith(4, User.UNSCOPED);
  });

  test('a name of its own is left for the host beside the code, and anything but a host name is refused', async () => {
    User.findById.mockResolvedValue({ status: 'active', password_hash: HASH });
    db.query.mockResolvedValue([[]]);
    await expect(ask({ ownName: 'not a name; rm -rf' })).rejects.toMatchObject({ code: 'NOT_A_HOST_NAME' });
    expect(fs.existsSync(files.flag)).toBe(false);
    await ask({ ownName: ' Standby.Example.com ' });
    expect(fs.readFileSync(files.name, 'utf8')).toBe('standby.example.com\n');
    expect(fs.statSync(files.name).mode & 0o777).toBe(0o600);
  });

  test('without a name no name file is left, and an old one is removed', async () => {
    User.findById.mockResolvedValue({ status: 'active', password_hash: HASH });
    db.query.mockResolvedValueOnce([[]]);
    fs.writeFileSync(files.name, 'old.example.com\n');
    await ask();
    expect(fs.existsSync(files.name)).toBe(false);
  });

  test('a wrong password leaves nothing', async () => {
    User.findById.mockResolvedValue({ status: 'active', password_hash: HASH });
    await expect(ask({ password: 'wrong' })).rejects.toMatchObject({ statusCode: 403, code: 'INVALID_PASSWORD' });
    User.findById.mockResolvedValue({ status: 'suspended', password_hash: HASH });
    await expect(ask()).rejects.toMatchObject({ statusCode: 403, code: 'INVALID_PASSWORD' });
    expect(fs.existsSync(files.flag)).toBe(false);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('a code this server made itself is refused: it would erase the database it copies from', async () => {
    User.findById.mockResolvedValue({ status: 'active', password_hash: HASH });
    db.query.mockResolvedValueOnce([[{ 1: 1 }]]);
    await expect(ask()).rejects.toMatchObject({ statusCode: 409, code: 'OWN_PAIRING_CODE' });
    expect(fs.existsSync(files.flag)).toBe(false);
    expect(db.query.mock.calls[0][0]).toMatch(/FROM standby_servers WHERE id = \? AND pairing_code_hash = \?/);
  });

  test.each([[undefined], [''], ['vbs1_short'], ['vbs1_$(reboot)aaaaaaaaaaaaaaaaaaaaaaaa'], [`${CODE}\nSECOND=line`], ['nonsense']])(
    'a code of %p never reaches the database or the file', async (code) => {
      await expect(ask({ code })).rejects.toMatchObject({ statusCode: 422, code: 'NOT_A_PAIRING_CODE' });
      expect(db.query).not.toHaveBeenCalled();
      expect(fs.existsSync(files.flag)).toBe(false);
    },
  );

  test('needs the confirmation', async () => {
    await expect(ask({ confirm: 'yes' })).rejects.toMatchObject({ statusCode: 422, code: 'CONFIRM_REQUIRED' });
    expect(db.query).not.toHaveBeenCalled();
  });

  test('asking twice does not replace the first request', async () => {
    fs.writeFileSync(files.flag, 'first\n');
    expect((await ask()).requested).toBe(true);
    expect(fs.readFileSync(files.flag, 'utf8')).toBe('first\n');
    expect(db.query).not.toHaveBeenCalled();
  });

  test('the status shows why the host gave up', () => {
    fs.writeFileSync(files.error, 'The other server did not accept the pairing code.');
    expect(demotion.status(files)).toEqual({ requested: false, requested_at: null, error: 'The other server did not accept the pairing code.' });
  });
});

describe('the host scripts', () => {
  const agent = read('standby-agent.sh');
  const section = agent.slice(agent.indexOf('become_standby() {'), agent.indexOf('if [[ -e "$become_marker" ]]'));

  test('the deploy agent hands the request to the standby agent, which uses the same file names', () => {
    const deploy = read('deploy-agent.sh');
    expect(deploy).toContain(`exec -T app test -f ${demotion.FLAG_FILE} >/dev/null`);
    expect(deploy).toContain('exec "$APP_DIR/standby-agent.sh" become-standby');
    expect(section).toContain(demotion.FLAG_FILE);
    expect(section).toContain(demotion.ERROR_FILE);
  });

  test('backs up before the code is spent, and pairs before anything is changed', () => {
    const backup = section.indexOf('node src/scripts/backup.js');
    const pair = section.indexOf('node src/scripts/standby-pair.js');
    const settings = section.indexOf('| set_env_lines');
    const stop = section.indexOf('dc stop app');
    const copy = section.indexOf('mysql/init-standby.sh');
    expect(backup).toBeGreaterThan(0);
    expect(pair).toBeGreaterThan(backup);
    expect(settings).toBeGreaterThan(pair);
    expect(stop).toBeGreaterThan(settings);
    expect(copy).toBeGreaterThan(stop);
  });

  test('a name of its own is checked and certified before the code is spent, and taken only after pairing', () => {
    const fn = agent.slice(agent.indexOf('become_standby() {'));
    const reaches = fn.indexOf('name_reaches_here "$own_name"');
    const cert = fn.indexOf('-d "$own_name" --email "$email"');
    const pair = fn.indexOf('standby-pair.js');
    const marker = fn.indexOf(': > "$become_marker"');
    expect(reaches).toBeGreaterThan(0);
    expect(cert).toBeGreaterThan(reaches);
    expect(pair).toBeGreaterThan(cert);
    expect(fn.indexOf('settings+="DOMAIN=$own_name"')).toBeGreaterThan(marker);
    expect(fn.indexOf('certbot delete --cert-name "$old_name"')).toBeGreaterThan(marker);
    // Only a host name reaches certbot, and a refusal drops the certificate it fetched.
    expect(fn).toMatch(/\[\[ ! "\$own_name" =~ \^\(\[A-Za-z0-9\]/);
    expect(fn.slice(fn.indexOf('refuse() {'), fn.indexOf('if [[ ! -e "$become_marker" ]]'))).toContain('certbot delete --cert-name "$new_cert"');
  });

  test('the code is piped into the pairing program, never held or put on a command line', () => {
    expect(section).toMatch(/app cat \/tmp\/vigabss-become-standby 2>\/dev\/null \\\n\s+\| dc run --rm -T --no-deps -e STANDBY_CODE_STDIN=1 app node src\/scripts\/standby-pair\.js/);
    expect(section).not.toMatch(/STANDBY_CODE=/);
    expect(read('src/scripts/standby-pair.js')).toContain("process.env.STANDBY_CODE_STDIN === '1'");
  });

  test('accepts only the settings pairing returns, and only the same installation', () => {
    expect(section).toContain('[[ "$value" =~ ^[A-Za-z0-9_.,:/+=@-]*$ ]]');
    expect(section).toMatch(/DB_NAME\|DB_USER\|DB_PASSWORD\)\n\s+if \[\[ "\$value" != "\$\(env_value "\$key"\)" \]\]; then\n\s+refuse/);
    expect(section).toContain('ENCRYPTION_KEY|ENCRYPTION_KEYS_PREVIOUS|JWT_SECRET|STANDBY_MAIN_URL|STANDBY_LINK_TOKEN)');
  });

  test('the database is replaced only when it does not already follow', () => {
    expect(section).toMatch(/SHOW REPLICA STATUS" \| grep -q \. \|\| touch \/var\/lib\/mysql\/\.standby-seeding/);
    expect(read('mysql/init-standby.sh')).toContain('MARKER="/var/lib/mysql/.standby-seeding"');
  });

  test('runs only on a server that is not a standby, or to finish what it started', () => {
    expect(agent).toContain('if [[ -e "$become_marker" ]] || { [[ "${1:-}" == "become-standby" && ! -e "$marker" ]] && ! is_standby; }; then');
  });
});

describe('set_env_lines', () => {
  test('replaces several settings in one write and keeps the rest', () => {
    const { execFileSync } = require('child_process');
    const agent = read('standby-agent.sh');
    const fn = agent.slice(agent.indexOf('  set_env_lines() {'), agent.indexOf('  swap_timers() {'));
    const env = path.join(dir, '.env.prod');
    fs.writeFileSync(env, 'DOMAIN=isp.example.com\nSTANDBY_MODE=0\nexport JWT_SECRET="old"\nPORT=3000\n');
    execFileSync('bash', ['-c', `set -euo pipefail\nenv_file="$1"\n${fn}\nprintf 'JWT_SECRET=new\\nSTANDBY_LINK_TOKEN=tok=en\\nSTANDBY_MODE=1\\n' | set_env_lines`, 'bash', env]);
    expect(fs.readFileSync(env, 'utf8')).toBe('DOMAIN=isp.example.com\nPORT=3000\nJWT_SECRET=new\nSTANDBY_LINK_TOKEN=tok=en\nSTANDBY_MODE=1\n');
    expect(fs.readdirSync(dir).filter((f) => f.startsWith('.env.prod'))).toEqual(['.env.prod']);
  });
});
