'use strict';
// =============================================================================
// What staff see and change on a customer's router
// =============================================================================
// Reads come from what the router last told GenieACS. Changes are cpe_tasks
// like any other (genieAcsTaskService carries them out), so their outcome
// shows in the same list and the router does not have to be reachable now.
// =============================================================================

const db = require('../config/database');
const CpeDevice = require('../models/CpeDevice');
const CpeTask = require('../models/CpeTask');
const genie = require('./genieAcsClient');
const { nodeAt } = require('./genieAcsTaskService');
const { ConflictError, NotFoundError, ValidationError } = require('../utils/errors');

// Routers check in every 5 minutes; three missed in a row is offline.
const ONLINE_MINUTES = 16;

const keysOf = node => Object.keys(node || {}).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b);
const value = node => (node?._value === undefined ? null : node._value);
const isOn = v => v === true || v === 1 || v === '1' || v === 'true';
const firstWritable = (doc, paths) => paths.find(p => nodeAt(doc, p)?._writable === true) || null;

/**
 * The router's Wi-Fi networks, for both TR-069 data models:
 * InternetGatewayDevice (TR-098) and Device (TR-181).
 */
function wifiNetworks(doc) {
  const networks = [];
  const lan = nodeAt(doc, 'InternetGatewayDevice.LANDevice');
  for (const l of keysOf(lan)) {
    const wlans = lan[l].WLANConfiguration;
    for (const w of keysOf(wlans)) {
      const base = `InternetGatewayDevice.LANDevice.${l}.WLANConfiguration.${w}`;
      const channel = Number(value(wlans[w].Channel)) || 0;
      networks.push({
        key: base,
        name: value(wlans[w].SSID),
        enabled: isOn(value(wlans[w].Enable)),
        band: channel > 14 ? '5 GHz' : channel > 0 ? '2.4 GHz' : null,
        ssidPath: firstWritable(doc, [`${base}.SSID`]),
        passwordPath: firstWritable(doc, [
          `${base}.PreSharedKey.1.KeyPassphrase`, `${base}.KeyPassphrase`, `${base}.PreSharedKey.1.PreSharedKey`,
        ]),
      });
    }
  }
  const wifi = nodeAt(doc, 'Device.WiFi');
  for (const s of keysOf(wifi?.SSID)) {
    const base = `Device.WiFi.SSID.${s}`;
    const radio = /^Device\.WiFi\.Radio\.(\d+)/.exec(value(wifi.SSID[s].LowerLayers) || '')?.[1];
    const point = keysOf(wifi.AccessPoint).find(a => String(value(wifi.AccessPoint[a].SSIDReference) || '').replace(/\.$/, '') === base);
    const band = /^(2\.4|5|6)\s*GHz$/i.exec(value(wifi.Radio?.[radio]?.OperatingFrequencyBand) || '')?.[1];
    networks.push({
      key: base,
      name: value(wifi.SSID[s].SSID),
      enabled: isOn(value(wifi.SSID[s].Enable)),
      band: band ? `${band} GHz` : null,
      ssidPath: firstWritable(doc, [`${base}.SSID`]),
      passwordPath: point ? firstWritable(doc, [`Device.WiFi.AccessPoint.${point}.Security.KeyPassphrase`]) : null,
    });
  }
  return networks;
}

const readWifi = async cpe => (genie.enabled() && cpe.acs_device_id
  ? wifiNetworks(await genie.device(cpe.acs_device_id, ['InternetGatewayDevice.LANDevice', 'Device.WiFi']))
  : []);

async function status(cpeId, organizationId) {
  const cpe = await CpeDevice.findByIdOrFail(cpeId, organizationId);
  const [[seen]] = await db.query(
    'SELECT last_inform_at >= NOW() - INTERVAL ? MINUTE AS online FROM cpe_devices WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
    [ONLINE_MINUTES, cpe.id, organizationId]);
  const [tasks] = await db.query(
    `SELECT id, task_type, status, error_message, queued_at, completed_at FROM cpe_tasks
      WHERE cpe_device_id = ? AND organization_id = ? AND task_type IN ('reboot', 'factory_reset', 'set_parameter_values', 'download')
      ORDER BY id DESC LIMIT 5`, [cpe.id, organizationId]);
  const [firmware] = await db.query(
    `SELECT id, version, is_stable FROM cpe_firmware_versions
      WHERE (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL AND manufacturer = ? AND model_name = ?
      ORDER BY id DESC LIMIT 50`, [organizationId, cpe.manufacturer || '', cpe.model_name || '']);
  let wifi = [];
  let reachable = true;
  try { wifi = await readWifi(cpe); } catch { reachable = false; }
  return {
    managed: Boolean(cpe.acs_device_id || cpe.last_inform_at),
    service_running: reachable,
    online: Boolean(seen?.online),
    last_inform_at: cpe.last_inform_at,
    ip: cpe.last_inform_ip,
    manufacturer: cpe.manufacturer,
    model: cpe.model_name,
    serial_number: cpe.serial_number,
    software_version: cpe.software_version,
    wifi: wifi.map(({ ssidPath, passwordPath, ...network }) => ({
      ...network, can_rename: Boolean(ssidPath), can_set_password: Boolean(passwordPath),
    })),
    firmware,
    tasks,
  };
}

