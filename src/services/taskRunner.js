// =============================================================================
// VigaBSS 5.0 — Task Runner Service
// =============================================================================
// Polls scheduled_tasks and dispatches them based on cron expressions.
// Provides run/list/enable/disable for the scheduled_tasks admin API.
// =============================================================================

const db = require('../config/database');
const crypto = require('crypto');
const logger = require('../utils/logger').child({ service: 'taskRunner' });
const automationService = require('./automationService');
const tlsMonitorService = require('./tlsMonitorService');
const analyticsService = require('./analyticsService');
const billingService = require('./billingService');
const suspensionService = require('./suspensionService');
const radiusService = require('./radiusService');
const snmpPoller = require('./snmpPoller');
const pollerEngine = require('./pollerEngine');
const snmpTrapReceiver = require('./snmpTrapReceiver');
const messageOutbox = require('./messageOutbox');
const { noteInvoiceRun, noteBillingEmail } = require('../utils/opsMetrics');
const webhookService = require('./webhookService');
const checkoutService = require('./checkoutService');
const alertService = require('./alertService');
const networkHealthAggregator = require('./networkHealthAggregator');
const revenueSummaryAggregator = require('./revenueSummaryAggregator');
const retentionService = require('./retentionService');
const paymentRetryService = require('./paymentRetryService');
const configBackupService = require('./configBackupService');
const drDrillService = require('./drDrillService');
const interactionService = require('./interactionService');
const campaignService = require('./campaignService');
const lateFeeService = require('./lateFeeService');
const paymentReminderService = require('./paymentReminderService');
const paymentPlanService = require('./paymentPlanService');
const rolloverService = require('./rolloverService');
const cpeSessionLogService = require('./cpeSessionLogService');
const speedWindowService = require('./speedWindowService');
const assetService = require('./assetService');
const scheduledReportService = require('./scheduledReportService');
const { forEachActiveOrganization, forEachDatabaseScope, orgScopeFilter } = require('./organizationFanOut');
const emailTemplates = require('../views/emailTemplates');
const { backup: runBackup } = require('../scripts/backup');

// These handlers do not consume an organization id and therefore operate on
// install infrastructure or sweep all tenants. Keep the invariant here, at the
// dispatcher boundary, so it protects cron execution as well as the HTTP Run
// action (including legacy or direct-SQL org-owned rows).
const ORGANIZATION_SCOPED_TASK_NAMES = new Set([
  'network_health_watch',
  'auto_generate_invoices', 'auto_suspend_overdue', 'billing_cycle',
  'radius_sync', 'check_certificate_expiry', 'populate_revenue_summary',
  'populate_network_health_snapshots', 'csd_expiry_monitor', 'alert_evaluation',
  'maintenance_window_expiry', 'process_recurring_charges',
  'retry_failed_charges', 'config_backup_pull', 'follow_up_reminders',
  'dispatch_satisfaction_surveys', 'auto_escalate_tickets', 'apply_late_fees',
  'send_payment_reminders', 'nas_health_check', 'kick_duplicate_sessions',
  'scan_auth_failures', 'sla_breach_check', 'geofence_evaluation',
  'inventory_low_stock_check', 'data_retention_compliance_check',
  'anomaly_detection', 'churn_score_computation', 'remediation_evaluation',
  'ai_support_metrics_rollup', 'rollover_balance_accrue', 'apply_speed_windows',
  'poll_pppoe_events', 'reconcile_gateway_payments', 'poll_cfdi_cancellations',
  'close_stale_sessions', 'check_fup_thresholds', 'fup_threshold_notify',
]);

const PPPoE_EVENT_POLL_TASK = 'poll_pppoe_events';
const lockDatabaseName = db.baseConnectionConfig?.database || process.env.DB_NAME || 'vigabss';
const PPPoE_EVENT_POLL_LOCK = `vigabss:${crypto.createHash('sha256').update(lockDatabaseName).digest('hex').slice(0, 16)}:${PPPoE_EVENT_POLL_TASK}`;

/**
 * Acquire an install-wide MySQL advisory mutex on a session from the lock pool
 * (db.getLockConnection, never a request connection) and retain that session
 * until the collector settles. This serializes inline cron, BullMQ workers,
 * and manual runs without an expiring lease that could overlap a
 * still-running RouterOS operation.
 */
async function runPppoeEventPoll(organizationId) {
  const connection = await db.getLockConnection();
  let acquired = false;
  let discardConnection = false;

  try {
    const [rows] = await connection.query('SELECT GET_LOCK(?, 0) AS acquired', [PPPoE_EVENT_POLL_LOCK]);
    const lockResult = rows[0]?.acquired;
    acquired = Number(lockResult) === 1;
    if (lockResult !== null && lockResult !== undefined && Number(lockResult) === 0) {
      logger.info(
        { taskName: PPPoE_EVENT_POLL_TASK, organizationId },
        'Skipping overlapping PPPoE event collector sweep',
      );
      return { skipped: true, reason: 'already_running' };
    }
    if (!acquired) {
      throw new Error('MySQL could not acquire the PPPoE event collector mutex');
    }

    return await require('./pppoeEventCollector').collectPppoeEvents(organizationId);
  } finally {
    if (acquired) {
      try {
        const [rows] = await connection.query(
          'SELECT RELEASE_LOCK(?) AS released',
          [PPPoE_EVENT_POLL_LOCK],
        );
        if (Number(rows[0]?.released) !== 1) {
          discardConnection = true;
          logger.error(
            { taskName: PPPoE_EVENT_POLL_TASK },
            'MySQL did not confirm release of the PPPoE event collector mutex',
          );
        }
      } catch (err) {
        // Never return a possibly lock-owning session to the pool.
        discardConnection = true;
        logger.error(
          { err: err.message, taskName: PPPoE_EVENT_POLL_TASK },
          'Could not release the PPPoE event collector mutex',
        );
      }
    }

    if (discardConnection) {
      // mysql2 pooled connections provide destroy(); if a test double or future
      // driver does not, leaking this one session is safer than pooling a lock.
      if (typeof connection.destroy === 'function') connection.destroy();
    } else {
      connection.release();
    }
  }
}

/**
 * Get all scheduled tasks, optionally filtered by organization.
 */
async function listTasks(orgId = null) {
  if (orgId) {
    const [rows] = await db.query(
      'SELECT * FROM scheduled_tasks WHERE organization_id = ? OR organization_id IS NULL ORDER BY priority DESC, task_name',
      [orgId],
    );
    return rows;
  }
  const [rows] = await db.query('SELECT * FROM scheduled_tasks ORDER BY priority DESC, task_name');
  return rows;
}

/**
 * Run a single task by name. Dispatches to the appropriate service function.
 */
async function runTask(taskName, organizationId = null) {
  if (organizationId !== null && organizationId !== undefined && !ORGANIZATION_SCOPED_TASK_NAMES.has(taskName)) {
    const err = new Error(`Scheduled task "${taskName}" is not approved for organization-scoped execution`);
    err.code = 'INSTALL_SCOPE_REQUIRED';
    throw err;
  }
  // A task row owned by one organization runs in that organization's
  // database; cron and BullMQ callbacks carry no tenant context, so an
  // isolated organization's own task used to run against the primary (ASY-06).
  if (organizationId !== null && organizationId !== undefined && typeof db.withTenantContext === 'function') {
    return db.withTenantContext(Number(organizationId), () => dispatchTask(taskName, organizationId));
  }
  return dispatchTask(taskName, organizationId);
}

