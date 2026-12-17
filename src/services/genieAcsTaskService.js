'use strict';
// =============================================================================
// VigaBSS's router tasks, carried out by GenieACS
// =============================================================================
// cpe_tasks stays the one queue: the portal's Wi-Fi change, firmware
// campaigns, diagnostics, profiles and the router panel all write to it. When
// a router checks in, its queued tasks are handed to GenieACS just before its
// Inform is passed on, so they run in that same session. When the session
// ends, GenieACS is asked how each one went.
//
// Downloads are the exception to the second half: the router's own answers
// (DownloadResponse, TransferComplete) pass through the app and settle them,
// because only they say whether the image was really installed.
// =============================================================================

const net = require('node:net');
const db = require('../config/database');
const genie = require('./genieAcsClient');
const cwmpSessionService = require('./cwmpSessionService');
const logger = require('../utils/logger').child({ service: 'genieAcsTaskService' });

const IGD = 'InternetGatewayDevice.';
const parse = (value) => {
  try { return (typeof value === 'string' ? JSON.parse(value) : value) || {}; } catch { return {}; }
};

/** The file name GenieACS is given for a download; the app puts the real address in. */
const downloadName = taskId => `vigabss-download-${taskId}`;

/** The task as GenieACS wants it, or null when it has no equivalent. */
function toGenieTask(task) {
  const params = parse(task.parameters);
  const paths = Array.isArray(params) ? params : (params.paths || []);
  const object = String(params.path || params.objectName || '').replace(/\.$/, '');
  switch (task.task_type) {
    case 'get_parameter_values':
    case 'wifi_diagnostics':
    case 'wan_diagnostics':
      return paths.length ? { name: 'getParameterValues', parameterNames: paths.map(p => String(p).replace(/\.$/, '')) } : null;
    case 'set_parameter_values': {
      const list = cwmpSessionService.setParameterList(params);
      return list.length ? { name: 'setParameterValues', parameterValues: list.map(p => [p.name, p.value, p.type]) } : null;
    }
    case 'get_parameter_names': return { name: 'refreshObject', objectName: object };
    case 'add_object': return object ? { name: 'addObject', objectName: object } : null;
    case 'delete_object': return object ? { name: 'deleteObject', objectName: object } : null;
    case 'reboot': return { name: 'reboot' };
    case 'factory_reset': return { name: 'factoryReset' };
    case 'download':
      return params.url
        ? { name: 'download', fileType: params.fileType || '1 Firmware Upgrade Image', fileName: downloadName(task.id) }
        : null;
    case 'ping_diagnostic': {
      const base = `${IGD}IPPingDiagnostics.`;
      return { name: 'setParameterValues', parameterValues: [
        [`${base}Host`, params.host, 'xsd:string'],
        [`${base}NumberOfRepetitions`, params.numberOfRepetitions || 3, 'xsd:unsignedInt'],
        [`${base}Timeout`, params.timeout || 1000, 'xsd:unsignedInt'],
        [`${base}DiagnosticsState`, 'Requested', 'xsd:string'],
      ] };
    }
    case 'traceroute_diagnostic': {
      const base = `${IGD}TraceRouteDiagnostics.`;
      return { name: 'setParameterValues', parameterValues: [
        [`${base}Host`, params.host, 'xsd:string'],
        [`${base}MaxHopCount`, params.maxHopCount || 30, 'xsd:unsignedInt'],
        [`${base}DiagnosticsState`, 'Requested', 'xsd:string'],
      ] };
    }
    default: return null;
  }
}

/**
 * The same task as it is sent. GenieACS leaves out a setting it remembers as
 * already right, but the router may have been reset or changed by hand since,
 * and most never report a Wi-Fi password back. So each setting is read from
 * the router first, in the same task, and compared with that.
 */
function readThenSet(translated) {
  if (translated.name !== 'setParameterValues') return translated;
  return {
    name: 'provisions',
    provisions: translated.parameterValues.flatMap(([name, value]) => [['refresh', name], ['value', name, value]]),
  };
}

async function fail(task, message) {
  const [r] = await db.query(
    "UPDATE cpe_tasks SET status = 'failed', error_message = ?, completed_at = NOW() WHERE id = ? AND organization_id <=> ? AND status IN ('queued','in_progress','awaiting_transfer')",
    [String(message).slice(0, 1000), task.id, task.organization_id ?? null],
  );
  if (Number(r.affectedRows) !== 1) return;
  if (task.task_type === 'set_parameter_values') {
    await require('./portalServiceRequestService').settleWifiRequestForTask(task.id, false, String(message));
  }
  await require('./cpeFirmwareCampaignService').afterTaskSettled(task);
}

