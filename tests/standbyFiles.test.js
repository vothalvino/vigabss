// =============================================================================
// A standby copies the main server's uploaded files
// =============================================================================

jest.mock('../src/services/standbyService', () => ({ authenticateLink: jest.fn(), report: jest.fn() }));
jest.mock('../src/services/auditLog', () => ({ log: jest.fn() }));
jest.mock('../src/middleware/auth', () => ({ authenticate: (_req, _res, next) => next() }));
jest.mock('../src/middleware/rbac', () => ({ requirePermission: () => (_req, _res, next) => next() }));

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const standbyService = require('../src/services/standbyService');
const standbyFiles = require('../src/services/standbyFiles');
const { syncFiles, PART_SUFFIX, MAX_FILES_PER_ROUND } = require('../src/standby/fileSync');

const TOKEN = 't'.repeat(43);
const actual = { listFiles: standbyFiles.listFiles, resolveFile: standbyFiles.resolveFile };
const write = (root, relative, content, mtime) => {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
  if (mtime) fs.utimesSync(target, mtime, mtime);
};
const tree = (root) => actual.listFiles(root).then((list) => list.map((f) => f.path).sort());

let mainRoot; let standbyRoot; let server; let mainUrl;

beforeEach(async () => {
  jest.resetAllMocks();
  standbyService.authenticateLink.mockImplementation(async (token) => (token === TOKEN ? { id: 7 } : null));
  mainRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'main-storage-'));
  standbyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'standby-storage-'));
  // The routes read the real storage folder; point them at the temporary one.
  jest.spyOn(standbyFiles, 'listFiles').mockImplementation((root) => actual.listFiles(root || mainRoot));
  jest.spyOn(standbyFiles, 'resolveFile').mockImplementation((relative, root) => actual.resolveFile(relative, root || mainRoot));
  const app = express();
  app.use(express.json());
  app.use('/api/v1/standby-link', require('../src/routes/standby').linkRouter);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  mainUrl = `http://127.0.0.1:${server.address().port}`;
});

afterEach(async () => {
  jest.restoreAllMocks();
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(mainRoot, { recursive: true, force: true });
  fs.rmSync(standbyRoot, { recursive: true, force: true });
});

