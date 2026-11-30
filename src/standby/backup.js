// =============================================================================
// VigaBSS standby — a nightly backup of the copy, kept on this server
// =============================================================================
// A live copy repeats a mistake within a second: a wrong deletion on the main
// server is deleted here too. A backup taken here each day still has the data,
// costs the main server nothing (the dump reads the copy), and survives the
// loss of the main server.
//
// One backup a day, checked every CHECK_MS so a restart does not skip a day,
// with the same file name, size check and retention (BACKUP_RETENTION) as the
// main server's own backups. Nothing is written to the database: it is
// read-only here. The result is kept in memory and sent to the main server
// with the status report.
// =============================================================================

const fs = require('fs');
const path = require('path');

const DAY_MS = 24 * 60 * 60 * 1000;
const CHECK_MS = 10 * 60 * 1000;

/** The newest backup file in a directory, or null. */
function newestBackup(dir) {
  let files;
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql.gz'));
  } catch (_err) {
    return null;
  }
  let newest = null;
  for (const file of files) {
    const stats = fs.statSync(path.join(dir, file));
    if (!newest || stats.mtimeMs > newest.at) newest = { file, at: stats.mtimeMs, bytes: stats.size };
  }
  return newest;
}

/**
 * Take a backup when the newest one is a day old or missing.
 * Never throws. Resolves to { last_backup_at, last_backup_bytes, last_backup_error }.
 *
 * @param {object} options
 * @param {{host,port,user,password,name}} options.database
 * @param {object} [options.tools] { runDump, rotate, BACKUP_DIR, MIN_BACKUP_BYTES } — scripts/backup.js
 */
async function backupIfDue({ database, tools = require('../scripts/backup'), now = () => Date.now(), logger }) {
  const dir = tools.BACKUP_DIR;
  const describe = (error = null) => {
    const newest = newestBackup(dir);
    return {
      last_backup_at: newest ? new Date(newest.at).toISOString() : null,
      last_backup_bytes: newest ? newest.bytes : null,
      last_backup_error: error,
    };
  };

  const newest = newestBackup(dir);
  if (newest && now() - newest.at < DAY_MS) return describe();

  const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filepath = path.join(dir, `${database.name}_${stamp}.sql.gz`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    await tools.runDump({
      host: database.host, port: database.port, user: database.user, password: database.password,
      database: database.name, filepath,
    });
    const { size } = fs.statSync(filepath);
    if (size < tools.MIN_BACKUP_BYTES) throw new Error(`the backup file is only ${size} bytes`);
    tools.rotate();
    logger?.info({ file: path.basename(filepath), bytes: size }, 'Standby backup taken');
    return describe();
  } catch (err) {
    // A partial file must not count as the newest backup tomorrow.
    try { fs.unlinkSync(filepath); } catch (_err) { /* never written */ }
    const reason = String(err.message || err).split('\n')[0].slice(0, 300);
    logger?.error({ reason }, 'Standby backup failed');
    return describe(reason);
  }
}

module.exports = { backupIfDue, newestBackup, DAY_MS, CHECK_MS };