/** Hand a router's queued tasks to GenieACS. Called as the router checks in. */
async function submitQueued(cpe) {
  if (!cpe.acs_device_id) return 0;
  const [queued] = await db.query(
    "SELECT * FROM cpe_tasks WHERE cpe_device_id = ? AND organization_id <=> ? AND status = 'queued' ORDER BY priority, queued_at, id LIMIT 20",
    [cpe.id, cpe.organization_id]);
  let sent = 0;
  for (const task of queued) {
    const translated = toGenieTask(task);
    if (!translated) {
      await fail(task, 'This task has nothing to send to the router');
      continue;
    }
    // Claimed first, so two check-ins at once cannot both send it.
    const [claim] = await db.query(
      "UPDATE cpe_tasks SET status = 'in_progress', started_at = NOW() WHERE id = ? AND organization_id <=> ? AND status = 'queued'",
      [task.id, cpe.organization_id]);
    if (Number(claim.affectedRows) !== 1) continue;
    try {
      const acsTaskId = await genie.addTask(cpe.acs_device_id, readThenSet(translated));
      await db.query('UPDATE cpe_tasks SET acs_task_id = ? WHERE id = ? AND organization_id <=> ?', [acsTaskId, task.id, cpe.organization_id]);
      sent += 1;
    } catch (err) {
      await db.query("UPDATE cpe_tasks SET status = 'queued', started_at = NULL WHERE id = ? AND organization_id <=> ?", [task.id, cpe.organization_id]);
      // 404: GenieACS meets this router in the session that is just starting.
      // The end of that session asks it to check in again.
      if (err.status !== 404) throw err;
      break;
    }
  }
  return sent;
}

/** The value at a dotted path of a GenieACS device document, or undefined. */
function nodeAt(doc, path) {
  return path.replace(/\.$/, '').split('.').reduce((node, key) => (node && typeof node === 'object' ? node[key] : undefined), doc);
}

/** Every value at or below a path, as {name, value}. */
function valuesUnder(node, name, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (node._value !== undefined) out.push({ name, value: String(node._value) });
  for (const key of Object.keys(node)) if (!key.startsWith('_')) valuesUnder(node[key], `${name}.${key}`, out);
  return out;
}

async function complete(cpe, task, translated) {
  if (translated.name === 'setParameterValues') {
    // GenieACS passes over a setting the router does not have without an
    // error; here that is a failure the person who asked has to see.
    const names = translated.parameterValues.map(([name]) => name);
    const doc = await genie.device(cpe.acs_device_id, names);
    const missing = names.filter(name => nodeAt(doc, name)?._writable !== true);
    if (missing.length) return fail(task, `This router has no setting it lets us change at ${missing.join(', ')}`);
    return cwmpSessionService.processTaskResponse(task, { status: 0 });
  }
  if (translated.name === 'getParameterValues') {
    const names = translated.parameterNames;
    const doc = await genie.device(cpe.acs_device_id, names);
    const parameterList = names.flatMap(name => valuesUnder(nodeAt(doc, name), name));
    const params = parse(task.parameters);
    if (!params._diagId && task.task_type !== 'get_parameter_values') {
      const [[diag]] = await db.query('SELECT id FROM cpe_diagnostics WHERE cpe_task_id = ? AND organization_id <=> ? AND deleted_at IS NULL LIMIT 1', [task.id, cpe.organization_id]);
      if (diag) params._diagId = diag.id;
    }
    if (params._diagId) await require('./cpeDiagnosticsService').storeDiagnosticResults(cpe.id, parameterList, params);
    return cwmpSessionService.processTaskResponse(task, { parameterList });
  }
  return cwmpSessionService.processTaskResponse(task, {});
}

