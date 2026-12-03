// The customer portal's own DNS name (src/services/portalDomain.js) and the
// host script that adds it to the certificate (portal-agent.sh).

const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../src/config/database', () => ({ query: jest.fn() }));
const db = require('../src/config/database');
const config = require('../src/config');
const portalDomain = require('../src/services/portalDomain');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

describe('the portal name setting', () => {
  const appUrl = config.appUrl;
  beforeAll(() => { config.appUrl = 'https://bss.example.com'; });
  afterAll(() => { config.appUrl = appUrl; portalDomain._set(''); });

  test('accepts a host name or nothing, and refuses anything else', () => {
    expect(portalDomain.problemWith('')).toBeNull();
    expect(portalDomain.problemWith('portal.example.com')).toBeNull();
    expect(portalDomain.problemWith(' Portal.Example.com ')).toBeNull();
    for (const bad of ['portal', 'https://portal.example.com', 'portal.example.com/x', 'a b.example.com',
      '-x.example.com', 'portal.example.com; rm -rf /', '$(id).example.com', '10.0.0.1']) {
      expect(portalDomain.problemWith(bad)).toMatch(/host name/);
    }
  });

  test("refuses the installation's own name", () => {
    expect(portalDomain.problemWith('bss.example.com')).toMatch(/differ/);
  });

  test('is in the install settings catalog with that check', () => {
    const { INSTALL_SETTING_DEFS } = require('../src/services/settingsCatalog');
    expect(INSTALL_SETTING_DEFS.portal_domain.validate('nope')).toMatch(/host name/);
    expect(INSTALL_SETTING_DEFS.portal_domain.validate('portal.example.com')).toBeNull();
  });

  test('a stored name becomes the portal address; a bad stored value is ignored', async () => {
    db.query.mockResolvedValueOnce([[{ setting_value: 'Portal.Example.com' }]]);
    await portalDomain.load();
    expect(portalDomain.domain()).toBe('portal.example.com');
    expect(portalDomain.portalOrigin()).toBe('https://portal.example.com');
    expect(portalDomain.portalBaseUrl()).toBe('https://portal.example.com');

    db.query.mockResolvedValueOnce([[{ setting_value: 'not a name' }]]);
    await portalDomain.load();
    expect(portalDomain.domain()).toBe('');
    expect(portalDomain.portalOrigin()).toBeNull();
    expect(portalDomain.portalBaseUrl()).toBe('https://bss.example.com');
  });

  test('a change is left for the host, and "-" says the name was removed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-'));
    const files = { request: path.join(dir, 'name'), error: path.join(dir, 'error') };
    fs.writeFileSync(files.error, 'old failure');

    db.query.mockResolvedValueOnce([[{ setting_value: 'portal.example.com' }]]);
    expect(await portalDomain.changed(files)).toEqual({ domain: 'portal.example.com', pending: true, error: null });
    expect(fs.readFileSync(files.request, 'utf8')).toBe('portal.example.com\n');

    fs.unlinkSync(files.request);
    fs.writeFileSync(files.error, 'does not lead here');
    expect(portalDomain.status(files)).toEqual({ domain: 'portal.example.com', pending: false, error: 'does not lead here' });

    db.query.mockResolvedValueOnce([[{ setting_value: '' }]]);
    await portalDomain.changed(files);
    expect(fs.readFileSync(files.request, 'utf8')).toBe('-\n');
    fs.rmSync(dir, { recursive: true });
  });

  test('under the portal name the front page and /login lead to the portal sign-in', () => {
    portalDomain._set('portal.example.com');
    const run = (req) => {
      const res = { redirect: jest.fn() }; const next = jest.fn();
      portalDomain.redirect(req, res, next);
      return { res, next };
    };
    for (const p of ['/', '/login']) {
      const { res, next } = run({ method: 'GET', path: p, hostname: 'portal.example.com' });
      expect(res.redirect).toHaveBeenCalledWith(302, '/portal/login');
      expect(next).not.toHaveBeenCalled();
    }
    expect(run({ method: 'GET', path: '/', hostname: 'bss.example.com' }).next).toHaveBeenCalled();
    expect(run({ method: 'GET', path: '/portal/invoices', hostname: 'portal.example.com' }).next).toHaveBeenCalled();
    expect(run({ method: 'POST', path: '/login', hostname: 'portal.example.com' }).next).toHaveBeenCalled();
    portalDomain._set('');
    expect(run({ method: 'GET', path: '/', hostname: 'portal.example.com' }).next).toHaveBeenCalled();
  });

  test('the portal origin is trusted for the WebSocket cookie only while a name is set', () => {
    const { isAllowedCookieOrigin } = require('../src/services/browserWebSocketAuth');
    const req = { headers: { origin: 'https://portal.example.com' } };
    portalDomain._set('');
    expect(isAllowedCookieOrigin(req)).toBe(false);
    portalDomain._set('portal.example.com');
    expect(isAllowedCookieOrigin(req)).toBe(true);
    portalDomain._set('');
  });

  test('customer links are built from the portal address', () => {
    for (const file of ['src/routes/portal.js', 'src/services/notificationHooks.js',
      'src/services/documentSigningLinkService.js', 'src/services/autopayService.js', 'src/services/checkoutService.js']) {
      expect(read(file)).toMatch(/portalBaseUrl\(\)/);
    }
  });
});

describe('the host script for the portal name', () => {
  const agent = read('portal-agent.sh');
  const deploy = read('deploy-agent.sh');

  test('the deploy agent starts it only when the application left a name', () => {
    expect(deploy).toMatch(/test -f \/tmp\/vigabss-portal-name/);
    expect(deploy).toMatch(/"\$APP_DIR\/portal-agent\.sh" \|\|/);
  });

  test('the name is checked as a host name before anything is done with it', () => {
    const check = agent.indexOf('That is not a host name.');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(agent.indexOf('if ! name_reaches_here "$name"'));
    expect(agent).toMatch(/\[\[ "\$name" != "-" && ! "\$name" =~ \^\(\[a-z0-9\]/);
  });

  test('a certificate is asked for only after the name is seen to reach this server', () => {
    const probe = agent.indexOf('if ! name_reaches_here "$name"');
    const issue = agent.indexOf('certificate_for "$main_host" "$name"');
    expect(probe).toBeGreaterThan(-1);
    expect(issue).toBeGreaterThan(probe);
  });

  test("a name that stopped leading here does not take the installation's own name down", () => {
    expect(agent).toMatch(/if holds "\$name"; then[\s\S]*?certificate_for "\$main_host"; then/);
  });

  test('removing the name takes it out of the certificate', () => {
    expect(agent).toMatch(/if \[\[ "\$name" == "-" \]\]; then\s+if extra_names && ! certificate_for "\$main_host"; then/);
  });

  test('the script can be run', () => {
    expect(fs.statSync(path.join(ROOT, 'portal-agent.sh')).mode & 0o111).not.toBe(0);
  });
});