async function dispatchTask(taskName, organizationId) {
  const start = Date.now();
  switch (taskName) {
    case 'auto_generate_invoices':
      return inEveryDatabase(taskName, organizationId, async orgId => failIfInvoicingFailed(await runAutoInvoice(orgId)));
    case 'auto_suspend_overdue':
      return inEveryDatabase(taskName, organizationId, runAutoSuspend);
    case 'billing_cycle':
      return inEveryDatabase(taskName, organizationId, runBillingCycle);
    case 'snmp_poll':
      return inEveryDatabase(taskName, organizationId, () => snmpPoller.poll());
    // §6.1/§6.4: seeded by migration 254; routed through the interval-aware
    // poller so device_polling_configs and adaptive overrides take effect.
    // Migration 402 retimes the row to */1 — pollWithConfig skips devices not
    // yet due, so devices without a config keep the default 300s cadence.
    case 'snmp_discovery_poll':
      return pollerEngine.pollWithConfig();
    // §6.4 Polling Engine (seeded by migration 258 — previously dead: no case,
    // so both ticked forever as silent 'Unknown task' successes)
    case 'snmp_adaptive_poll_check':
      return pollerEngine.adaptivePollCheck();
    case 'poller_performance_snapshot':
      return pollerEngine.recordPerformanceSnapshot();
    // §9.3: seeded by migration 284 as a full-fleet snmp_poll — the generic
    // poller already collects the wireless sector OIDs (migration 279 columns),
    // so a second sweep would only double-poll every device. Migration 402
    // disables the seeded row; this case keeps a manual run honest.
    case 'wireless_ap_sector_poll':
      return { message: 'wireless_ap_sector_poll: redundant with snmp_discovery_poll (the generic poller collects wireless sector OIDs); seeded row disabled by migration 402', deferred: true };
    case 'snmp_trap_receiver_restart':
      await snmpTrapReceiver.stop();
      {
        const status = await snmpTrapReceiver.start();
        if (status?.enabled === false) {
          return { message: 'SNMP trap receiver is disabled by feature flag', disabled: true };
        }
        if (!status?.ready) {
          const err = new Error(`SNMP trap receiver is not ready: ${status?.reason || 'unknown'}`);
          err.code = 'SNMP_TRAP_RECEIVER_NOT_READY';
          throw err;
        }
      }
      return { message: 'SNMP trap receiver restarted' };
    // §6.1: task_name seeded by migration 254 — (re)starts the UDP trap listener
    case 'snmp_trap_receiver':
      await snmpTrapReceiver.stop();
      {
        const status = await snmpTrapReceiver.start();
        if (status?.enabled === false) {
          return { message: 'SNMP trap receiver is disabled by feature flag', disabled: true };
        }
        if (!status?.ready) {
          const err = new Error(`SNMP trap receiver is not ready: ${status?.reason || 'unknown'}`);
          err.code = 'SNMP_TRAP_RECEIVER_NOT_READY';
          throw err;
        }
      }
      return { message: 'SNMP trap receiver started' };
    case 'message_outbox':
      return require('./messageOutbox').processQueue(organizationId);
    case 'webhook_delivery':
    case 'webhook_retry':
      return Promise.all([
        webhookService.processRetries(organizationId),
        require('./trapForwardingService').processRetries(),
      ]).then(([webhooks, trapForwarding]) => ({
        webhooks,
        trap_forwarding: trapForwarding,
      }));
    case 'radius_sync':
      return inEveryDatabase(taskName, organizationId, orgId => Promise.all([
        radiusService.syncAllAccounts(orgId),
        radiusService.syncFreeradiusTables(orgId),
      ]).then(([accounts, tables]) => ({ ...accounts, freeradius: tables })));
    case 'check_certificate_expiry':
      return inEveryDatabase(taskName, organizationId, orgId => radiusService.checkCertificateExpiry(orgId));
    // Both of these used to return the string "populated by MySQL scheduled
    // event" for an event that was never written, so they reported SUCCESS
    // nightly while doing nothing — and the pages they feed had been empty
    // since the tables were created. Returning a message counts as success, so
    // the scheduled-tasks page showed a healthy green job feeding a blank page,
    // which is the "stub whose UI fakes success" class CLAUDE.md calls out.
    case 'populate_revenue_summary':
      // null organizationId fans out across every active organisation — the
      // seeded task (migration 123) carries NULL, meaning the whole install.
      return perOrganization(taskName, organizationId, orgId => revenueSummaryAggregator.populate(orgId));
    case 'populate_network_health_snapshots':
      return inEveryDatabase(taskName, organizationId, orgId => networkHealthAggregator.aggregateDay(orgId));
    case 'tls_expiry_monitor':
      // The server's own TLS certificate — the one customers actually hit.
      // check_certificate_expiry covers subscriber_certificates (RADIUS) and
      // csd_expiry_monitor covers csd_certificates (SAT); neither covered this.
      return tlsMonitorService.checkTlsExpiry(organizationId);
    case 'standby_watch':
      // Tells the install operator when a standby server stops being a usable
      // copy (migration 047). Whole installation, so no organization.
      return require('./standbyWatch').check();
    case 'test_window_expiry':
      // Close expired install test windows (migration 448). Global sweep.
      return require('./testWindowService').sweep();
    case 'billing_followup_dispatcher':
      // Billing follow-up N days after a service order completes; N per org
      // via the billing_followup_days setting (migration 445). Global sweep.
      return require('./billingFollowupService').dispatch();
    case 'csd_expiry_monitor':
      return inEveryDatabase(taskName, organizationId, runCsdExpiryCheck);
    case 'alert_evaluation':
      return runAlertEvaluation(organizationId);
    // Migration 400: closes out maintenance_windows past their ends_at. Seeded
    // org-wide (organization_id NULL), so organizationId is normally null and
    // every org is swept in one pass — expireMaintenanceWindows() itself
    // makes the org filter optional, same shape as handleSlaBreachCheck below.
    case 'maintenance_window_expiry':
      return inEveryDatabase(taskName, organizationId, orgId => alertService.expireMaintenanceWindows(orgId));
    case 'process_recurring_charges':
      return inEveryDatabase(taskName, organizationId, orgId => checkoutService.processRecurringCharges(orgId));
    case 'retry_failed_charges':
      return inEveryDatabase(taskName, organizationId, orgId => paymentRetryService.processPendingRetries(orgId));
    // Migration 472: retry path for gateway captures that never became a
    // payment (failed reconcile / missed webhook). Seeded install-wide; with no
    // org it fans out over every active org, isolated tenants included.
    case 'reconcile_gateway_payments':
      return require('./paymentGatewayService').reconcileOutstandingTransactions(organizationId);
    // Migration 476: resolve CFDI cancellations still waiting on SAT
    // (receptor acceptance / 72-hour plazo) — CFD-01.
    case 'poll_cfdi_cancellations':
      return perOrganization(taskName, organizationId, orgId => require('./cfdiService').pollPendingCancellations(orgId));
    // Migration 485: fail CPE tasks dispatched and never answered (NET-19).
    case 'reap_stuck_cpe_tasks':
      return perOrganization(taskName, organizationId, orgId => require('./acsService').reapStuckTasks(orgId));
    case 'data_retention':
      return retentionService.runGeneral();
    case 'database_backup':
      return runBackup();
    case 'config_backup_pull':
      // Every database, isolated tenants included (NET-15).
      return inEveryDatabase(taskName, organizationId, orgId => configBackupService.runNightlyBackups(orgId));
    case 'quarterly_dr_drill':
      return drDrillService.runDrill();
    case 'follow_up_reminders':
      return inEveryDatabase(taskName, organizationId, orgId => interactionService.processDueReminders(orgId));
    case 'dispatch_satisfaction_surveys':
      return inEveryDatabase(taskName, organizationId, orgId => interactionService.dispatchTicketSurveys(orgId));
    case 'auto_escalate_tickets':
      return inEveryDatabase(taskName, organizationId, orgId => interactionService.autoEscalateTickets(orgId));
    case 'campaign_send':
      return campaignService.processQueue(organizationId);
    // ASY-02: these handlers bind `organization_id = ?`, so the seeded
    // install-wide row (organization_id NULL) matched nothing and reported
    // success. With no org they now run once per active organization.
    case 'apply_late_fees':
      return perOrganization(taskName, organizationId, orgId => lateFeeService.applyLateFees(orgId));
    case 'send_payment_reminders':
      return perOrganization(taskName, organizationId, orgId => paymentReminderService.sendPaymentReminders(orgId));
    case 'purge_radius_accounting': {
      const radiusAccountingService = require('./radiusAccountingService');
      return radiusAccountingService.purgeRadiusAccounting();
    }
    case 'close_stale_sessions': {
      const radiusAccountingService = require('./radiusAccountingService');
      return perOrganization(taskName, organizationId,
        orgId => radiusAccountingService.closeStaleSessions(orgId));
    }
    case 'nas_health_check': {
      const nasHealthService = require('./nasHealthService');
      return inEveryDatabase(taskName, organizationId, orgId => nasHealthService.runHealthChecks(orgId));
    }
    case 'refresh_voip_ranges': {
      const voipRangesService = require('./voipRangesService');
      return voipRangesService.refreshAllNas(organizationId);
    }
    case 'kick_duplicate_sessions':
      return inEveryDatabase(taskName, organizationId, orgId => radiusService.kickDuplicateSessions(orgId));
    case 'check_pool_utilization': {
      const poolUtilizationService = require('./poolUtilizationService');
      // The same task keeps the register of who has which address complete.
      await require('./addressRegistryService').reconcile()
        .catch(err => logger.warn({ err: err.message }, 'Address register could not be checked'));
      return poolUtilizationService.checkAllPoolUtilization();
    }
    case 'scan_auth_failures': {
      const pppoeDiagnosticsService = require('./pppoeDiagnosticsService');
      return pppoeDiagnosticsService.scanAuthFailures(organizationId);
    }
    case 'poll_pppoe_events':
      return runPppoeEventPoll(organizationId);
    case 'sla_breach_check':
      return inEveryDatabase(taskName, organizationId, handleSlaBreachCheck);
    case 'geofence_evaluation': {
      const geoFenceService = require('./geoFenceService');
      return perOrganization(taskName, organizationId, orgId => geoFenceService.evaluateAll(orgId));
    }
    case 'inventory_low_stock_check':
      return inEveryDatabase(taskName, organizationId, orgId => handleInventoryLowStockCheck(orgId));
    case 'generate_scheduled_reports':
      return inEveryDatabase(taskName, organizationId, () => scheduledReportService.processScheduledReports());
    case 'data_retention_compliance_check':
      return inEveryDatabase(taskName, organizationId, orgId => handleDataRetentionComplianceCheck(orgId));
    // §18 Automation & Scripting tasks
    case 'anomaly_detection':
      return perOrganization(taskName, organizationId, orgId => analyticsService.detectAnomalies(orgId));
    case 'churn_score_computation':
      return perOrganization(taskName, organizationId, orgId => analyticsService.computeChurnScores(orgId));
    case 'remediation_evaluation':
      return perOrganization(taskName, organizationId, orgId => automationService.evaluateRemediationRules(orgId));
    // §21 AI Customer Support tasks
    case 'ai_support_metrics_rollup': {
      // With no org it used to INSERT a NULL organization_id and fail nightly.
      const aiSupportMetricsService = require('./aiSupportMetricsService');
      return perOrganization(taskName, organizationId, orgId => aiSupportMetricsService.rollupMetrics(orgId));
    }
    // §7.1/§7.2 FTTH OLT/ONU tasks (seeded by migration 269)
    //
    // ftth_olt_chassis_poll: OLT devices are SNMP-enabled; the generic snmpPoller.poll()
    // already polls all devices with snmp_enabled=1 and stores chassis metrics
    // (cpu_usage, memory_usage, temperature_c, fan_speed_rpm, etc.) into snmp_metrics.
    // Delegating to snmpPoller.poll() is the correct real behavior here.
    case 'ftth_olt_chassis_poll':
      return snmpPoller.poll();
    // ftth_olt_port_metrics_poll: intended to poll SNMP per-port metrics and update
    // olt_ports records. The generic snmpPoller stores to snmp_metrics (not olt_ports),
    // so this requires a dedicated handler that maps port-index OIDs to olt_ports rows.
    // DEFERRED: needs src/services/ftth/oltPortMetricsPollHandler.js.
    case 'ftth_olt_port_metrics_poll':
      logger.warn({ taskName }, 'ftth_olt_port_metrics_poll is not yet implemented; dedicated oltPortMetricsPollHandler needed to map per-port SNMP OIDs to olt_ports rows');
      return { message: 'ftth_olt_port_metrics_poll: handler not yet implemented', deferred: true };
    // ftth_onu_discovery: scans OLT for newly connected ONUs via TL1/NETCONF/CLI.
    // Live device I/O is intentionally stubbed in ftthService (see ftthService.js header).
    // DEFERRED: needs vendor driver + OLT CLI integration.
    case 'ftth_onu_discovery':
      logger.warn({ taskName }, 'ftth_onu_discovery is not yet implemented; requires vendor OLT CLI/TL1/NETCONF driver integration');
      return { message: 'ftth_onu_discovery: handler not yet implemented', deferred: true };
    // ftth_onu_optical_poll: polls per-ONU optical diagnostics (Tx/Rx power, temp,
    // voltage, bias current) and inserts into onu_optical_metrics. The generic
    // snmpPoller writes to snmp_metrics, not onu_optical_metrics, so a dedicated
    // handler is needed to map SNMP varbinds to the onu_optical_metrics schema.
    // DEFERRED: needs src/services/ftth/onuOpticalPollHandler.js.
    // Judges the network tree and keeps incidents for technicians. Seeded
    // install-wide, so it enters each organization in turn.
    case 'network_health_watch':
      return perOrganization(taskName, organizationId, orgId => require('./networkIncidentService').watch(orgId));
    case 'ftth_onu_optical_poll':
      // Each OLT with SNMP enabled: ONU state, distance and signal, remembered
      // per PON port (olt_onu_readings) for the fibre check.
      return require('./olt/oltSnmpPollService').pollAll(organizationId);
    // ftth_onu_firmware_job_processor: picks up pending onu_firmware_jobs and executes
    // via OLT vendor CLI (explicitly stubbed in ftthService.js). A real implementation
    // requires src/services/ftth/drivers/<vendor>Driver.js.
    // DEFERRED: needs vendor driver implementation.
    case 'ftth_onu_firmware_job_processor':
      logger.warn({ taskName }, 'ftth_onu_firmware_job_processor is not yet implemented; requires vendor OLT CLI driver to dispatch pending onu_firmware_jobs');
      return { message: 'ftth_onu_firmware_job_processor: handler not yet implemented', deferred: true };
    // ftth_onu_optical_metrics_cleanup: deletes onu_optical_metrics rows older than
    // 90 days in batches. Pure DB operation — safe to implement directly.
    case 'ftth_onu_optical_metrics_cleanup':
      return runFtthOpticalMetricsCleanup();
    // -------------------------------------------------------------------------
    // Migration-seeded tasks that previously had NO case here and ticked
    // forever as silent 'Unknown task' successes (markTaskRun always writes
    // last_status='success'). Wired where a real implementation exists;
    // explicit deferred stubs otherwise so the gap shows in code and logs.
    // -------------------------------------------------------------------------
    // Seeded by migration 211: flips past-due pending installments to overdue.
    case 'check_installments_due':
      return paymentPlanService.checkInstallmentsDue();
    // Seeded by migration 290 (monthly): accrues unused data-cap GB into
    // rollover balances; org-optional (NULL sweeps all orgs).
    case 'rollover_balance_accrue':
      return inEveryDatabase(taskName, organizationId, orgId => rolloverService.accrueRollover(orgId));
    // Seeded by migration 277: hard-deletes cpe_session_logs older than 90 days.
    case 'cpe_session_log_cleanup':
      return cpeSessionLogService.cleanupOldLogs();
    // apply_speed_windows (migration 201, §10.2): wired for real — the CoA
    // now carries vendor rate-limit attributes, fires only on window
    // TRANSITIONS (radgroupreply is the persisted applied state), and
    // restores plan speeds when a window ends. See speedWindowService.
    case 'apply_speed_windows':
      return inEveryDatabase(taskName, organizationId, orgId => speedWindowService.applySpeedWindows(orgId));
    // check_fup_thresholds (migration 290, enabled by 519): throttles each
    // contract over its plan's FUP threshold once per month and restores the
    // plan rate when the month ends or a data pack lifts it (ASY-36).
    case 'check_fup_thresholds':
      return perOrganization(taskName, organizationId, orgId => require('./fupService').checkFupThresholds(orgId));
    // fup_threshold_notify (migration 290, enabled by 519): the 80/90/100%
    // notices, for every organization when the row is install-wide.
    case 'fup_threshold_notify':
      return perOrganization(taskName, organizationId, orgId => require('./fupNotificationService').checkAndNotifyThresholds(orgId));
    // convert_expired_trials was removed by migration 519: invoices price the
    // trial window themselves (billingService.isContractInTrial).
    // subscriber_speed_test_run (migration 293): no implementation exists.
    case 'subscriber_speed_test_run':
      logger.warn({ taskName }, 'subscriber_speed_test_run is not yet implemented');
      return { message: 'subscriber_speed_test_run: handler not yet implemented', deferred: true };
    // cpe_cwmp_task_processor / cpe_firmware_campaign_processor (migration 276):
    // seeded against handler paths (services/acs/*) that were never built; CWMP
    // tasks actually dispatch inside the CPE-initiated ACS session
    // (cwmpSessionService), so a standalone batch processor needs its own design.
    case 'cpe_cwmp_task_processor':
      logger.warn({ taskName }, 'cpe_cwmp_task_processor is not yet implemented; CWMP tasks dispatch inside CPE-initiated ACS sessions');
      return { message: 'cpe_cwmp_task_processor: handler not yet implemented', deferred: true };
    case 'cpe_firmware_campaign_processor':
      logger.warn({ taskName }, 'cpe_firmware_campaign_processor is not yet implemented');
      return { message: 'cpe_firmware_campaign_processor: handler not yet implemented', deferred: true };
    default:
      return { message: `Unknown task: ${taskName}`, elapsed_ms: Date.now() - start };
  }
}

