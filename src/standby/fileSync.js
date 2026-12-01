// =============================================================================
// VigaBSS standby — copying the main server's uploaded files
// =============================================================================
// Every SYNC_MS the standby asks the main server which uploaded files it has
// and brings its own storage folder in line: fetch what is missing or
// different, remove what the main server no longer has. Backups are left
// alone on both sides (services/standbyFiles.js): the standby's backups folder
// holds its own.
//
// A file is written under a temporary name and renamed when complete, so a
// broken download never replaces a good copy.
// =============================================================================

const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');
const { isCopyablePath, listFiles, STORAGE_ROOT } = require('../services/standbyFiles');

const SYNC_MS = 10 * 60 * 1000;
const PART_SUFFIX = '.standby-part';
// The main server limits how many requests one address may make (1000 per 15
// minutes unless configured otherwise), and the standby's status reports
// share that allowance. A large first copy is therefore spread over rounds.
const MAX_FILES_PER_ROUND = 500;

/**
 * One round. Never throws.
 * @returns {Promise<{last_files_at: string|null, last_files_count: number|null, last_files_error: string|null}>}
 */
async function syncFiles({ mainUrl, token, root = STORAGE_ROOT, fetchImpl = fetch, previous = {}, now = () => new Date() }) {
  const headers = { Authorization: `Bearer ${token}` };
  const failed = (reason) => ({ last_files_at: previous.last_files_at ?? null, last_files_count: previous.last_files_count ?? null, last_files_error: String(reason).slice(0, 300) });
  try {
    const res = await fetchImpl(`${mainUrl}/api/v1/standby-link/files`, { headers, signal: globalThis.AbortSignal.timeout(60000) });
    if (!res.ok) return failed(`The main server answered ${res.status} to the list of files`);
    const wanted = ((await res.json())?.data || []).filter((f) => f && isCopyablePath(f.path) && Number.isSafeInteger(f.size));
    const have = new Map((await listFiles(root)).map((f) => [f.path, f]));

    let fetched = 0;
    let waiting = 0;
    for (const file of wanted) {
      const local = have.get(file.path);
      have.delete(file.path);
      if (local && local.size === file.size && local.mtime_ms === file.mtime_ms) continue;
      if (fetched >= MAX_FILES_PER_ROUND) { waiting += 1; continue; }
      fetched += 1;
      const target = path.join(root, file.path);
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const download = await fetchImpl(`${mainUrl}/api/v1/standby-link/files/content?path=${encodeURIComponent(file.path)}`, { headers });
      // Removed on the main server since the list was made: the next round sorts it out.
      if (download.status === 404) continue;
      if (!download.ok || !download.body) return failed(`The main server answered ${download.status} to a file`);
      const part = target + PART_SUFFIX;
      await pipeline(Readable.fromWeb(download.body), fs.createWriteStream(part, { mode: 0o640 }));
      const mtime = new Date(file.mtime_ms);
      await fs.promises.utimes(part, mtime, mtime);
      await fs.promises.rename(part, target);
    }
    // What is left is here but no longer on the main server.
    for (const gone of have.keys()) await fs.promises.unlink(path.join(root, gone)).catch(() => {});
    if (waiting > 0) {
      return { last_files_at: previous.last_files_at ?? null, last_files_count: wanted.length - waiting, last_files_error: `Still copying: ${waiting} of ${wanted.length} files to go` };
    }
    return { last_files_at: now().toISOString(), last_files_count: wanted.length, last_files_error: null };
  } catch (err) {
    return failed(err.name === 'TimeoutError' ? 'The main server did not answer in time' : `The files could not be copied (${err.code || err.message})`);
  }
}

module.exports = { syncFiles, SYNC_MS, PART_SUFFIX, MAX_FILES_PER_ROUND };
