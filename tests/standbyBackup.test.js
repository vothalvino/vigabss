// =============================================================================
// The daily backup a standby keeps of its copy
// =============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { backupIfDue, newestBackup, DAY_MS } = require('../src/standby/backup');

const database = { host: 'db', port: 3306, user: 'vigabss', password: 'pw', name: 'vigabss' };
let dir;
const tools = (over = {}) => ({
  BACKUP_DIR: dir,
  MIN_BACKUP_BYTES: 512,
  runDump: jest.fn(async ({ filepath }) => fs.writeFileSync(filepath, Buffer.alloc(2048, 1))),
  rotate: jest.fn(),
  ...over,
});
const age = (file, ms) => {
  const when = new Date(Date.now() - ms);
  fs.utimesSync(path.join(dir, file), when, when);
};

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standby-backup-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('with no backup yet, takes one from the local copy and applies the retention', async () => {
  const t = tools();
  const out = await backupIfDue({ database, tools: t });
  expect(t.runDump).toHaveBeenCalledWith(expect.objectContaining({ host: 'db', user: 'vigabss', password: 'pw', database: 'vigabss' }));
  expect(path.basename(t.runDump.mock.calls[0][0].filepath)).toMatch(/^vigabss_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.sql\.gz$/);
  expect(t.rotate).toHaveBeenCalledTimes(1);
  expect(out).toMatchObject({ last_backup_bytes: 2048, last_backup_error: null });
  expect(new Date(out.last_backup_at).getTime()).toBeGreaterThan(Date.now() - 60000);
});

test('a backup less than a day old is enough: nothing is dumped', async () => {
  fs.writeFileSync(path.join(dir, 'vigabss_old.sql.gz'), Buffer.alloc(1000));
  age('vigabss_old.sql.gz', DAY_MS - 60000);
  const t = tools();
  const out = await backupIfDue({ database, tools: t });
  expect(t.runDump).not.toHaveBeenCalled();
  expect(out).toMatchObject({ last_backup_bytes: 1000, last_backup_error: null });
});

test('a backup a day old is followed by a new one', async () => {
  fs.writeFileSync(path.join(dir, 'vigabss_old.sql.gz'), Buffer.alloc(1000));
  age('vigabss_old.sql.gz', DAY_MS + 60000);
  const t = tools();
  await backupIfDue({ database, tools: t });
  expect(t.runDump).toHaveBeenCalledTimes(1);
  expect(fs.readdirSync(dir)).toHaveLength(2);
});

test('a failed dump leaves no partial file, keeps the older backup and says why', async () => {
  fs.writeFileSync(path.join(dir, 'vigabss_old.sql.gz'), Buffer.alloc(1000));
  age('vigabss_old.sql.gz', 2 * DAY_MS);
  const t = tools({
    runDump: jest.fn(async ({ filepath }) => {
      fs.writeFileSync(filepath, 'partial');
      throw new Error('mysqldump exited with code 2: Access denied\nINSERT INTO clients VALUES (...)');
    }),
  });
  const out = await backupIfDue({ database, tools: t });
  expect(fs.readdirSync(dir)).toEqual(['vigabss_old.sql.gz']);
  expect(t.rotate).not.toHaveBeenCalled();
  expect(out.last_backup_error).toBe('mysqldump exited with code 2: Access denied');
  expect(out.last_backup_bytes).toBe(1000);
});

test('a dump that wrote almost nothing counts as failed', async () => {
  const t = tools({ runDump: jest.fn(async ({ filepath }) => fs.writeFileSync(filepath, 'x')) });
  const out = await backupIfDue({ database, tools: t });
  expect(out.last_backup_error).toMatch(/only 1 bytes/);
  expect(out.last_backup_at).toBeNull();
  expect(fs.readdirSync(dir)).toEqual([]);
});

test('newestBackup ignores other files and a missing directory', () => {
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  expect(newestBackup(dir)).toBeNull();
  expect(newestBackup(path.join(dir, 'missing'))).toBeNull();
});