/**
 * Auto-generate invoices for all active contracts with pending billing periods.
 * Sends an invoice notification email to the client after each successful generation.
 */
async function runAutoInvoice(organizationId) {
  const { sql: orgFilter, params } = orgScopeFilter('c.organization_id', organizationId);

  const [contracts] = await db.query(
    `SELECT c.*, p.name AS plan_name, p.price AS plan_price, p.currency AS plan_currency
     FROM contracts c
     JOIN plans p ON p.id = c.plan_id
     -- Never bill an archived client or a deleted contract (DAL-03).
     JOIN clients cl ON cl.id = c.client_id AND cl.deleted_at IS NULL
     WHERE c.status = 'active' AND c.deleted_at IS NULL ${orgFilter}`,
    params,
  );

  let generated = 0;
  let emailed = 0;
  let emailFailed = 0;
  let failed = 0;
  let stamped = 0;
  let stampFailed = 0;
  const errors = [];
  for (const contract of contracts) {
    try {
      const period = await billingService.generateBillingPeriod(contract);
      if (!period) continue;
      // generateBillingPeriod may pre-create the NEXT (future) window. Only invoice
      // a pending period once its scheduled billing day has actually arrived —
      // otherwise next cycle's invoice is generated way ahead of time.
      const periodDue = period.scheduled_at ? new Date(period.scheduled_at) <= new Date() : true;
      if (period.status === 'pending' && periodDue) {
        const plan = { name: contract.plan_name, price: contract.plan_price, currency: contract.plan_currency };
        const invoice = await billingService.generateInvoice(period, contract, plan, contract.organization_id);
        generated++;
        noteInvoiceRun('generated');

        // The client's credit (payments made ahead) pays it now, before it is
        // emailed or stamped: a covered invoice is stamped PUE (no REP).
        await require('./clientCreditService').applyCreditQuietly({ orgId: contract.organization_id, clientId: invoice.client_id });

        // Send invoice notification email to client
        try {
          const [clientRows] = await db.query(
            `SELECT cl.name, cl.email, o.name AS org_name
             FROM clients cl
             JOIN organizations o ON o.id = cl.organization_id
             WHERE cl.id = ?`,
            [contract.client_id],
          );
          const [itemRows] = await db.query(
            'SELECT description, amount FROM invoice_items WHERE invoice_id = ?',
            [invoice.id],
          );
          const client = clientRows[0];
          if (client && client.email) {
            const { subject, html } = emailTemplates.invoiceEmail({
              clientName: client.name,
              orgName: client.org_name,
              invoiceNumber: invoice.invoice_number,
              total: invoice.total,
              currency: invoice.currency,
              dueDate: invoice.due_date ? new Date(invoice.due_date).toISOString().slice(0, 10) : '',
              items: itemRows,
            });
            // Outbox (ASY-33): delivered and retried by message_outbox, one
            // per invoice; billing_emails_total{result} is counted when the
            // message is delivered or gives up (outboxOutcomeHandlers).
            const queued = await messageOutbox.queueEmail({
              organizationId: contract.organization_id,
              clientId: contract.client_id,
              messageClass: 'transactional',
              to: client.email,
              subject,
              html,
              sourceType: 'invoice_email',
              sourceId: invoice.id,
              dedupeKey: `invoice_email:${contract.organization_id}:${invoice.id}`,
            });
            if (!queued.queued) throw new Error(`Invoice email blocked (${queued.code || 'not queued'})`);
            emailed++;
          }
        } catch (emailErr) {
          // Email failure must not block the billing cycle, but it is counted.
          emailFailed++;
          noteBillingEmail('invoice', 'failed');
          logger.warn({ err: emailErr, contractId: contract.id, invoiceId: invoice.id }, 'Invoice email not sent');
        }

        // Opt-in CFDI stamping (BIL-33). A failure is counted, not thrown:
        // the invoice stands and can be stamped from its page.
        const stamp = await require('./invoiceCfdiService').autoStampInvoice(invoice.id, contract.organization_id);
        if (stamp.attempted && stamp.stamped) stamped++;
        else if (stamp.attempted && !stamp.already) stampFailed++;
      }
    } catch (err) {
      // One contract must not stop the run, but a failure must not vanish
      // either: it is logged, counted and returned, and the task is marked
      // failed (failIfInvoicingFailed). An already-invoiced period is not an
      // error — generateInvoice returns the existing invoice for it.
      failed++;
      noteInvoiceRun('failed');
      if (errors.length < 50) errors.push({ contract_id: contract.id, error: err.message });
      logger.error({ err, contractId: contract.id, organizationId: contract.organization_id }, 'Scheduled invoice generation failed for contract');
    }
  }

  return {
    invoices_generated: generated,
    emails_sent: emailed,
    emails_failed: emailFailed,
    contracts_checked: contracts.length,
    contracts_failed: failed,
    cfdi_stamped: stamped,
    cfdi_stamp_failed: stampFailed,
    errors,
  };
}