/** Record how the tasks GenieACS was given went. Called when a session ends. */
async function settle(cpe) {
  if (!cpe.acs_device_id) return;
  const [open] = await db.query(
    "SELECT * FROM cpe_tasks WHERE cpe_device_id = ? AND organization_id <=> ? AND acs_task_id IS NOT NULL AND status IN ('in_progress','awaiting_transfer')",
    [cpe.id, cpe.organization_id]);
  if (open.length) {
    const ids = open.map(t => t.acs_task_id);
    const pending = await genie.pendingTasks(ids);
    const faults = await genie.taskFaults(cpe.acs_device_id, ids);
    for (const task of open) {
      if (faults.has(task.acs_task_id)) {
        await genie.deleteTask(task.acs_task_id).catch(() => {});
        await fail(task, faults.get(task.acs_task_id));
      } else if (!pending.has(task.acs_task_id) && task.task_type !== 'download') {
        await complete(cpe, task, toGenieTask(task));
      }
    }
  }
  const [[more]] = await db.query("SELECT id FROM cpe_tasks WHERE cpe_device_id = ? AND organization_id <=> ? AND status = 'queued' LIMIT 1", [cpe.id, cpe.organization_id]);
  if (more) wakeSoon(cpe.id, cpe.organization_id);
}

/** The open download a router's answer is about: it works on one at a time. */
async function openDownload(cpe, statuses) {
  const [[task]] = await db.query(
    `SELECT * FROM cpe_tasks WHERE cpe_device_id = ? AND organization_id <=> ? AND task_type = 'download' AND acs_task_id IS NOT NULL
        AND status IN (${statuses.map(() => '?').join(', ')}) ORDER BY started_at, id LIMIT 1`,
    [cpe.id, cpe.organization_id, ...statuses]);
  return task || null;
}

async function onDownloadResponse(cpe, payload) {
  const task = await openDownload(cpe, ['in_progress']);
  if (task) await require('./cpeFirmwareCampaignService').onDownloadResponse(task, payload);
}

async function onTransferComplete(cpe, payload) {
  const task = await openDownload(cpe, ['in_progress', 'awaiting_transfer']);
  if (!task) return;
  // The command key is GenieACS's; the campaign service knows its own.
  await require('./cpeFirmwareCampaignService').onTransferComplete(cpe, { ...payload, commandKey: `DL-${task.id}` });
}

/** The address and size of a download GenieACS is about to send, by its file name. */
async function downloadTarget(cpe, fileName) {
  const id = Number(/^vigabss-download-(\d+)$/.exec(fileName)?.[1]);
  if (!id) return null;
  const [[task]] = await db.query("SELECT parameters FROM cpe_tasks WHERE id = ? AND cpe_device_id = ? AND organization_id <=> ? AND task_type = 'download'", [id, cpe.id, cpe.organization_id]);
  const params = parse(task?.parameters);
  return params.url ? { url: params.url, fileSize: Number(params.fileSize) || 0 } : null;
}

// ---------------------------------------------------------------------------
// Asking a router to check in now instead of at its next interval
// ---------------------------------------------------------------------------

/** The address a router gave for being woken may only be a router's. */
function wakeable(address) {
  let host;
  try { host = new URL(address).hostname.replace(/^\[|\]$/g, ''); } catch { return false; }
  if (!net.isIP(host)) return false;
  return !/^(0\.|127\.|169\.254\.|22[4-9]\.|23\d\.|255\.|::1?$|::ffff:|fe80:)/i.test(host);
}

/** @returns {Promise<boolean>} whether the router answered */
async function wake(cpeDeviceId, organizationId) {
  const [[cpe]] = await db.query('SELECT id, acs_device_id FROM cpe_devices WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL', [cpeDeviceId, organizationId ?? null]);
  if (!cpe?.acs_device_id) return false;
  const roots = ['InternetGatewayDevice', 'Device'];
  try {
    const doc = await genie.device(cpe.acs_device_id, roots.map(r => `${r}.ManagementServer.ConnectionRequestURL`));
    const address = roots.map(r => nodeAt(doc, `${r}.ManagementServer.ConnectionRequestURL`)?._value).find(Boolean);
    if (!address || !wakeable(address)) return false;
    await genie.wake(cpe.acs_device_id);
    return true;
  } catch (err) {
    logger.debug({ cpeDeviceId, err: err.message }, 'The router could not be woken; it gets its tasks at its next check-in');
    return false;
  }
}

const waking = new Map();
/** wake(), once for tasks queued together, without making anyone wait. */
function wakeSoon(cpeDeviceId, organizationId) {
  if (!genie.enabled() || waking.has(cpeDeviceId)) return;
  const timer = setTimeout(() => {
    waking.delete(cpeDeviceId);
    wake(cpeDeviceId, organizationId).catch(() => {});
  }, 750);
  timer.unref();
  waking.set(cpeDeviceId, timer);
}

module.exports = {
  toGenieTask, submitQueued, settle, onDownloadResponse, onTransferComplete, downloadTarget, wakeable, wake, wakeSoon, nodeAt,
};
