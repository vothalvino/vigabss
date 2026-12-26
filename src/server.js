// =============================================================================
// VigaBSS — Server Entry Point
// =============================================================================

require('dotenv').config();

// A standby server runs a small program of its own instead of the application
// (src/standby/server.js). Decided before the application is loaded: loading
// it validates settings and opens connections a standby does not have.
if (process.env.STANDBY_MODE === '1') {
  require('./standby/server').start().catch((err) => {
    // The logger is part of what has not been loaded yet.
    console.error(`Standby server failed to start: ${err.message}`);
    process.exit(1);
  });
  return;
}

const config = require('./config');
const app = require('./app');
const db = require('./config/database');
const scheduler = require('./services/scheduler');
const jobQueue = require('./services/jobQueueService');
const workers = require('./workers');
const updateCheck = require('./services/updateCheck');
const { tunnelServer } = require('./services/firerelayTunnel');
const { standbyLinkServer } = require('./services/standbyLink');
const { wsHub } = require('./services/wsHub');
const snmpTrapReceiver = require('./services/snmpTrapReceiver');
const radiusServer = require('./services/radiusServerService');
const wireguardRuntime = require('./services/wireguardRuntimeService');
const logger = require('./utils/logger');
const { createGracefulShutdown } = require('./utils/gracefulShutdown');
const product = require('./product');

