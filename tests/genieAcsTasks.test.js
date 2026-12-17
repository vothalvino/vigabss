'use strict';
// cpe_tasks carried out by GenieACS, and the router controls built on them.

jest.mock('../src/config/database', () => ({ query: jest.fn(), close: jest.fn() }));
jest.mock('../src/services/cwmpSessionService', () => ({
  ...jest.requireActual('../src/services/cwmpSessionService'), processTaskResponse: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/services/portalServiceRequestService', () => ({ settleWifiRequestForTask: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../src/services/genieAcsClient', () => ({
  ...jest.requireActual('../src/services/genieAcsClient'),
  addTask: jest.fn(), pendingTasks: jest.fn(), taskFaults: jest.fn(), deleteTask: jest.fn().mockResolvedValue(null), device: jest.fn(), wake: jest.fn(),
}));

const db = require('../src/config/database');
const genie = require('../src/services/genieAcsClient');
const cwmp = require('../src/services/cwmpSessionService');
const portal = require('../src/services/portalServiceRequestService');
const tasks = require('../src/services/genieAcsTaskService');
const controls = require('../src/services/routerControlService');

const CPE = { id: 5, organization_id: 7, acs_device_id: '00AABB-R%2D1-SN1' };
const SSID = 'InternetGatewayDevice.LANDevice.1.WLANConfiguration.1.SSID';
const setTask = { id: 1, organization_id: 7, task_type: 'set_parameter_values', acs_task_id: 'a1', parameters: JSON.stringify([{ name: SSID, value: 'Casa' }]) };
const statusOf = id => db.query.mock.calls.filter(([, p]) => p && p.includes(id)).map(([sql]) => /status = '(\w+)'/.exec(sql)?.[1]).filter(Boolean);

let rows;
beforeEach(() => {
  jest.clearAllMocks();
  rows = [];
  db.query.mockImplementation(async sql => (/^\s*SELECT \*/.test(sql) ? [rows] : /^\s*SELECT/.test(sql) ? [[]] : [{ affectedRows: 1 }]));
});

test('the device id is the one GenieACS makes', () => {
  expect(genie.deviceIdOf({ oui: '00AABB', productClass: 'R-1', serialNumber: 'SN 1' })).toBe('00AABB-R%2D1-SN%201');
  expect(genie.deviceIdOf({ oui: '00AABB', productClass: '', serialNumber: 'SN1' })).toBe('00AABB-SN1');
});

test('a queued change is handed over once, read from the router before it is set', async () => {
  rows = [setTask];
  genie.addTask.mockResolvedValue('abc');
  expect(await tasks.submitQueued(CPE)).toBe(1);
  expect(genie.addTask).toHaveBeenCalledWith(CPE.acs_device_id, {
    name: 'provisions', provisions: [['refresh', SSID], ['value', SSID, 'Casa']],
  });
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('acs_task_id = ?'), ['abc', 1, 7]);
});

test('a router GenieACS has not met yet keeps its tasks queued', async () => {
  rows = [setTask];
  genie.addTask.mockRejectedValue(new genie.GenieAcsError('No such device', 404));
  expect(await tasks.submitQueued(CPE)).toBe(0);
  expect(statusOf(1)).toEqual(['in_progress', 'queued']);
});

test('a task that faulted is failed and withdrawn, so GenieACS does not retry it', async () => {
  rows = [setTask];
  genie.pendingTasks.mockResolvedValue(new Set(['a1']));
  genie.taskFaults.mockResolvedValue(new Map([['a1', '9007: Invalid value']]));
  await tasks.settle(CPE);
  expect(genie.deleteTask).toHaveBeenCalledWith('a1');
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining("status = 'failed'"), ['9007: Invalid value', 1, 7]);
  expect(portal.settleWifiRequestForTask).toHaveBeenCalledWith(1, false, '9007: Invalid value');
});