function failIfInvoicingFailed(result) {
  if (!result.contracts_failed) return result;
  const err = new Error(`Invoice generation failed for ${result.contracts_failed} of ${result.contracts_checked} contract(s)`);
  err.result = result;
  err.failures = result.errors;
  throw err;
}

/**
 * Send advance suspension warning emails for rules that have notify_before_days set.
 * Finds contracts that are approaching the suspension threshold and have not yet been suspended.
 */
async function runSuspensionWarnings(organizationId) {
  let sql = `SELECT sr.*, o.id AS org_id
             FROM suspension_rules sr
             JOIN organizations o ON o.id = sr.organization_id
             WHERE sr.notify_before_days IS NOT NULL
               AND sr.notify_before_days > 0
               AND sr.is_active = TRUE
               AND sr.deleted_at IS NULL
               AND o.status = 'active'`;
  const params = [];

  if (organizationId) {
    sql += ' AND sr.organization_id = ?';
    params.push(organizationId);
  }

  const [rules] = await db.query(sql, params);

  let warnings_sent = 0;
  // One warning per contract per run, and one ever per contract, invoice and
  // rule: suspension_warning_logs is claimed before sending, so this function
  // running from both billing_cycle and auto_suspend_overdue, and again every
  // day of the window, no longer re-sends it (ASY-19).
  const warnedThisRun = new Set();
  for (const rule of rules) {
    if (!suspensionService.ENFORCED_RULE_ACTIONS.includes(rule.action)) continue;
    // Contracts approaching suspension: overdue, within notify_before_days of
    // the day the rule acts (days_past_due + grace), and in the rule's plans.
    const warningEnd = suspensionService.ruleThresholdDays(rule);
    const warningStart = Math.max(0, warningEnd - rule.notify_before_days);

    const contracts = (await suspensionService.findOverdueContracts(rule.org_id, {
      minDays: warningStart,
      maxDays: warningEnd,
      planIds: suspensionService.rulePlanIds(rule),
    })).map(c => ({ ...c, contract_id: c.id }));

    for (const contract of contracts) {
      if (warnedThisRun.has(contract.contract_id)) continue;
      let claimed = false;
      try {
        const [clientRows] = await db.query(
          `SELECT cl.id, cl.name, cl.email, cl.phone, o.name AS org_name
           FROM clients cl
           JOIN organizations o ON o.id = cl.organization_id
           WHERE cl.id = ?`,
          [contract.client_id],
        );
        const client = clientRows[0];
        if (client && client.email) {
          const [claim] = await db.query(
            `INSERT IGNORE INTO suspension_warning_logs (organization_id, contract_id, invoice_id, rule_id)
             VALUES (?, ?, ?, ?)`,
            [contract.organization_id, contract.contract_id, contract.invoice_id, rule.id],
          );
          if (!claim || claim.affectedRows !== 1) continue;
          claimed = true;
          warnedThisRun.add(contract.contract_id);
          const { subject, html } = emailTemplates.suspensionWarningEmail({
            clientName: client.name,
            orgName: client.org_name,
            daysOverdue: contract.days_overdue,
            invoiceNumber: contract.invoice_number,
            total: contract.total,
            currency: contract.currency,
            dueDate: contract.due_date ? new Date(contract.due_date).toISOString().slice(0, 10) : '',
          });
          const queued = await messageOutbox.queueEmail({
            organizationId: contract.organization_id,
            clientId: contract.client_id,
            messageClass: 'transactional',
            to: client.email,
            subject,
            html,
            sourceType: 'suspension_warning',
            sourceId: contract.contract_id,
            dedupeKey: `suspension_warning:${contract.organization_id}:${contract.contract_id}:${contract.invoice_id}:${rule.id}`,
          });
          if (!queued.queued) throw new Error(`Suspension warning blocked (${queued.code || 'not queued'})`);
          warnings_sent++;
          // The email is queued; the suspension.warning hook adds the SMS (ASY-08).
          await require('./businessEvents').emitSuspensionWarning(contract.organization_id, {
            contract,
            client,
            invoice: {
              id: contract.invoice_id, client_id: contract.client_id, invoice_number: contract.invoice_number,
              total: contract.total, currency: contract.currency, due_date: contract.due_date,
            },
            daysOverdue: contract.days_overdue,
          });
        }
      } catch (err) {
        // Email failure must not block the suspension cycle. Release the claim
        // so the next run retries this warning.
        noteBillingEmail('suspension_warning', 'failed');
        logger.warn({ err, contractId: contract.contract_id, ruleId: rule.id }, 'Suspension warning not sent');
        if (claimed) {
          warnedThisRun.delete(contract.contract_id);
          await db.query(
            'DELETE FROM suspension_warning_logs WHERE contract_id = ? AND invoice_id = ? AND rule_id = ?',
            [contract.contract_id, contract.invoice_id, rule.id],
          ).catch(() => {});
        }
      }
    }
  }

  return { warnings_sent };
}

