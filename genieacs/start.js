'use strict';
// =============================================================================
// Starts GenieACS beside VigaBSS (docker-compose.prod.yml → genieacs)
// =============================================================================
// Two programs of one unmodified release: cwmp, which speaks TR-069 to the
// routers, and nbi, the API VigaBSS uses. Both listen only on loopback of the
// app's network and neither asks for a login: the app checks every router
// before it passes a message on (services/genieAcsProxyService.js). Never
// publish these ports. The release's other two, the admin screen and the file
// server, are not started: VigaBSS has its own pages, and routers fetch
// firmware from the address in its firmware list.
//
// Before they start, two rules are written for every router: the login used
// to wake it, with its check-in interval, and what to read for the router page.
// =============================================================================
const { spawn } = require('node:child_process');
const { createHmac } = require('node:crypto');
const http = require('node:http');
const path = require('node:path');

const PORTS = { cwmp: 7547, nbi: 7557 };
const APP_PORT = 3000;
const LOOPBACK = '127.0.0.1';

/** Whether a program on this port answers, with anything below `failing`. */
function answers(port, urlPath = '/', failing = 500) {
  return new Promise((resolve) => {
    const req = http.get({ host: LOOPBACK, port, path: urlPath, timeout: 4000 }, (res) => {
      res.resume();
      resolve(res.statusCode < failing);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function health() {
  const up = await Promise.all([
    answers(PORTS.cwmp), answers(PORTS.nbi, '/presets/?limit=1'),
  ]);
  process.exit(up.every(Boolean) ? 0 : 1);
}

const INFORM = `
// Written by VigaBSS on every start. Add your own rules under other names.
const username = declare("DeviceID.ID", {value: 1}).value[0];
// Math.random() is seeded with the device id here, so it is stable per router;
// the secret argument makes it unguessable from outside.
const password = args[0].slice(0, 16) + Math.trunc(Math.random() * Number.MAX_SAFE_INTEGER).toString(36);
const daily = Date.now(86400000);
for (const root of ["InternetGatewayDevice", "Device"]) {
  declare(root + ".ManagementServer.ConnectionRequestUsername", {value: daily}, {value: username});
  declare(root + ".ManagementServer.ConnectionRequestPassword", {value: daily}, {value: password});
  declare(root + ".ManagementServer.PeriodicInformEnable", {value: daily}, {value: true});
  declare(root + ".ManagementServer.PeriodicInformInterval", {value: daily}, {value: 300});
}
`.trim();

const REFRESH = `
// Written by VigaBSS on every start: what the router panel shows.
const hourly = Date.now(3600000);
for (const p of [
  "InternetGatewayDevice.DeviceInfo.SoftwareVersion",
  "InternetGatewayDevice.DeviceInfo.HardwareVersion",
  "InternetGatewayDevice.DeviceInfo.UpTime",
  "InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.SSID",
  "InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.Enable",
  "InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.Channel",
  "Device.DeviceInfo.SoftwareVersion",
  "Device.DeviceInfo.HardwareVersion",
  "Device.DeviceInfo.UpTime",
  "Device.WiFi.AccessPoint.*.SSIDReference",
  "Device.WiFi.SSID.*.SSID",
  "Device.WiFi.SSID.*.Enable",
  "Device.WiFi.SSID.*.LowerLayers",
  "Device.WiFi.Radio.*.OperatingFrequencyBand",
]) declare(p, {path: hourly, value: hourly});
// Which password fields exist; routers never report the value itself.
for (const p of [
  "InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.KeyPassphrase",
  "InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.PreSharedKey.*.PreSharedKey",
  "InternetGatewayDevice.LANDevice.*.WLANConfiguration.*.PreSharedKey.*.KeyPassphrase",
  "Device.WiFi.AccessPoint.*.Security.KeyPassphrase",
]) declare(p, {path: hourly, value: 1});
`.trim();

async function prepareDatabase(url, dbPassword) {
  const { MongoClient } = require('mongodb');
  const client = new MongoClient(url, { serverSelectionTimeoutMS: 60000 });
  await client.connect();
  try {
    const db = client.db();
    const put = (collection, id, doc) => db.collection(collection).replaceOne({ _id: id }, doc, { upsert: true });
    await put('provisions', 'vigabss-inform', { script: INFORM });
    await put('provisions', 'vigabss-refresh', { script: REFRESH });
    const wakeSecret = createHmac('sha256', dbPassword).update('vigabss-genieacs-wake').digest('hex');
    const preset = (weight, events, name, args = []) => ({
      weight, channel: name, events, precondition: '', configurations: [{ type: 'provision', name, args }],
    });
    await put('presets', 'vigabss-inform', preset(0, {}, 'vigabss-inform', [wakeSecret]));
    await put('presets', 'vigabss-refresh', preset(0, {}, 'vigabss-refresh'));
    // GenieACS caches presets; this makes it read them again.
    await db.collection('cache').deleteMany({ _id: 'cwmp-local-cache-hash' });
  } finally {
    await client.close();
  }
}

async function main() {
  const dbPassword = process.env.GENIEACS_DB_PASSWORD;
  if (!dbPassword) throw new Error('GENIEACS_DB_PASSWORD is not set');
  const url = `mongodb://genieacs:${encodeURIComponent(dbPassword)}@${process.env.GENIEACS_DB_HOST || 'genieacs-db'}:27017/genieacs?authSource=admin`;
  await prepareDatabase(url, dbPassword);

  const env = { PATH: process.env.PATH, HOME: '/tmp', NODE_ENV: 'production', NODE_OPTIONS: '--max-old-space-size=128' };
  env.GENIEACS_MONGODB_CONNECTION_URL = url;
  env.GENIEACS_FORWARDED_HEADER = `${LOOPBACK}/32`;
  // Never fetched: the app puts the real address in each download it passes on.
  env.GENIEACS_FS_URL_PREFIX = 'http://vigabss.invalid/';
  for (const [part, port] of Object.entries(PORTS)) {
    const key = part.toUpperCase();
    env[`GENIEACS_${key}_PORT`] = String(port);
    env[`GENIEACS_${key}_INTERFACE`] = LOOPBACK;
    env[`GENIEACS_${key}_WORKER_PROCESSES`] = '1';
  }

  let stopping = false;
  const children = Object.keys(PORTS).map((part) => {
    const child = spawn(process.execPath, [path.join(__dirname, 'app', 'bin', `genieacs-${part}`)], { env, stdio: 'inherit' });
    // One part gone means the service is not whole: stop, and let Docker
    // restart it.
    child.on('exit', (code) => {
      if (stopping) return;
      console.error(`genieacs-${part} exited (${code}); stopping`);
      stop(1);
    });
    return child;
  });
  function stop(exitCode) {
    if (stopping) return;
    stopping = true;
    for (const child of children) child.kill('SIGTERM');
    setTimeout(() => process.exit(exitCode), 5000).unref();
    Promise.all(children.map(c => (c.exitCode !== null || c.signalCode ? null : new Promise(r => c.on('exit', r)))))
      .then(() => process.exit(exitCode));
  }
  // This container lives in the app's network. When the app's container
  // restarts it gets a new one and this stays behind in the old; only a
  // restart moves it along.
  let missed = 0;
  setInterval(async () => {
    missed = await answers(APP_PORT, '/healthz', 600) ? 0 : missed + 1;
    if (missed < 8) return;
    console.error('The app has not answered for two minutes; restarting in its current network');
    stop(1);
  }, 15000).unref();
  process.on('SIGTERM', () => stop(0));
  process.on('SIGINT', () => stop(0));
}

if (process.argv[2] === '--health') health();
else main().catch((err) => { console.error(`GenieACS could not start: ${err.message}`); process.exit(1); });