test('a setting the router does not have is a failure, not a success', async () => {
  rows = [setTask];
  genie.pendingTasks.mockResolvedValue(new Set());
  genie.taskFaults.mockResolvedValue(new Map());
  genie.device.mockResolvedValue({});
  await tasks.settle(CPE);
  expect(cwmp.processTaskResponse).not.toHaveBeenCalled();
  expect(statusOf(1)).toContain('failed');

  jest.clearAllMocks();
  genie.device.mockResolvedValue({ InternetGatewayDevice: { LANDevice: { 1: { WLANConfiguration: { 1: { SSID: { _value: 'Casa', _writable: true } } } } } } });
  await tasks.settle(CPE);
  expect(cwmp.processTaskResponse).toHaveBeenCalledWith(setTask, { status: 0 });
});

test('a task still waiting in GenieACS is left alone', async () => {
  rows = [setTask];
  genie.pendingTasks.mockResolvedValue(new Set(['a1']));
  genie.taskFaults.mockResolvedValue(new Map());
  await tasks.settle(CPE);
  expect(statusOf(1)).toEqual([]);
});

test('only an address a router could have is ever woken', () => {
  for (const bad of ['http://127.0.0.1:7557/', 'http://0.0.0.0/', 'http://localhost/', 'http://redis:6379/', 'http://169.254.169.254/', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://2130706433/', '']) {
    expect(tasks.wakeable(bad)).toBe(false);
  }
  for (const good of ['http://10.1.2.3:7547/x', 'http://203.0.113.9:58000/']) expect(tasks.wakeable(good)).toBe(true);
});

describe('Wi-Fi networks', () => {
  const w = (_value, _writable = true) => ({ _value, _writable });
  const igd = { InternetGatewayDevice: { LANDevice: { 1: { WLANConfiguration: {
    1: { SSID: w('Casa'), Enable: w(true), Channel: w(6), PreSharedKey: { 1: { PreSharedKey: w('') } } },
    5: { SSID: w('Casa 5G'), Enable: w(true), Channel: w(44), KeyPassphrase: w('') },
    6: { SSID: w('Guest'), Enable: w(false), Channel: w(0) },
  } } } } };
  const device = { Device: { WiFi: {
    SSID: { 1: { SSID: w('Casa'), Enable: w(true), LowerLayers: w('Device.WiFi.Radio.2.') } },
    Radio: { 2: { OperatingFrequencyBand: w('5GHz') } },
    AccessPoint: { 3: { SSIDReference: w('Device.WiFi.SSID.1.'), Security: { KeyPassphrase: w('') } } },
  } } };

  test('are read from both TR-069 data models', () => {
    expect(controls.wifiNetworks(igd).map(n => [n.name, n.band, n.enabled, n.passwordPath && n.passwordPath.split('.').slice(5).join('.')])).toEqual([
      ['Casa', '2.4 GHz', true, 'PreSharedKey.1.PreSharedKey'], ['Casa 5G', '5 GHz', true, 'KeyPassphrase'], ['Guest', null, false, null]]);
    expect(controls.wifiNetworks(device)[0]).toMatchObject({ name: 'Casa', band: '5 GHz', passwordPath: 'Device.WiFi.AccessPoint.3.Security.KeyPassphrase' });
    expect(controls.wifiNetworks(null)).toEqual([]);
  });

  test('a change is checked before it is sent', () => {
    const networks = controls.wifiNetworks(igd);
    const [a, , guest] = networks.map(n => n.key);
    expect(controls.wifiChange(networks, { keys: [a], name: 'Nueva', password: 'abcdefgh' })).toHaveLength(2);
    for (const bad of [{ keys: [a] }, { keys: [a], password: 'corta' }, { keys: [a], password: 'contraseña' }, { keys: ['x'], name: 'A' }, { keys: [guest], password: 'abcdefgh' }, { keys: [a], name: 'ñ'.repeat(17) }]) {
      expect(() => controls.wifiChange(networks, bad)).toThrow('Validation failed');
    }
  });
});

test('the example profiles every install ships with never touch a router that checks in', async () => {
  const config = require('../src/config');
  const before = config.acs.server;
  config.acs.server = 'genieacs';
  await cwmp.applyZeroTouchProvisioning({ id: 5, manufacturer: 'TP-Link' }, 1);
  config.acs.server = before;
  const [sql] = db.query.mock.calls.find(([q]) => /FROM cpe_profiles/.test(q));
  expect(sql).not.toContain('organization_id IS NULL)');
});