/**
 * Auto-suspend overdue contracts per organization rules.
 * Sends a post-suspension notification email to the client after suspending.
 */
async function runAutoSuspend(organizationId) {
  const scope = orgScopeFilter('id', organizationId);
  const sql = `SELECT id FROM organizations WHERE status = 'active'${scope.sql}`;
  const params = scope.params;

  const [orgs] = await db.query(sql, params);

  let suspended = 0;
  for (const org of orgs) {
    // Credit first: nobody holding credit is suspended for an invoice it covers.
    try {
      await require('./clientCreditService').sweepOrg(org.id);
    } catch (err) {
      logger.error({ err, orgId: org.id }, 'Client credit sweep failed');
    }
    // Credit still held after that is money paid ahead that no hook invoiced
    // (an online payment, an invoice voided after it was paid): invoice the
    // coming months with it.
    try {
      await require('./billAheadService').sweepOrg(org.id);
    } catch (err) {
      logger.error({ err, orgId: org.id }, 'Bill-ahead sweep failed');
    }
    const results = await suspensionService.evaluateRules(org.id);
    for (const { rule, contract } of results) {
      if (rule.action === 'soft_suspend') {
        const outcome = await suspensionService.softSuspendContract(
          contract.id, rule.id, null, contract.invoice_id,
          rule.soft_suspend_download_kbps || 128,
          rule.soft_suspend_upload_kbps || 128,
        );
        if (!outcome?.skipped) suspended++;
        continue;
      }
      if (rule.action === 'walled_garden') {
        const outcome = await radiusService.walledGardenSuspendContract(
          contract.id, rule.id, null, contract.invoice_id,
        );
        if (!outcome?.skipped) suspended++;
        continue;
      }
      if (rule.action === 'auto_suspend') {
        const outcome = await suspensionService.suspendContract(
          contract.id, rule.id, null, contract.invoice_id,
        );
        if (outcome?.skipped) continue;
        suspended++;

        // Send post-suspension notification email
        try {
          const [clientRows] = await db.query(
            `SELECT cl.name, cl.email, o.name AS org_name
             FROM clients cl
             JOIN organizations o ON o.id = cl.organization_id
             WHERE cl.id = ?`,
            [contract.client_id],
          );
          const client = clientRows[0];
          if (client && client.email) {
            const { subject, html } = emailTemplates.serviceSuspendedEmail({
              clientName: client.name,
              orgName: client.org_name,
              contractId: contract.id,
              total: contract.total,
              currency: contract.currency,
            });
            const queued = await messageOutbox.queueEmail({
              organizationId: org.id,
              clientId: contract.client_id,
              messageClass: 'transactional',
              to: client.email,
              subject,
              html,
              sourceType: 'suspension_notice',
              sourceId: contract.id,
            });
            if (!queued.queued) throw new Error(`Suspension notice blocked (${queued.code || 'not queued'})`);
          }
        } catch (emailErr) {
          // Email failure must not block the suspension cycle, but it is counted.
          noteBillingEmail('suspension_notice', 'failed');
          logger.warn({ err: emailErr, contractId: contract.id }, 'Suspension notice email not sent');
        }
      }
    }
  }

  // Send advance warnings for contracts approaching suspension
  const { warnings_sent } = await runSuspensionWarnings(organizationId);

  return { contracts_suspended: suspended, warnings_sent };
}

