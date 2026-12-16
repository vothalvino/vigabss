'use strict';
// =============================================================================
// The GenieACS service's own API (its "NBI")
// =============================================================================
// GenieACS runs beside the app and listens only on the app's loopback. This
// API has no login, so it must never be published or proxied as a whole.
// =============================================================================

const config = require('../config');

class GenieAcsError extends Error {
  constructor(message, status = null) {
    super(message);
    this.name = 'GenieAcsError';
    this.status = status;
  }
}

/** True when GenieACS manages the routers; the built-in TR-069 server is parked then. */
const enabled = () => config.acs?.server === 'genieacs';

async function call(method, path, { query = {}, body, timeoutMs = 10000 } = {}) {
  const url = new URL(path, config.acs.genieNbiUrl);
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
  let res;
  try {
    res = await fetch(url, {
      method,
      signal: globalThis.AbortSignal.timeout(timeoutMs),
      ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }),
    });
  } catch (err) {
    throw new GenieAcsError(`GenieACS did not answer: ${err.cause?.code || err.name}`);
  }
  const text = await res.text();
  if (!res.ok) throw new GenieAcsError(text.slice(0, 200) || res.statusText || `GenieACS answered ${res.status}`, res.status);
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

const devicePath = id => `/devices/${encodeURIComponent(id)}`;

/** The id GenieACS gives a router (its generateDeviceId). */
function deviceIdOf({ oui, productClass, serialNumber }) {
  const esc = value => String(value).replace(/[^A-Za-z0-9_]/g,
    chr => [...Buffer.from(chr, 'utf8')].map(b => `%${b.toString(16).toUpperCase()}`).join(''));
  return [oui, ...(productClass ? [productClass] : []), serialNumber].map(esc).join('-');
}

async function running() {
  try {
    await call('GET', '/presets/', { query: { limit: '1' }, timeoutMs: 4000 });
    return true;
  } catch {
    return false;
  }
}

/** What GenieACS knows of one router, or null. `projection` limits it to some paths. */
async function device(id, projection = null) {
  const rows = await call('GET', '/devices/', {
    query: { query: { _id: id }, ...(projection ? { projection: projection.join(',') } : {}) },
  });
  return rows?.[0] || null;
}

/** Queue one task. @returns {Promise<string>} its GenieACS id */
async function addTask(id, task) {
  const saved = await call('POST', `${devicePath(id)}/tasks`, { body: task });
  return saved._id;
}

/** Of these task ids, the ones GenieACS has not carried out yet. */
async function pendingTasks(ids) {
  if (!ids.length) return new Set();
  const rows = await call('GET', '/tasks/', { query: { query: { _id: { $in: ids } }, projection: '_id' } });
  return new Set(rows.map(r => String(r._id)));
}

/** This router's errors, as a Map of task id to message. */
async function taskFaults(id, taskIds) {
  if (!taskIds.length) return new Map();
  const rows = await call('GET', '/faults/', { query: { query: { _id: { $in: taskIds.map(t => `${id}:task_${t}`) } } } });
  return new Map(rows.map(f => [String(f._id).slice(id.length + ':task_'.length),
    f.detail?.Fault ? `${f.detail.Fault.FaultCode}: ${f.detail.Fault.FaultString}` : `${f.code}: ${f.message}`]));
}

/** Drop a task and its error; GenieACS would otherwise keep retrying it. */
const deleteTask = taskId => call('DELETE', `/tasks/${encodeURIComponent(taskId)}`);

/** Forget a router. It comes back by itself if it checks in again. */
const deleteDevice = id => call('DELETE', devicePath(id));

/** Ask the router to check in now. Throws when it cannot be reached. */
const wake = id => call('POST', `${devicePath(id)}/tasks?connection_request`, { timeoutMs: 15000 });

module.exports = {
  GenieAcsError, enabled, deviceIdOf, running, device, addTask, pendingTasks, taskFaults, deleteTask, deleteDevice, wake,
};