async function managed(cpeId, organizationId) {
  const cpe = await CpeDevice.findByIdOrFail(cpeId, organizationId);
  if (!cpe.last_inform_at) throw new ConflictError('This router has not checked in yet, so it cannot be changed from here');
  return cpe;
}

const queue = (cpe, taskType, parameters, userId) => CpeTask.create({
  organization_id: cpe.organization_id,
  cpe_device_id: cpe.id,
  task_type: taskType,
  parameters: parameters ? JSON.stringify(parameters) : null,
  priority: 3,
  status: 'queued',
  created_by: userId || null,
});
const summary = task => ({ id: task.id, task_type: task.task_type, status: task.status });

/** The task parameters that give every named network a new name or password. */
function wifiChange(networks, { keys, name, password }) {
  const problems = [];
  if (!name && !password) problems.push({ field: 'name', message: 'Enter a new name or a new password' });
  if (name && Buffer.byteLength(name) > 32) problems.push({ field: 'name', message: 'A network name has at most 32 characters' });
  // Printable ASCII, which is all WPA allows in a passphrase.
  if (password && !/^[\x20-\x7e]{8,63}$/.test(password)) {
    problems.push({ field: 'password', message: 'A Wi-Fi password has 8 to 63 letters, numbers or symbols, without accents' });
  }
  const chosen = networks.filter(n => keys.includes(n.key));
  if (!chosen.length || chosen.length !== new Set(keys).size) problems.push({ field: 'keys', message: 'The router no longer has that network; reload the page' });
  if (name && chosen.some(n => !n.ssidPath)) problems.push({ field: 'name', message: 'This router does not let its network be renamed from here' });
  if (password && chosen.some(n => !n.passwordPath)) problems.push({ field: 'password', message: 'This router does not let its Wi-Fi password be changed from here' });
  if (problems.length) throw new ValidationError('Validation failed', problems);
  return chosen.flatMap(n => [
    ...(name ? [{ name: n.ssidPath, value: name, type: 'xsd:string' }] : []),
    ...(password ? [{ name: n.passwordPath, value: password, type: 'xsd:string' }] : []),
  ]);
}

async function changeWifi(cpeId, organizationId, change, userId) {
  const cpe = await managed(cpeId, organizationId);
  let networks;
  try {
    networks = await readWifi(cpe);
  } catch {
    throw new ConflictError('The router service is not answering; try again in a minute');
  }
  return summary(await queue(cpe, 'set_parameter_values', wifiChange(networks, change), userId));
}

async function reboot(cpeId, organizationId, userId) {
  const cpe = await managed(cpeId, organizationId);
  const [[open]] = await db.query(
    "SELECT id, task_type, status FROM cpe_tasks WHERE cpe_device_id = ? AND organization_id = ? AND task_type = 'reboot' AND status IN ('queued','in_progress') LIMIT 1",
    [cpe.id, organizationId]);
  return summary(open || await queue(cpe, 'reboot', null, userId));
}

async function updateFirmware(cpeId, organizationId, versionId, userId) {
  const cpe = await managed(cpeId, organizationId);
  const [[version]] = await db.query(
    `SELECT * FROM cpe_firmware_versions
      WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL`, [versionId, organizationId]);
  if (!version) throw new NotFoundError('Firmware version');
  // The wrong image can leave a router dead at the customer's house.
  if (version.manufacturer !== cpe.manufacturer || version.model_name !== cpe.model_name) {
    throw new ConflictError(`That firmware is for ${version.manufacturer} ${version.model_name}, not for this router`);
  }
  const [[open]] = await db.query(
    "SELECT id FROM cpe_tasks WHERE cpe_device_id = ? AND organization_id = ? AND task_type = 'download' AND status IN ('queued','in_progress','awaiting_transfer') LIMIT 1",
    [cpe.id, organizationId]);
  if (open) throw new ConflictError('This router already has a firmware update under way');
  return summary(await queue(cpe, 'download', {
    url: version.firmware_url,
    fileType: '1 Firmware Upgrade Image',
    fileSize: Number(version.file_size_bytes) || 0,
    _targetVersion: version.version,
  }, userId));
}

/** The settings that give a contract's router a new Wi-Fi password, or null when unknown. */
async function wifiPasswordParameters(cpe, password) {
  const networks = await readWifi(cpe).catch(() => []);
  const list = networks.filter(n => n.enabled && n.passwordPath).map(n => ({ name: n.passwordPath, value: password, type: 'xsd:string' }));
  return list.length ? list : null;
}

module.exports = { wifiNetworks, wifiChange, status, changeWifi, reboot, updateFirmware, wifiPasswordParameters };