/**
 * Evaluate alert rules in their owning database scope.
 *
 * The seeded alert_evaluation task is install-wide (`organization_id = NULL`).
 * A NULL predicate against alert_rules matches nothing, so the cron used to
 * report success every five minutes without evaluating a single rule. Global
 * execution now discovers active organizations on the primary database,
 * excludes isolated tenants from primary reads, and enters each isolated
 * tenant's database context explicitly. One failed tenant does not prevent the
 * remaining organizations from being checked.
 */
// Install-wide handlers that already cover every organization of one
// database with organizationId null: run them in every database scope (the
// primary, then each isolated organization's database). A task row owned by
// one organization runs only for it (runTask has entered its database).
function inEveryDatabase(taskName, organizationId, handler) {
  if (organizationId !== null && organizationId !== undefined) return handler(Number(organizationId));
  return forEachDatabaseScope(taskName, handler);
}

// Run an org-bound handler for one organization, or for every active one when
// the task row is install-wide (organizationId null).
function perOrganization(taskName, organizationId, handler) {
  if (organizationId !== null && organizationId !== undefined) return handler(Number(organizationId));
  return forEachActiveOrganization(taskName, handler);
}

async function runAlertEvaluation(organizationId = null) {
  const withPrimary = callback => (
    typeof db.withPrimaryContext === 'function' ? db.withPrimaryContext(callback) : callback()
  );
  const withTenant = (orgId, callback) => (
    typeof db.withTenantContext === 'function' ? db.withTenantContext(orgId, callback) : callback()
  );

  // Evaluate, then climb the escalation chains of alerts still unacknowledged
  // (TNA-40).
  const evaluateAndEscalate = async (orgId) => {
    const result = await alertService.evaluateAlerts(orgId);
    return { ...result, escalated: await alertService.advanceEscalations(orgId) };
  };

  if (organizationId !== null && organizationId !== undefined) {
    return withTenant(Number(organizationId), () => evaluateAndEscalate(Number(organizationId)));
  }

  const [organizations] = await withPrimary(() => db.query(
    `SELECT o.id,
            CASE WHEN odc.isolation_mode = 'isolated' THEN 'isolated' ELSE 'shared' END AS database_scope
       FROM organizations o
       LEFT JOIN organization_database_configs odc ON odc.organization_id = o.id
      WHERE o.status = 'active' AND o.deleted_at IS NULL
      ORDER BY o.id`,
  ));

  const summary = {
    organizations_total: organizations.length,
    organizations_succeeded: 0,
    organizations_failed: 0,
    evaluated: 0,
    triggered: 0,
    suppressed: 0,
    escalated: 0,
    alerts: [],
    failures: [],
  };

  for (const organization of organizations) {
    const orgId = Number(organization.id);
    try {
      const evaluate = () => evaluateAndEscalate(orgId);
      const result = organization.database_scope === 'isolated'
        ? await withTenant(orgId, evaluate)
        : await withPrimary(evaluate);
      summary.organizations_succeeded += 1;
      summary.evaluated += Number(result?.evaluated || 0);
      summary.triggered += Number(result?.triggered || 0);
      summary.suppressed += Number(result?.suppressed || 0);
      summary.escalated += Number(result?.escalated || 0);
      if (Array.isArray(result?.alerts)) {
        summary.alerts.push(...result.alerts.map(alert => ({ organization_id: orgId, ...alert })));
      }
    } catch (err) {
      summary.organizations_failed += 1;
      summary.failures.push({ organization_id: orgId, error: err.message });
      logger.warn({ err, organizationId: orgId }, 'Alert evaluation failed for organization; continuing');
    }
  }

  if (summary.organizations_total > 0 && summary.organizations_succeeded === 0) {
    const err = new Error('Alert evaluation failed for every active organization');
    err.failures = summary.failures;
    throw err;
  }

  return summary;
}