async function start() {
  // Validate critical environment variables before anything else
  config.validateEnv(logger);

  // Verify database connectivity
  try {
    const [rows] = await db.query('SELECT 1 AS connected');
    if (rows[0].connected === 1) {
      logger.info({ host: process.env.DB_HOST || '127.0.0.1', port: process.env.DB_PORT || '3306', db: process.env.DB_NAME || 'vigabss' }, 'Database connected');
    }
  } catch (err) {
    logger.fatal({ err }, 'Database connection failed');
    process.exit(1);
  }

  // Check migration status
  try {
    const fs = require('fs');
    const path = require('path');
    const migrationsDir = path.resolve(__dirname, '../database/migrations');
    const migrationFiles = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();

    const [applied] = await db.query(
      'SELECT COUNT(*) AS count FROM schema_migrations',
    );
    const appliedCount = applied[0].count;
    const totalCount = migrationFiles.length;

    if (appliedCount < totalCount) {
      logger.warn(
        { applied: appliedCount, total: totalCount, pending: totalCount - appliedCount },
        'Pending migrations detected — run `npm run migrate`',
      );
    } else {
      logger.info({ migrations: appliedCount }, 'All migrations applied');
    }
  } catch (migrationErr) {
    // schema_migrations table may not exist yet on fresh installs
    logger.warn({ err: migrationErr }, 'Could not check migration status — run `npm run migrate` first');
  }

  // The CSP's img-src follows the configured map tile server (FE-11).
  require('./utils/mapTileOrigins').startMapTileOriginRefresh();

  // The customer portal's own name: read it, and ask the host for its certificate.
  require('./services/portalDomain').start().catch(() => {});

  // Start the cron scheduler. SCHEDULER_ENABLED=false keeps this process out
  // of cron (e.g. web-only pods); every task still runs once per tick across
  // the processes that do start it (scheduler.runClaimed / BullMQ job ids).
  if (process.env.SCHEDULER_ENABLED === 'false') {
    logger.info('Scheduler disabled on this process (SCHEDULER_ENABLED=false)');
  } else {
    try {
      await scheduler.start();
    } catch (err) {
      logger.warn({ err }, 'Scheduler failed to start');
    }
  }

  // Register BullMQ job workers (no-op when REDIS_URL is unset)
  try {
    workers.registerWorkers();
  } catch (err) {
    logger.warn({ err }, 'Worker registration failed');
  }

  // Batch jobs left pending or running by the last process (TNA-41).
  require('./services/automationService').resumeBatchJobs()
    .catch(err => logger.warn({ err }, 'Could not resume unfinished batch jobs'));

  // CSV imports left queued or running by the last process (migration 522).
  require('./services/importJobService').resumeImportJobs()
    .catch(err => logger.warn({ err }, 'Could not resume unfinished import jobs'));

  // Discovery scans and AP commands left unfinished by the last process (NET-26).
  require('./services/discoveryScanService').resumeDiscoveryScans()
    .catch(err => logger.warn({ err }, 'Could not resume unfinished discovery scans'));
  require('./services/apCommandService').resumeApCommands()
    .catch(err => logger.warn({ err }, 'Could not resume unfinished AP commands'));

  // Populate the update-check cache so the first visit to Settings -> Version is
  // served from memory rather than waiting on api.github.com. Deliberately NOT
  // awaited: boot must not depend on a third party being reachable, and a
  // failure is cached with its own retry window. No-op unless the operator
  // enabled checks.
  try {
    updateCheck.warmCache();
  } catch (err) {
    logger.warn({ err }, 'Update-check warm failed');
  }

  // WhatsApp connection settings saved in the app are laid over the
  // environment values before the first webhook can arrive.
  await require('./services/whatsappSettingsService').initialize();

  // Restore the installation-wide GUI choice. The web/API process remains
  // non-root; an enabled hub delegates kernel operations to the isolated helper.
  try {
    await wireguardRuntime.initialize();
  } catch (err) {
    logger.warn({ err }, 'WireGuard runtime initialization failed; hub remains disabled');
  }

  const server = app.listen(config.port, () => {
    logger.info({ port: config.port, env: config.env, version: product.version }, `${product.displayName} listening`);
  });

  // The proxy in front keeps idle connections to the app for 60 seconds. Node
  // closes an idle connection after 5 by default, so the proxy would send a
  // request down a connection that had just been closed, mark the app as
  // failed and answer 502 for a while. Outlive the proxy's idle time instead.
  server.keepAliveTimeout = 65 * 1000;
  server.headersTimeout = 66 * 1000;

  // Attach the FireRelay WebSocket tunnel to the HTTP server
  try {
    tunnelServer.attach(server);
  } catch (err) {
    logger.warn({ err }, 'FireRelay tunnel failed to attach');
  }

  // Attach the link paired standby servers follow the database through
  try {
    standbyLinkServer.attach(server);
  } catch (err) {
    logger.warn({ err }, 'Standby link failed to attach');
  }

  // Attach the WebSocket hub for real-time browser clients
  try {
    wsHub.attach(server);
  } catch (err) {
    logger.warn({ err }, 'WsHub failed to attach');
  }

  // Who has which address: complete it from the records before it is asked.
  require('./services/addressRegistryService').reconcile()
    .catch(err => logger.warn({ err: err.message }, 'Address register could not be completed; it is tried again when an address is saved'));

  // Start the SNMP trap receiver (UDP listener for unsolicited device alerts)
  try {
    const trapStatus = await snmpTrapReceiver.start();
    if (!trapStatus.ready) {
      logger.warn({ reason: trapStatus.reason }, 'SNMP trap receiver is not ready');
    }
  } catch (err) {
    logger.warn({ err }, 'SNMP trap receiver failed to start');
  }

  // Start the embedded RADIUS server (no-op unless RADIUS_SERVER_ENABLED=true)
  try {
    radiusServer.start();
  } catch (err) {
    logger.warn({ err }, 'Embedded RADIUS server failed to start');
  }

  // ---------------------------------------------------------------------------
  // Graceful shutdown — see utils/gracefulShutdown (OPS-13): WebSocket servers
  // close first, open SSE streams are cut after a drain window, and the force
  // exit stays below the container's 30 s stop_grace_period.
  // ---------------------------------------------------------------------------
  const gracefulShutdown = createGracefulShutdown({
    server,
    socketServers: [tunnelServer, standbyLinkServer, wsHub],
    stopIntake: async () => {
      // Stop UDP acceptance first; the promise drains the receiver's bounded
      // in-flight transaction set before the DB closes.
      const trapDrain = snmpTrapReceiver.stop();
      radiusServer.stop();
      scheduler.stop();
      require('./utils/mapTileOrigins').stopMapTileOriginRefresh();
      require('./services/portalDomain').stop();
      await trapDrain;
      // Let inline scheduled tasks finish before the database closes (ASY-28).
      await scheduler.drain(Math.max(0, parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '25000', 10) - 5000));
    },
    closeQueues: () => Promise.all([jobQueue.close(), require('./services/realtimeBus').close()]),
    closeDb: () => db.close(),
    logger,
    drainMs: parseInt(process.env.SHUTDOWN_DRAIN_MS || '5000', 10),
    timeoutMs: parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '25000', 10),
  });

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}

start().catch(err => {
  logger.fatal({ errorName: err?.name || 'Error' }, 'Failed to start');
  process.exit(1);
});