describe('what the main server offers', () => {
  test('lists uploaded files but not backups, and follows no link', async () => {
    write(mainRoot, 'clients/12/contract.pdf', 'pdf');
    write(mainRoot, 'backups/db_1.sql.gz', 'dump');
    fs.symlinkSync('/etc/hostname', path.join(mainRoot, 'clients/link'));
    expect(await tree(mainRoot)).toEqual(['clients/12/contract.pdf']);
  });

  test('refuses names that leave the folder, name a backup, or reach out through a link', async () => {
    write(mainRoot, 'clients/a.txt', 'a');
    write(mainRoot, 'backups/db.sql.gz', 'dump');
    fs.symlinkSync('/etc', path.join(mainRoot, 'etc'));
    const resolve = (relative) => actual.resolveFile(relative, mainRoot);
    expect(await resolve('clients/a.txt')).toMatchObject({ size: 1 });
    for (const bad of ['../x', 'clients/../../x', '/etc/hostname', 'backups/db.sql.gz', 'etc/hostname', 'clients', '', 'clients//a.txt', undefined, ['clients/a.txt']]) {
      expect(await resolve(bad)).toBeNull();
    }
  });

  test('both routes need the link token', async () => {
    write(mainRoot, 'clients/a.txt', 'a');
    for (const url of ['/api/v1/standby-link/files', '/api/v1/standby-link/files/content?path=clients/a.txt']) {
      expect((await fetch(mainUrl + url)).status).toBe(401);
      expect((await fetch(mainUrl + url, { headers: { Authorization: 'Bearer ' + 'x'.repeat(43) } })).status).toBe(401);
    }
    const ok = await fetch(`${mainUrl}/api/v1/standby-link/files/content?path=clients/a.txt`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('a');
    const missing = await fetch(`${mainUrl}/api/v1/standby-link/files/content?path=../../etc/passwd`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(missing.status).toBe(404);
  });
});

describe('the standby brings its folder in line', () => {
  const sync = (extra = {}) => syncFiles({ mainUrl, token: TOKEN, root: standbyRoot, ...extra });

  test('fetches what is missing or changed, removes what is gone, and leaves its own backups', async () => {
    const old = new Date('2026-01-01T00:00:00Z');
    write(mainRoot, 'clients/12/contract.pdf', 'new contract', old);
    write(mainRoot, 'tickets/photo ñ.jpg', 'jpg');
    write(mainRoot, 'same.txt', 'same', old);
    write(standbyRoot, 'clients/12/contract.pdf', 'old', old);
    write(standbyRoot, 'same.txt', 'same', old);
    write(standbyRoot, 'devices/removed.txt', 'x');
    write(standbyRoot, `tickets/broken.jpg${PART_SUFFIX}`, 'half');
    write(standbyRoot, 'backups/standby_db.sql.gz', 'mine');

    const out = await sync();
    expect(out).toMatchObject({ last_files_count: 3, last_files_error: null });
    expect(out.last_files_at).toEqual(expect.any(String));
    expect(await tree(standbyRoot)).toEqual(['clients/12/contract.pdf', 'same.txt', 'tickets/photo ñ.jpg']);
    expect(fs.readFileSync(path.join(standbyRoot, 'clients/12/contract.pdf'), 'utf8')).toBe('new contract');
    expect(fs.statSync(path.join(standbyRoot, 'clients/12/contract.pdf')).mtimeMs).toBe(old.getTime());
    expect(fs.readFileSync(path.join(standbyRoot, 'backups/standby_db.sql.gz'), 'utf8')).toBe('mine');

    // Nothing changed: the second round fetches no file.
    const calls = standbyFiles.resolveFile.mock.calls.length;
    await sync();
    expect(standbyFiles.resolveFile.mock.calls.length).toBe(calls);
  });

  test('a list from the main server cannot write outside the folder or into backups', async () => {
    const fetchImpl = jest.fn(async (url) => (String(url).endsWith('/files')
      ? { ok: true, status: 200, json: async () => ({ data: [{ path: '../escape.txt', size: 1, mtime_ms: 1 }, { path: 'backups/x.sql.gz', size: 1, mtime_ms: 1 }, { path: '/abs', size: 1, mtime_ms: 1 }] }) }
      : { ok: true, status: 200, body: null }));
    const out = await sync({ fetchImpl });
    expect(out).toMatchObject({ last_files_count: 0, last_files_error: null });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(path.join(standbyRoot, '..', 'escape.txt'))).toBe(false);
  });

  test('a large first copy is spread over rounds and says how much is left', async () => {
    for (let i = 0; i < MAX_FILES_PER_ROUND + 3; i += 1) write(mainRoot, `clients/f${i}.txt`, 'x');
    const first = await sync();
    expect(first).toMatchObject({ last_files_at: null, last_files_count: MAX_FILES_PER_ROUND, last_files_error: `Still copying: 3 of ${MAX_FILES_PER_ROUND + 3} files to go` });
    const second = await sync({ previous: first });
    expect(second).toMatchObject({ last_files_count: MAX_FILES_PER_ROUND + 3, last_files_error: null });
  });

  test('a revoked standby or an unreachable main server keeps what it has and says why', async () => {
    write(standbyRoot, 'clients/kept.txt', 'kept');
    const previous = { last_files_at: '2026-01-01T00:00:00.000Z', last_files_count: 1 };
    const refused = await syncFiles({ mainUrl, token: 'x'.repeat(43), root: standbyRoot, previous });
    expect(refused).toEqual({ ...previous, last_files_error: 'The main server answered 401 to the list of files' });
    const down = await syncFiles({ mainUrl: 'http://127.0.0.1:1', token: TOKEN, root: standbyRoot, previous });
    expect(down.last_files_error).toMatch(/could not be copied/);
    expect(await tree(standbyRoot)).toEqual(['clients/kept.txt']);
  });
});