/**
 * Full billing cycle orchestrator: generate invoices → email → suspend overdue.
 * Intended to be run as a single scheduled task that drives the full revenue engine.
 */
async function runBillingCycle(organizationId) {
  const invoiceResult = await runAutoInvoice(organizationId);
  // Suspension still runs when some invoices failed; the cycle is then
  // reported as failed with both results.
  const suspendResult = await runAutoSuspend(organizationId);

  return failIfInvoicingFailed({
    invoices_generated: invoiceResult.invoices_generated,
    emails_sent: invoiceResult.emails_sent,
    emails_failed: invoiceResult.emails_failed,
    contracts_checked: invoiceResult.contracts_checked,
    contracts_failed: invoiceResult.contracts_failed,
    cfdi_stamped: invoiceResult.cfdi_stamped,
    cfdi_stamp_failed: invoiceResult.cfdi_stamp_failed,
    errors: invoiceResult.errors,
    contracts_suspended: suspendResult.contracts_suspended,
    warnings_sent: suspendResult.warnings_sent,
  });
}

/**
 * CSD lifecycle monitor. A CSD expires after 4 years with no extension — the
 * replacement must be requested from SAT (CertiSAT) and uploaded BEFORE the
 * old one lapses, or stamping stops. This used to only return a count into
 * the task log (monitoring with no alerting); it now:
 *   - bells + emails the org's admins/managers at the 60/30/7-day thresholds
 *     (once per certificate per threshold — deduped via the notification rows)
 *   - flips lapsed certificates to status='expired' (and notifies once more)
 */
async function runCsdExpiryCheck(organizationId) {
  const { sql: orgFilter, params } = orgScopeFilter('organization_id', organizationId);

  // Lapsed first. Only the IN-USE certificate earns the "stamping stopped"
  // error alert — a superseded (is_active=0) cert quietly lapsing is routine
  // renewal hygiene, and alarming every admin about it was a false alarm
  // (review-confirmed). Both flips also clear is_active so an expired cert
  // can never keep holding the active slot.
  const [lapsed] = await db.query(
    `SELECT * FROM csd_certificates
      WHERE status = 'active' AND valid_to <= NOW() AND deleted_at IS NULL ${orgFilter}`,
    params,
  );
  for (const cert of lapsed) {
    await db.query("UPDATE csd_certificates SET status = 'expired', is_active = 0 WHERE id = ?", [cert.id]);
    if (cert.is_active) await notifyCsdExpiry(cert, 0);
  }

  const [expiring] = await db.query(
    `SELECT * FROM csd_certificates
      WHERE status = 'active' AND is_active = 1 AND deleted_at IS NULL
        AND valid_to > NOW() AND valid_to <= DATE_ADD(NOW(), INTERVAL 60 DAY)
        ${orgFilter}`,
    params,
  );
  let notified = 0;
  for (const cert of expiring) {
    const daysLeft = Math.ceil((new Date(cert.valid_to).getTime() - Date.now()) / 86400000);
    const threshold = [7, 30, 60].find(t => daysLeft <= t);
    if (threshold === undefined) continue;
    if (await notifyCsdExpiry(cert, threshold, daysLeft)) notified += 1;
  }

  return {
    expiring_certificates: expiring.length,
    expired_marked: lapsed.length,
    notifications_sent: notified,
    certificates: expiring.map(c => ({ id: c.id, rfc: c.rfc, valid_to: c.valid_to })),
  };
}

// One bell+email per (certificate, threshold) — the threshold is baked into
// the notification title, and an existing row with that title suppresses the
// repeat on every later daily run inside the same window.
async function notifyCsdExpiry(cert, threshold, daysLeft = 0) {
  const Notification = require('../models/Notification');
  const User = require('../models/User');
  const validTo = new Date(cert.valid_to).toISOString().slice(0, 10);
  const title = threshold === 0
    ? `CSD EXPIRADO — ${cert.rfc} (${cert.certificate_number})`
    : `CSD expira en ≤${threshold} días — ${cert.rfc} (${cert.certificate_number})`;

  const [dup] = await db.query(
    "SELECT id FROM notifications WHERE entity_type = 'csd_certificates' AND entity_id = ? AND title = ? LIMIT 1",
    [cert.id, title],
  );
  if (dup[0]) return false;

  const body = threshold === 0
    ? `El Certificado de Sello Digital venció el ${validTo}. El timbrado está detenido hasta activar su reemplazo. `
      + 'Solicite el nuevo CSD en CertiSAT (con su e.firma), súbalo en Facturación → Certificados CSD y actívelo.'
    : `El Certificado de Sello Digital vence el ${validTo} (${daysLeft} días). `
      + 'Solicite el reemplazo en CertiSAT (con su e.firma) y súbalo en Facturación → Certificados CSD — el cambio es sin interrupciones: '
      + 'el certificado anterior sigue vigente hasta su fecha de expiración.';

  const recipients = await User.getStaffByEffectiveRole(cert.organization_id, ['admin', 'manager']);
  if (recipients.length === 0) {
    // The one-and-only alert would be silently lost (the cert is already
    // flipped, so the lapsed query never matches it again) — make the loss
    // loud in the logs and the task result instead.
    logger.error({ certId: cert.id, organizationId: cert.organization_id },
      'CSD expiry alert has NO recipients — org has no active admin/manager');
    return false;
  }
  for (const r of recipients) {
    await Notification.create({
      user_id: r.id,
      type: threshold === 0 ? 'error' : 'warning',
      title, body,
      entity_type: 'csd_certificates', entity_id: cert.id,
    }).catch(err => logger.warn({ err: err.message, certId: cert.id }, 'CSD expiry bell failed'));
    if (r.email) {
      await messageOutbox.queueEmail({
        organizationId: cert.organization_id,
        operationalRecipient: true,
        to: r.email, subject: title,
        html: `<p>${body}</p>`,
        sourceType: 'csd_expiry', sourceId: cert.id,
      }).catch(err => logger.warn({ err: err.message, certId: cert.id }, 'CSD expiry email could not be queued'));
    }
  }
  return true;
}

/** Return the persisted completion status for a successfully dispatched task. */
function completionStatus(result) {
  if (result?.skipped === true && result?.reason === 'already_running') return 'skipped';
  // A handler that is not implemented returns { deferred: true }: it did no
  // work, so it is not a success (TNB-37).
  if (result?.deferred === true) return 'skipped';
  return 'success';
}

/**
 * Update last_run_at after task execution. Callers that know the scheduled row
 * id pass it so a same-name task owned by another organization is untouched.
 * The legacy one-argument form remains available for unrelated callers.
 */
