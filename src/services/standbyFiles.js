// =============================================================================
// VigaBSS — the uploaded files a standby server copies
// =============================================================================
// Uploaded documents live outside the database (storage/), so following the
// database does not bring them. A paired standby asks for the list of files
// here and fetches the ones it lacks.
//
// Backups are not offered: they are as large as the database, the standby
// already holds the data itself, and it takes its own backups.
// =============================================================================

const fs = require('fs');
const path = require('path');

const STORAGE_ROOT = path.resolve(__dirname, '../../storage');
// Top-level folders that are never copied.
const EXCLUDED = new Set(['backups']);
const SAFE_SEGMENT = /^[^/\\\0]{1,255}$/;

/** A relative path made only of plain names: no "..", no empty part, not excluded. */
function isCopyablePath(relative) {
  if (typeof relative !== 'string' || relative.length === 0 || relative.length > 1024) return false;
  const parts = relative.split('/');
  if (EXCLUDED.has(parts[0])) return false;
  return parts.every((part) => SAFE_SEGMENT.test(part) && part !== '.' && part !== '..');
}

/**
 * Every regular file under the storage folder, except the excluded folders.
 * Symbolic links are skipped: a link could point outside the folder.
 * @returns {Promise<Array<{path: string, size: number, mtime_ms: number}>>}
 */
async function listFiles(root = STORAGE_ROOT) {
  const out = [];
  async function walk(dir, prefix) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err.code === 'ENOENT') return;
      throw err;
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (!isCopyablePath(relative)) continue;
      if (entry.isDirectory()) {
        await walk(path.join(dir, entry.name), relative);
      } else if (entry.isFile()) {
        const stats = await fs.promises.stat(path.join(dir, entry.name)).catch(() => null);
        if (stats) out.push({ path: relative, size: stats.size, mtime_ms: Math.floor(stats.mtimeMs) });
      }
    }
  }
  await walk(root, '');
  return out;
}

/**
 * The absolute path of one copyable file, or null when the name is not
 * allowed, does not exist, or reaches outside the folder through a link.
 */
async function resolveFile(relative, root = STORAGE_ROOT) {
  if (!isCopyablePath(relative)) return null;
  try {
    const realRoot = await fs.promises.realpath(root);
    const real = await fs.promises.realpath(path.join(root, relative));
    if (!real.startsWith(realRoot + path.sep)) return null;
    const stats = await fs.promises.stat(real);
    return stats.isFile() ? { absolute: real, size: stats.size } : null;
  } catch (_err) {
    return null;
  }
}

module.exports = { listFiles, resolveFile, isCopyablePath, STORAGE_ROOT, EXCLUDED };