async function markTaskRun(taskName, result = null, options = {}) {
  // Column is `last_status` ENUM('success','failed','running','skipped','timed_out')
  // — there is no `status` column and no 'completed' value (database/schema.sql).
  const status = completionStatus(result);
  require('../utils/opsMetrics').noteTaskRun(taskName, status);
  if (options.taskId !== undefined && options.taskId !== null) {
    await db.query(
      `UPDATE scheduled_tasks
          SET last_run_at = NOW(), last_status = ?
        WHERE id = ? AND task_name = ?`,
      [status, options.taskId, taskName],
    );
    return;
  }
  if (Object.prototype.hasOwnProperty.call(options, 'organizationId')) {
    await db.query(
      `UPDATE scheduled_tasks
          SET last_run_at = NOW(), last_status = ?
        WHERE task_name = ? AND organization_id <=> ?`,
      [status, taskName, options.organizationId],
    );
    return;
  }
  await db.query(
    'UPDATE scheduled_tasks SET last_run_at = NOW(), last_status = ? WHERE task_name = ?',
    [status, taskName],
  );
}

const RUN_HOST = `${require('os').hostname()}:${process.pid}`;

/**
 * Record one run of a scheduled_tasks row (ASY-28): the row's last status,
 * error and duration, a scheduled_task_runs history row, and the run and
 * duration metrics. Every path records here, the cron path, the BullMQ
 * worker and a manual run; the worker used to record nothing when a task
 * threw, so the row kept its previous 'success'.
 *
 * `updateTask: false` records history and metrics only, for a run that never
 * started (an overlapping job), so the running one's row is left alone.
 */
async function recordTaskRun(task, { status, startedAt, durationMs, error = null, via, updateTask = true }) {
  require('../utils/opsMetrics').noteTaskRun(task.task_name, status, updateTask ? durationMs : null);
  const message = error ? String(error.message || error).slice(0, 1000) : null;
  const write = async () => {
    if (updateTask) {
      // retry_count is the consecutive-failure count; its CHECK caps it at max_retries.
      await db.query(
        `UPDATE scheduled_tasks
            SET last_run_at = NOW(), last_status = ?, last_error = ?, last_duration_ms = ?,
                retry_count = IF(? = 'failed', LEAST(retry_count + 1, max_retries), 0)
          WHERE id = ?`,
        [status, message, Math.round(durationMs), status, task.id],
      );
    }
    await db.query(
      `INSERT INTO scheduled_task_runs
         (scheduled_task_id, organization_id, task_name, trigger_source, status,
          started_at, finished_at, duration_ms, error_message, host)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [task.id, task.organization_id ?? null, task.task_name, via, status,
        startedAt, new Date(startedAt.getTime() + durationMs), Math.round(durationMs), message, RUN_HOST],
    );
  };
  await (typeof db.withPrimaryContext === 'function' ? db.withPrimaryContext(write) : write());
}

/**
 * Run a scheduled_tasks row and record the outcome, including a throw.
 * @param {{ id: number, task_name: string, organization_id: number|null }} task
 * @param {'cron'|'worker'|'manual'} via
 */
async function executeScheduledTask(task, via) {
  const startedAt = new Date();
  let result = null;
  let error = null;
  try {
    result = await runTask(task.task_name, task.organization_id ?? null);
  } catch (err) {
    error = err;
  }
  const status = error ? 'failed' : completionStatus(result);
  await recordTaskRun(task, { status, startedAt, durationMs: Date.now() - startedAt.getTime(), error, via })
    .catch(err => logger.error({ err, taskName: task.task_name, taskId: task.id }, 'Could not record the scheduled task run'));
  if (error) throw error;
  return result;
}

/**
 * Check for SLA events that have passed their target_deadline without resolution.
 * Marks them as breached (is_breached = 1).
 */
async function handleSlaBreachCheck(organizationId) {
  const { sql: orgFilter, params } = orgScopeFilter('t.organization_id', organizationId);

  const [events] = await db.query(
    `SELECT tse.id, tse.ticket_id, t.organization_id
     FROM ticket_sla_events tse
     JOIN tickets t ON t.id = tse.ticket_id
     WHERE tse.is_breached = 0
       AND tse.actual_at IS NULL
       AND tse.target_deadline < NOW()
       ${orgFilter}`,
    params,
  );

  let breached = 0;
  for (const ev of events) {
    await db.query('UPDATE ticket_sla_events SET is_breached = 1 WHERE id = ?', [ev.id]);
    breached++;
  }
  return { checked: events.length, breached };
}

/**
 * Check all inventory items that have fallen below their reorder_level and
 * surface them as alert-style results so operators can restock.
 * Mirrors the sla_breach_check pattern: query, iterate, return a summary.
 * The task is seeded with organization_id = NULL (global) so orgId may be null —
 * getLowStockItems already handles that by omitting the org filter.
 */
async function handleInventoryLowStockCheck(organizationId) {
  const items = await assetService.getLowStockItems(organizationId);

  return {
    checked: items.length,
    low_stock_count: items.length,
    items: items.map(i => ({
      item_id: i.item_id,
      name: i.name,
      sku: i.sku,
      reorder_level: i.reorder_level,
      total_stock: i.total_stock,
      deficit: i.reorder_level - i.total_stock,
    })),
  };
}

/**
 * Delete onu_optical_metrics rows older than 90 days in batches of 10,000.
 * Keeps the table bounded without a single long-running DELETE.
 * Mirrors the pattern used by retentionService.
 */
async function runFtthOpticalMetricsCleanup() {
  const BATCH_SIZE = 10000;
  let totalDeleted = 0;
  let batchDeleted;

  do {
    const [result] = await db.query(
      `DELETE FROM onu_optical_metrics
       WHERE polled_at < DATE_SUB(NOW(), INTERVAL 90 DAY)
       LIMIT ${BATCH_SIZE}`,
    );
    batchDeleted = result.affectedRows || 0;
    totalDeleted += batchDeleted;
  } while (batchDeleted === BATCH_SIZE);

  return { deleted: totalDeleted };
}

/**
 * Check for overdue DSAR requests and stale government data requests.
 * Surfaces them as a compliance report for operators to action.
 */
async function handleDataRetentionComplianceCheck(organizationId) {
  const { sql: orgFilter, params } = orgScopeFilter('organization_id', organizationId);

  const [overdue] = await db.query(
    `SELECT id, organization_id, client_id, request_type, due_at
     FROM dsar_requests
     WHERE status IN ('pending', 'in_review')
       AND due_at < NOW()
       ${orgFilter}`,
    params,
  );

  // Check for gov_data_requests that have been processing for >30 days
  const [stalGov] = await db.query(
    `SELECT id, organization_id, authority_name, created_at
     FROM gov_data_requests
     WHERE status IN ('received', 'processing')
       AND created_at < DATE_SUB(NOW(), INTERVAL 30 DAY)
       ${orgFilter}`,
    params,
  );

  return {
    overdue_dsar_requests: overdue.length,
    stale_gov_data_requests: stalGov.length,
    items: { overdue_dsars: overdue, stale_gov_requests: stalGov },
  };
}

module.exports = { listTasks, runTask, markTaskRun, recordTaskRun, executeScheduledTask,
  completionStatus, runAutoInvoice, runAutoSuspend, runSuspensionWarnings, runBillingCycle, runCsdExpiryCheck, handleSlaBreachCheck, handleInventoryLowStockCheck, handleDataRetentionComplianceCheck, runFtthOpticalMetricsCleanup, ORGANIZATION_SCOPED_TASK_NAMES };
