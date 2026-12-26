// =============================================================================
// VigaBSS — Express Application
// =============================================================================

const express = require('express');
const path = require('path');
const cors = require('cors');
const helmet = require('helmet');
const { mapTileOrigins } = require('./utils/mapTileOrigins');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { AppError } = require('./utils/errors');
const errorTracking = require('./utils/errorTracking');
const { apiLimiter, authLimiter, publicLimiter, passwordResetLimiter, verifyEmailResendLimiter, sessionLimiter, portalSessionLimiter, exportLimiter, sseLimiter, webhookLimiter, acsLimiter, collectorIngressLimiter, isCollectorPath } = require('./middleware/rateLimit');
const { requestLogger } = require('./middleware/requestLogger');
const { requestId } = require('./middleware/requestId');
const { firerelay } = require('./middleware/firerelay');
const { requireFeature } = require('./middleware/featureFlag');
const { enforceAdminIpAllowlist } = require('./middleware/adminIpAllowlist');
const { csrfOriginCheck } = require('./middleware/csrf');
const { authenticate } = require('./middleware/auth');
const { orgScope } = require('./middleware/orgScope');
const logger = require('./utils/logger');
const product = require('./product');

// Route imports
const authRoutes = require('./routes/auth');
const organizationRoutes = require('./routes/organizations');
const userRoutes = require('./routes/users');
const siteRoutes = require('./routes/sites');
const clientRoutes = require('./routes/clients');
const clientGroupRoutes = require('./routes/clientGroups');
const leadRoutes = require('./routes/leads');
const serviceOrderRoutes = require('./routes/serviceOrders');
const winbackCampaignRoutes = require('./routes/winbackCampaigns');
const lifecycleRoutes = require('./routes/lifecycle');
const planRoutes = require('./routes/plans');
const contractRoutes = require('./routes/contracts');
const deviceRoutes = require('./routes/devices');
const nasRoutes = require('./routes/nas');
const radiusRoutes = require('./routes/radius');
const invoiceRoutes = require('./routes/invoices');
const paymentRoutes = require('./routes/payments');
const creditNoteRoutes = require('./routes/creditNotes');
const ticketRoutes = require('./routes/tickets');
const interactionRoutes = require('./routes/interactions');
const followUpReminderRoutes = require('./routes/followUpReminders');
const satisfactionSurveyRoutes = require('./routes/satisfactionSurveys');
const escalationRoutes = require('./routes/escalations');
const warehouseRoutes = require('./routes/warehouses');
const inventoryRoutes = require('./routes/inventory');
const quoteRoutes = require('./routes/quotes');
const expenseRoutes = require('./routes/expenses');
const outageRoutes = require('./routes/outages');
const roleRoutes = require('./routes/roles');
const apiTokenRoutes = require('./routes/apiTokens');
const slaDefinitionRoutes = require('./routes/slaDefinitions');
const ipPoolRoutes = require('./routes/ipPools');
const ipAssignmentRoutes = require('./routes/ipAssignments');
const networkLinkRoutes = require('./routes/networkLinks');
const vlanRoutes = require('./routes/vlans');
const speedTestRoutes = require('./routes/speedTests');
const snmpProfileRoutes = require('./routes/snmpProfiles');
const snmpMetricsRoutes = require('./routes/snmpMetrics');
const snmpTrapRoutes = require('./routes/snmpTraps');
const deviceGroupRoutes = require('./routes/deviceGroups');
const discoveryScanRoutes = require('./routes/discoveryScans');
const trapForwardingRoutes = require('./routes/trapForwardingRules');
const trapSourceNetworkRoutes = require('./routes/trapSourceNetworks');
const pollerNodeRoutes = require('./routes/pollerNodes');
const devicePollingConfigRoutes = require('./routes/devicePollingConfigs');
const pollerPerformanceRoutes = require('./routes/pollerPerformance');
const connectionLogRoutes = require('./routes/connectionLogs');
const networkHealthRoutes = require('./routes/networkHealth');
const settingsRoutes = require('./routes/settings');
const systemVersionRoutes = require('./routes/systemVersion');
const messageTemplateRoutes = require('./routes/messageTemplates');
const { templatesRouter: documentTemplateRoutes, documentsRouter: signedDocumentRoutes } = require('./routes/legalDocuments');
const auditLogRoutes = require('./routes/auditLogs');
const serviceAreaRoutes = require('./routes/serviceAreas');
const coverageZoneRoutes = require('./routes/coverageZones');
const revenueSummaryRoutes = require('./routes/revenueSummary');
const webhookRoutes = require('./routes/webhooks');
const deviceConfigBackupRoutes = require('./routes/deviceConfigBackups');
const configTemplateRoutes = require('./routes/configTemplates');
const configBackupScheduleRoutes = require('./routes/configBackupSchedules');
const configComplianceRoutes = require('./routes/configComplianceRules');
const paymentGatewayRoutes = require('./routes/paymentGateways');
const paymentTransactionRoutes = require('./routes/paymentTransactions');
const recurringPaymentProfileRoutes = require('./routes/recurringPaymentProfiles');
const promotionRoutes = require('./routes/promotions');
const clientLabelRoutes = require('./routes/clientLabels');
const taxRuleRoutes = require('./routes/taxRules');
const taxRateRoutes = require('./routes/taxRates');
const suspensionRuleRoutes = require('./routes/suspensionRules');
const csdCertificateRoutes = require('./routes/csdCertificates');
const pacProviderRoutes = require('./routes/pacProviders');
const cfdiDocumentRoutes = require('./routes/cfdiDocuments');
const scheduledTaskRoutes = require('./routes/scheduledTasks');
const concessionTitleRoutes = require('./routes/concessionTitles');
const regulatoryFilingRoutes = require('./routes/regulatoryFilings');
const iftStatisticalReportRoutes = require('./routes/iftStatisticalReports');
const sniiReportingRoutes = require('./routes/sniiReporting');
const satCatalogRoutes = require('./routes/satCatalogs');
const facturaPublicaRoutes = require('./routes/facturasPublicas');
const billingRoutes = require('./routes/billing');
const cfdiRoutes = require('./routes/cfdi');
const suspensionRoutes = require('./routes/suspension');
const dashboardRoutes = require('./routes/dashboard');
const exportRoutes = require('./routes/export');
const importRoutes = require('./routes/import');
const firerelayRoutes = require('./routes/firerelay');
const pdfRoutes = require('./routes/pdf');
const { router: eventsRoutes } = require('./routes/events');
const { router: metricsRoutes, metricsMiddleware, metricsAccessAllowed } = require('./routes/metrics');
const paymentWebhookRoutes = require('./routes/paymentWebhooks');
const whatsappWebhookRoutes = require('./routes/whatsappWebhook');
const usageRoutes = require('./routes/usage');
const reportRoutes = require('./routes/reports');
const scheduledReportRoutes = require('./routes/scheduledReports');
const dashboardWidgetRoutes = require('./routes/dashboardWidgets');
const customReportRoutes = require('./routes/customReports');
const reportDefinitionRoutes = require('./routes/reportDefinitions');
const checkoutRoutes = require('./routes/checkout');
const alertRoutes = require('./routes/alerts');
const twoFactorRoutes = require('./routes/twoFactor');
const bulkRoutes = require('./routes/bulk');
const mapConfigRoutes = require('./routes/mapConfig');
const portalRoutes = require('./routes/portal');
const { applyDefaultDeny } = require('./middleware/v1DefaultDeny');
const { resellerFence } = require('./middleware/resellerFence');
const portalKbRoutes = require('./routes/portalKb');
const portalServiceRequestsRoutes = require('./routes/portalServiceRequests');
const smsRoutes = require('./routes/sms');
const messageOutboxRoutes = require('./routes/messageOutbox');
const communicationCampaignRoutes = require('./routes/communicationCampaigns');
const clientDndRoutes = require('./routes/clientDnd');
const invoiceSettingsRoutes = require('./routes/invoiceSettings');
const emailSettingsRoutes = require('./routes/emailSettings');
const lateFeeRulesRoutes = require('./routes/lateFeeRules');
const paymentRemindersRoutes = require('./routes/paymentReminders');
const communicationDeliveryRoutes = require('./routes/communicationDelivery');
const paymentPlansRoutes = require('./routes/paymentPlans');
const cashReconciliationRoutes = require('./routes/cashReconciliation');
const moneyTieOutRoutes = require('./routes/moneyTieOut');
const pointZonesRoutes = require('./routes/pointZones');
const refundRequestRoutes = require('./routes/refundRequests');
const billingDisputeRoutes = require('./routes/billingDisputes');
const chargebackRoutes = require('./routes/chargebacks');
const billingAdjustmentRoutes = require('./routes/billingAdjustments');
const subscriberCertificateRoutes = require('./routes/subscriberCertificates');
const drDrillRoutes = require('./routes/drDrill');
const standbyRoutes = require('./routes/standby');
const backupSettingsRoutes = require('./routes/backupSettings');
const whatsappSettingsRoutes = require('./routes/whatsappSettings');
const flowCollectorRoutes = require('./routes/flowCollector');
const dsarRoutes = require('./routes/dsar');
const profecoRoutes = require('./routes/profeco');
const ssoRoutes = require('./routes/sso');
const aiRoutes = require('./routes/ai');
const queueStatsRoutes = require('./routes/queueStats');
const changelogRoutes = require('./routes/changelog');
const publicSigningRoutes = require('./routes/publicSigning');
const publicSiteRoutes = require('./routes/publicSite');
const publicReferralRoutes = require('./routes/publicReferral');
const pppoeServiceProfileRoutes = require('./routes/pppoeServiceProfiles');
const pppoeRoutes = require('./routes/pppoe');
const dhcpServerRoutes = require('./routes/dhcpServers');
const natManagementRoutes = require('./routes/natManagement');
const ptrRecordRoutes = require('./routes/ptrRecords');
const ipv6ManagementRoutes = require('./routes/ipv6Management');
const transitionMechanismRoutes = require('./routes/transitionMechanisms');
const oltManagementRoutes = require('./routes/oltManagement');
const onuManagementRoutes = require('./routes/onuManagement');
const fiberPlantRoutes = require('./routes/fiberPlantManagement');
const cpeManagementRoutes = require('./routes/cpeManagement');
const routerControlsRoutes = require('./routes/routerControls');
const cpeProfileRoutes = require('./routes/cpeProfiles');
const wirelessManagementRoutes = require('./routes/wirelessManagement');
const qualityClassRoutes = require('./routes/qualityClasses');
const queueTreeNodeRoutes = require('./routes/queueTreeNodes');
const rateLimitTemplateRoutes = require('./routes/rateLimitTemplates');
const protocolShapingRuleRoutes = require('./routes/protocolShapingRules');
const dataManagementRoutes = require('./routes/dataManagement');
const trafficEngineeringRoutes = require('./routes/trafficEngineering');
const bandwidthTestRoutes = require('./routes/bandwidthTests');
const nocDashboardRoutes = require('./routes/nocDashboard');
const workOrderRoutes = require('./routes/workOrders');
const notificationRoutes = require('./routes/notifications');
const technicianTrackingRoutes = require('./routes/technicianTracking');
const topologyMapRoutes = require('./routes/topologyMap');
const networkIncidentRoutes = require('./routes/networkIncidents');
const menuRoutes = require('./routes/menus');
const vendorRoutes = require('./routes/vendors');
const purchaseOrderRoutes = require('./routes/purchaseOrders');
const assetRoutes = require('./routes/assets');
const rmaRoutes = require('./routes/rmaRequests');
const regulatoryComplianceRoutes = require('./routes/regulatoryCompliance');
const numberingManagementRoutes = require('./routes/numberingManagement');
const universalServiceRoutes = require('./routes/universalService');
const consumerProtectionRoutes = require('./routes/consumerProtection');
const dataResidencyRoutes = require('./routes/dataResidency');
const securityAdminRoutes = require('./routes/securityAdmin');
const networkSecurityRoutes = require('./routes/networkSecurity');
const dataSecurityRoutes = require('./routes/dataSecurity');
const webhookSecurityRoutes = require('./routes/webhookSecurity');
const automationRulesRoutes = require('./routes/automationRules');
const batchJobsRoutes = require('./routes/batchJobs');
const provisioningPipelinesRoutes = require('./routes/provisioningPipelines');
const remediationRulesRoutes = require('./routes/remediationRules');
const automationScriptsRoutes = require('./routes/automationScripts');
const routerDriversRoutes = require('./routes/routerDrivers');
const analyticsAIRoutes = require('./routes/analyticsAI');
const resellerRoutes = require('./routes/resellers');
const resellerPortalRoutes = require('./routes/resellerPortal');
const resellerAppRoutes = require('./routes/resellerApp');
const carrierAppRoutes = require('./routes/carrierApp');
const cashBagRoutes = require('./routes/cashBags');
const carrierRoutes = require('./routes/carriers');
const integrationRoutes = require('./routes/integrations');
// §21 AI Customer Support
const supportConversationRoutes = require('./routes/supportConversations');
const nocAiRoutes = require('./routes/nocAi');
// WireGuard user-access tunnels (§6)
const wgPeerRoutes = require('./routes/wgPeers');
const acsService = require('./services/acsService');
const graphqlMiddleware = require('./graphql');
const { streamGuard, isEventStream } = require('./middleware/streamGuard');

const crypto = require('crypto');

const app = express();

// Trust the reverse proxy (Nginx) so req.ip is the real client address.
// Without this every request appears to come from the proxy's IP and ALL
// per-IP rate limiting collapses into one bucket shared by every user —
// which starved /auth/refresh and forced constant re-logins. TRUST_PROXY is
// the hop count (production default 1); a count, never `true`, so clients
// cannot spoof X-Forwarded-For past the proxies we actually control.
if (config.trustProxy > 0) {
  app.set('trust proxy', config.trustProxy);
}

// ---------------------------------------------------------------------------
// Global middleware
// ---------------------------------------------------------------------------

// CSP nonce — generate a unique nonce per request for inline styles
app.use((_req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  next();
});

app.use((req, res, next) => {
  const nonce = res.locals.cspNonce;
  // Map tiles are cross-origin images from the configured tile server (FE-11).
  const tileOrigins = mapTileOrigins();
  helmet.contentSecurityPolicy({
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", `'nonce-${nonce}'`],
      imgSrc: ["'self'", 'data:', ...tileOrigins],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  })(req, res, next);
});

// ── Security headers: THE APP IS THE SINGLE OWNER ──────────────────────────
// Do NOT also set these at the reverse proxy. nginx `add_header` APPENDS to
// whatever the upstream sent, so a proxy that repeats them puts two values on
// every response and the effective policy becomes a browser parsing detail
// rather than anything anyone chose. That was live: the edge shipped
// `x-xss-protection: 0, 1; mode=block` and two different Referrer-Policies.
//
// The app owns them because it is the only layer present in EVERY supported
// topology — nginx (compose/host), the Helm chart's Ingress (which adds no
// headers at all), bare `pnpm start`, and CI's DAST scan. nginx proxies 100%
// of content here, including the SPA and its static assets, so the edge adds
// no coverage the app doesn't already have.
//
// Values are set explicitly, not left to Helmet's defaults, so a Helmet major
// bump cannot silently change the security posture. See tests/securityHeaders.test.js.
app.use(helmet({
  contentSecurityPolicy: false, // handled above with per-request nonce

  // strict-origin-when-cross-origin, NOT Helmet's stricter `no-referrer`
  // default: src/middleware/csrf.js falls back to the Referer header when
  // Origin is absent and 403s when BOTH are missing. `no-referrer` strips it
  // on same-origin requests too, which would break that fallback for
  // cookie-session clients. This value sends only the origin cross-origin —
  // no path, no query — and keeps the full Referer same-origin.
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },

  // One year + subdomains, deliberately WITHOUT `preload`. The proxy used to
  // declare preload; submitting a domain to the browser preload list is a
  // one-way door that is slow to reverse and pins every subdomain to HTTPS,
  // which can strand an operator's legacy HTTP-only equipment portal. That is
  // an operator's decision to make, not a default to inherit. To opt in, raise
  // maxAge to >= 1 year, add `preload: true`, and submit at hstspreload.org.
  hsts: { maxAge: 31536000, includeSubDomains: true },

  // DENY, to agree with the CSP `frame-ancestors 'none'` set above. SAMEORIGIN
  // alongside frame-ancestors 'none' is a contradiction: modern browsers honour
  // the CSP and ignore XFO, so the two layers disagreed about legacy browsers
  // only. Nothing in the frontend frames the app.
  xFrameOptions: { action: 'deny' },

  // xXssProtection stays at Helmet's default of `0`, which DISABLES the legacy
  // XSS auditor. This is not a weakening: the filter is removed from every
  // modern browser and was itself an information-leak vector, which is why the
  // proxy's `1; mode=block` was the wrong value to be fighting over.
}));

// Permissions-Policy has no Helmet equivalent, so it is set here to keep every
// security header in one place. Verified against the frontend: nothing calls
// navigator.geolocation, mediaDevices or getUserMedia, so denying these costs
// no feature. Technician GPS arrives from device/API reporting, not the
// browser Geolocation API.
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  next();
});

// API answers carry tenant data: no browser or proxy may store them. Set
// before the routes, so a route with its own policy (SSE's no-cache) replaces
// it. The JSON 404 below sets the same; the SPA's static files keep theirs.
const NO_STORE = 'private, no-store';
app.use('/api/', (_req, res, next) => {
  res.setHeader('Cache-Control', NO_STORE);
  next();
});

app.use(requestId);

// Request timeout — prevent long-running requests from hanging the server
if (config.requestTimeoutMs > 0) {
  app.use((req, res, next) => {
    req.setTimeout(config.requestTimeoutMs);
    res.setTimeout(config.requestTimeoutMs, () => {
      if (!res.headersSent) {
        res.status(504).json({
          error: {
            code: 'GATEWAY_TIMEOUT',
            message: 'Request timed out',
            ...(req.id && { requestId: req.id }),
          },
        });
      }
    });
    next();
  });
}

// CORS — in production use CORS_ORIGINS env var (comma-separated allowlist)
// or fall back to the single APP_URL. In development allow common localhost origins.
const corsOrigins = (() => {
  if (config.corsOrigins) {
    return config.corsOrigins.split(',').map(o => o.trim()).filter(Boolean);
  }
  if (config.env === 'production') {
    return [config.appUrl];
  }
  return [
    'http://localhost:3000',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:5173',
  ];
})();
// The customer portal's own name (services/portalDomain.js) is set while the
// server runs, so it is looked up on each request.
const portalDomain = require('./services/portalDomain');
app.use(cors({
  origin(origin, done) {
    done(null, !origin || corsOrigins.includes(origin) || origin === portalDomain.portalOrigin());
  },
  credentials: true,
  exposedHeaders: ['Content-Disposition', 'X-Evidence-SHA256'],
}));

// Bound unauthenticated machine traffic before allocating/parsing the body.
// Collector batches have a dedicated 2 MiB ceiling (well above the supported
// max batch at the documented record shape) instead of the general 10 MiB API
// allowance. The shared limiter executes first, so rejected traffic never
// reaches JSON parsing.
const collectorJsonParser = express.json({ limit: '2mb' });
app.use('/api/', (req, res, next) => {
  if (!isCollectorPath(req)) return next();
  return collectorIngressLimiter(req, res, () => collectorJsonParser(req, res, next));
});

// The ACS endpoint reads its body only as bounded XML text (NET-05), so the
// global JSON/form parsers never run for it: a 10 MiB JSON body used to be
// parsed here and then fed to the CWMP parser.
const isAcsPath = req => (req.path || '').toLowerCase().startsWith('/acs/');
const unlessAcs = middleware => (req, res, next) => (isAcsPath(req) ? next() : middleware(req, res, next));

app.use(unlessAcs(express.json({
  limit: '10mb',
  // Preserve raw body for webhook signature verification (payment gateways +
  // WhatsApp/Meta X-Hub-Signature-256, which is an HMAC over the exact bytes).
  verify: (req, _res, buf) => {
    const u = req.originalUrl || '';
    if (u.startsWith('/api/v1/payment-webhooks') || u.startsWith('/api/v1/whatsapp/webhook')) {
      req.rawBody = buf.toString('utf8');
    }
  },
})));
app.use(unlessAcs(express.urlencoded({ extended: true })));
app.use(cookieParser());
// Security posture: no blanket input-side HTML-entity-encoding here. This app's
// output sinks do their own escaping instead — React/JSX auto-escapes all
// rendered text; the one dangerouslySetInnerHTML sink (PortalKb) runs
// DOMPurify.sanitize() at render time; cfdiService.escapeXml() escapes CFDI
// XML output. Every HTML-email builder escapes its interpolated free-text
// values (client/org names, ticket subjects, outage/maintenance titles,
// campaign merge-field values, report names) via the shared
// escapeHtmlForTemplate() helper (src/services/notificationService.js,
// exported for reuse) — see src/views/emailTemplates.js,
// src/services/notificationHooks.js, paymentReminderService.js,
// scheduledReportService.js, and campaignService.js's merge-field
// substitution. It is never applied to the parallel SMS/plain-text bodies.
// Encoding on input instead corrupted legitimate data (apostrophes in names,
// JSON-stringified fields rejected by MySQL's JSON validator) without adding
// real protection — see the removed src/middleware/sanitize.js.
app.use(firerelay);
app.use(requestLogger);
app.use(metricsMiddleware);
app.use('/api/', apiLimiter);
// CSRF origin check — validates Origin/Referer header on state-changing requests
// that carry a VigaBSS auth cookie (browser SPA).  SameSite=Strict on the cookies
// already prevents CSRF; this is defense-in-depth.
app.use('/api/', csrfOriginCheck);
// The strict auth limiter (RATE_LIMIT_AUTH, default 20/window) guards ONLY
// credential/identity endpoints that are brute-force or enumeration vectors.
// Session endpoints under /api/v1/auth — refresh, me, logout, switch-organization —
// are hit on every page load (the SPA keeps the access token in memory only and
// re-bootstraps on reload); leaving them under the 20/window limiter made frequent
// reloads 429 and bounce active users to the login screen. They stay on the general
// apiLimiter (RATE_LIMIT_API, applied once above). '/password-reset' also covers
// '/password-reset/request' by prefix.
for (const sub of ['/login', '/password-reset', '/change-password', '/verify-email']) {
  app.use(`/api/v1/auth${sub}`, authLimiter);
}
// /password-reset/request and /verify-email/resend additionally get their
// own tighter, route-scoped budgets (RATE_LIMIT_PASSWORD_RESET, default
// 5/window) stacked on top of the shared authLimiter above — see
// passwordResetLimiter/verifyEmailResendLimiter's doc comments in
// middleware/rateLimit.js for why these two routes warrant a stricter cap
// than the rest of the /auth surface (both send real email on every hit, so
// both are mail-bombing vectors, not just brute-force/enumeration ones).
app.use('/api/v1/auth/password-reset/request', passwordResetLimiter);
app.use('/api/v1/auth/verify-email/resend', verifyEmailResendLimiter);
// Session-keepalive endpoints get their own per-IP bucket (RATE_LIMIT_SESSION,
// default 240/window, failures-only counting) and are skipped by apiLimiter
// above (see isSessionPath). Sharing the general bucket meant a busy dashboard
// could exhaust it and the resulting 429 on /auth/me + /auth/refresh logged
// active users out. The subscriber portal gets the same carve-out — CGNAT'd
// residential subscribers share public IPs far more than office staff do.
for (const sub of ['/me', '/refresh', '/logout', '/switch-organization']) {
  app.use(`/api/v1/auth${sub}`, sessionLimiter);
  // The portal has its own instance of the same budget (FE-17).
  app.use(`/api/v1/portal/auth${sub}`, portalSessionLimiter);
}
app.use('/api/v1/export', exportLimiter);
app.use('/api/v1/pdf', exportLimiter);
app.use('/api/v1/events', sseLimiter);
app.use('/api/v1/graphql', (req, res, next) => (isEventStream(req) ? sseLimiter(req, res, next) : next()));
// nginx buffers proxied responses by default, which holds subscription events
// until the buffer fills (GQL-05).
app.use('/api/v1/graphql', (req, res, next) => {
  if (isEventStream(req)) res.setHeader('X-Accel-Buffering', 'no');
  next();
});
app.use('/api/v1/payment-webhooks', webhookLimiter);
app.use('/api/v1/whatsapp/webhook', webhookLimiter);

// ---------------------------------------------------------------------------
// Health check
// ---------------------------------------------------------------------------
const relayConfig = require('./config/firerelay');
const startedAt = new Date();

async function snmpTrapHealthCheck() {
  const receiver = require('./services/snmpTrapReceiver');
  const status = await Promise.resolve(receiver.getStatus());
  if (status.enabled === false) {
    return {
      ready: true,
      enabled: false,
      schema_ready: null,
      listening: false,
      state: 'disabled',
      reason: null,
      attribution_ready: false,
      attribution_reason: 'feature_disabled',
    };
  }
  const { checkSchemaReadiness } = require('./services/trapForwardingReadinessService');
  const schema = await checkSchemaReadiness();
  const schemaReady = Boolean(schema.primary?.ready);
  const listenerReady = Boolean(status.ready && status.listening);
  const ready = schemaReady && listenerReady;
  return {
    ready,
    enabled: true,
    schema_ready: schemaReady,
    listening: Boolean(status.listening),
    state: status.state,
    reason: !schemaReady ? 'primary_schema_unavailable' : (listenerReady ? null : status.reason),
    attribution_ready: ready && Boolean(schema.ready),
    attribution_reason: ready ? schema.reason : 'listener_not_ready',
  };
}

app.get('/health', async (req, res) => {
  const health = {
    status: 'ok',
    version: product.version,
    uptime: Math.floor((Date.now() - startedAt.getTime()) / 1000),
    relay: relayConfig.mode,
    timestamp: new Date().toISOString(),
  };

  try {
    health.snmpTrap = await snmpTrapHealthCheck();
    if (!health.snmpTrap.ready) health.status = 'degraded';
  } catch (_err) {
    health.status = 'degraded';
    health.snmpTrap = { ready: false, reason: 'primary_schema_unavailable' };
  }

  // Detailed mode: ?detail=true adds memory + DB latency. Same access rule as
  // /metrics (OPS-01); otherwise the plain health answer is returned.
  if (req.query.detail === 'true' && metricsAccessAllowed(req)) {
    const mem = process.memoryUsage();
    health.memory = {
      rss: Math.round(mem.rss / 1048576),
      heapUsed: Math.round(mem.heapUsed / 1048576),
      heapTotal: Math.round(mem.heapTotal / 1048576),
    };

    try {
      const db = require('./config/database');
      const t0 = Date.now();
      await db.query('SELECT 1');
      health.db = { connected: true, latencyMs: Date.now() - t0 };
    } catch (_err) {
      health.status = 'degraded';
      health.db = { connected: false };
    }
  }

  const statusCode = health.status === 'ok' ? 200 : 503;
  res.status(statusCode).json(health);
});

// /healthz — standard readiness alias used by load balancers and frontend dev proxies
// Returns 200 with DB + optional Redis status; 503 when not ready.
app.get('/healthz', async (_req, res) => {
  const checks = { db: false };
  let ready = true;

  try {
    const db = require('./config/database');
    const t0 = Date.now();
    await db.query('SELECT 1');
    checks.db = { connected: true, latencyMs: Date.now() - t0 };
  } catch (_err) {
    checks.db = { connected: false };
    ready = false;
  }

  if (process.env.REDIS_URL) {
    try {
      const cacheService = require('./services/cacheService');
      if (cacheService.isReady && cacheService.isReady()) {
        checks.redis = { connected: true };
      } else {
        checks.redis = { connected: false };
        ready = false;
      }
    } catch (_err) {
      checks.redis = { connected: false };
      ready = false;
    }
  }

  try {
    checks.snmpTrap = await snmpTrapHealthCheck();
    if (!checks.snmpTrap.ready) ready = false;
  } catch (_err) {
    checks.snmpTrap = { ready: false, reason: 'primary_schema_unavailable' };
    ready = false;
  }

  res.status(ready ? 200 : 503).json({
    status: ready ? 'ok' : 'degraded',
    checks,
    timestamp: new Date().toISOString(),
  });
});

// Liveness probe — lightweight check that the process is running
app.get('/health/live', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Readiness probe — checks that the app can serve traffic (DB + optional Redis)
app.get('/health/ready', async (_req, res) => {
  const checks = { db: false };
  let ready = true;

  // Database check
  try {
    const db = require('./config/database');
    const t0 = Date.now();
    await db.query('SELECT 1');
    checks.db = { connected: true, latencyMs: Date.now() - t0 };
  } catch (_err) {
    checks.db = { connected: false };
    ready = false;
  }

  // Redis check (optional — only when REDIS_URL is configured)
  if (process.env.REDIS_URL) {
    try {
      const cacheService = require('./services/cacheService');
      if (cacheService.isReady && cacheService.isReady()) {
        checks.redis = { connected: true };
      } else {
        checks.redis = { connected: false };
        ready = false;
      }
    } catch (_err) {
      checks.redis = { connected: false };
      ready = false;
    }
  }

  try {
    checks.snmpTrap = await snmpTrapHealthCheck();
    if (!checks.snmpTrap.ready) ready = false;
  } catch (_err) {
    checks.snmpTrap = { ready: false, reason: 'primary_schema_unavailable' };
    ready = false;
  }

  const statusCode = ready ? 200 : 503;
  res.status(statusCode).json({
    status: ready ? 'ready' : 'not_ready',
    checks,
    timestamp: new Date().toISOString(),
  });
});

// ---------------------------------------------------------------------------
// ACS (CWMP/TR-069) endpoint — OUTSIDE authenticated /api/v1 surface
// CPEs send text/xml. The body is read only as bounded text; other content
// types answer 415 (NET-05). Every message must authenticate (NET-04).
// With TR069_SERVER=genieacs the message is passed on to GenieACS after that
// check, as the bytes the CPE sent; otherwise the built-in server answers it.
// ---------------------------------------------------------------------------
const acsBody = { type: acsService.isCwmpBody, limit: config.acs?.maxBody || '512kb' };
if (config.acs?.server === 'genieacs') {
  app.post('/acs/cwmp',
    acsLimiter,
    acsService.requireCwmpContentType,
    express.raw(acsBody),
    require('./services/genieAcsProxyService').handleCwmpRequest);
} else {
  app.post('/acs/cwmp',
    acsLimiter,
    acsService.requireCwmpContentType,
    express.text(acsBody),
    acsService.handleCwmpRequest);
}

// ---------------------------------------------------------------------------
// API routes — build a single v1 router, mount at /api and /api/v1
// ---------------------------------------------------------------------------
const v1 = express.Router();

// A user bound to a reseller reaches only the reseller app, and a carrier only
// the carrier app, besides their own account routes
// (middleware/resellerFence.js).
v1.use(resellerFence);

// Authenticate first so the opt-in, per-organization IP policy can be loaded.
// ADMIN_IP_ALLOWLIST, when present, remains an installation-wide override.
const adminIpAllowlist = [authenticate, enforceAdminIpAllowlist];

v1.use('/auth', authRoutes);
v1.use('/organizations', ...adminIpAllowlist, organizationRoutes);
v1.use('/users', ...adminIpAllowlist, userRoutes);
v1.use('/sites', siteRoutes);
v1.use('/clients', clientRoutes);
v1.use('/client-groups', clientGroupRoutes);
v1.use('/leads', leadRoutes);
v1.use('/service-orders', serviceOrderRoutes);
v1.use('/winback-campaigns', winbackCampaignRoutes);
v1.use('/lifecycle', lifecycleRoutes);
v1.use('/plans', planRoutes);
v1.use('/contracts', contractRoutes);
v1.use('/devices', deviceRoutes);
v1.use('/nas', nasRoutes);
v1.use('/radius', requireFeature('radius'), radiusRoutes);
v1.use('/invoices', invoiceRoutes);
v1.use('/payments', paymentRoutes);
v1.use('/credit-notes', creditNoteRoutes);
v1.use('/tickets', ticketRoutes);
v1.use('/interactions', interactionRoutes);
v1.use('/follow-up-reminders', followUpReminderRoutes);
v1.use('/satisfaction-surveys', satisfactionSurveyRoutes);
v1.use('/escalations', escalationRoutes);
v1.use('/warehouses', warehouseRoutes);
v1.use('/inventory', inventoryRoutes);
v1.use('/quotes', quoteRoutes);
v1.use('/expenses', expenseRoutes);
v1.use('/outages', outageRoutes);
v1.use('/noc', nocDashboardRoutes);
v1.use('/work-orders', workOrderRoutes);
v1.use('/notifications', notificationRoutes);
v1.use('/technician-tracking', technicianTrackingRoutes);
v1.use('/topology', topologyMapRoutes);
v1.use('/network-incidents', networkIncidentRoutes);
v1.use('/menus', menuRoutes);
v1.use('/vendors', vendorRoutes);
v1.use('/purchase-orders', purchaseOrderRoutes);
v1.use('/assets', assetRoutes);
v1.use('/rma-requests', rmaRoutes);
v1.use('/roles', ...adminIpAllowlist, roleRoutes);
// Credential-minting and integration-config mounts sit behind the admin IP
// allowlist too (SEC-26).
v1.use('/api-tokens', ...adminIpAllowlist, apiTokenRoutes);
v1.use('/sla-definitions', slaDefinitionRoutes);
v1.use('/ip-pools', ipPoolRoutes);
v1.use('/ip-assignments', ipAssignmentRoutes);
v1.use('/network-links', networkLinkRoutes);
v1.use('/vlans', vlanRoutes);
v1.use('/speed-tests', speedTestRoutes);
v1.use('/snmp-profiles', requireFeature('snmp'), snmpProfileRoutes);
v1.use('/snmp-metrics', requireFeature('snmp'), snmpMetricsRoutes);
v1.use('/snmp-traps', requireFeature('snmp'), snmpTrapRoutes);
v1.use('/device-groups', requireFeature('snmp'), deviceGroupRoutes);
v1.use('/discovery-scans', requireFeature('snmp'), discoveryScanRoutes);
v1.use('/trap-forwarding-rules', requireFeature('snmp'), trapForwardingRoutes);
v1.use('/trap-source-networks', requireFeature('snmp'), trapSourceNetworkRoutes);
v1.use('/poller-nodes', requireFeature('snmp'), pollerNodeRoutes);
v1.use('/device-polling-configs', requireFeature('snmp'), devicePollingConfigRoutes);
v1.use('/poller-performance', requireFeature('snmp'), pollerPerformanceRoutes);
v1.use('/connection-logs', connectionLogRoutes);
v1.use('/network-health', networkHealthRoutes);
v1.use('/settings', ...adminIpAllowlist, settingsRoutes);
// Install-operator only, and gated inside the router — see routes/systemVersion.js.
v1.use('/system', systemVersionRoutes);
v1.use('/message-templates', messageTemplateRoutes);
v1.use('/document-templates', documentTemplateRoutes);
v1.use('/signed-documents', signedDocumentRoutes);
v1.use('/audit-logs', ...adminIpAllowlist, auditLogRoutes);
v1.use('/service-areas', serviceAreaRoutes);
v1.use('/coverage-zones', coverageZoneRoutes);
v1.use('/revenue-summary', revenueSummaryRoutes);
v1.use('/webhooks', requireFeature('webhooks'), ...adminIpAllowlist, webhookRoutes);
v1.use('/device-config-backups', deviceConfigBackupRoutes);
v1.use('/config-templates', configTemplateRoutes);
v1.use('/config-backup-schedules', configBackupScheduleRoutes);
v1.use('/config-compliance-rules', configComplianceRoutes);
v1.use('/payment-gateways', ...adminIpAllowlist, paymentGatewayRoutes);
v1.use('/payment-transactions', paymentTransactionRoutes);
v1.use('/payment-webhooks', paymentWebhookRoutes);
v1.use('/whatsapp', whatsappWebhookRoutes);
v1.use('/recurring-payment-profiles', recurringPaymentProfileRoutes);
v1.use('/promotions', promotionRoutes);
v1.use('/client-labels', clientLabelRoutes);
v1.use('/tax-rules', taxRuleRoutes);
v1.use('/tax-rates', taxRateRoutes);
v1.use('/suspension-rules', suspensionRuleRoutes);
v1.use('/csd-certificates', requireFeature('cfdi'), csdCertificateRoutes);
v1.use('/pac-providers', requireFeature('cfdi'), pacProviderRoutes);
v1.use('/cfdi-documents', requireFeature('cfdi'), cfdiDocumentRoutes);
v1.use('/scheduled-tasks', ...adminIpAllowlist, scheduledTaskRoutes);
v1.use('/concession-titles', concessionTitleRoutes);
v1.use('/regulatory-filings', regulatoryFilingRoutes);
v1.use('/ift-statistical-reports', iftStatisticalReportRoutes);
v1.use('/snii-reporting', sniiReportingRoutes);
v1.use('/sat-catalogs', requireFeature('cfdi'), satCatalogRoutes);
v1.use('/facturas-publicas', requireFeature('cfdi'), facturaPublicaRoutes);
v1.use('/billing', ...adminIpAllowlist, billingRoutes);
v1.use('/cfdi', requireFeature('cfdi'), cfdiRoutes);
v1.use('/suspension', suspensionRoutes);
v1.use('/dashboard', dashboardRoutes);
v1.use('/export', exportRoutes);
v1.use('/import', ...adminIpAllowlist, importRoutes);
v1.use('/firerelay', firerelayRoutes);
v1.use('/pdf', pdfRoutes);
v1.use('/events', eventsRoutes);
v1.use('/usage', usageRoutes);
v1.use('/reports', reportRoutes);
v1.use('/report-definitions', reportDefinitionRoutes);
v1.use('/scheduled-reports', scheduledReportRoutes);
v1.use('/dashboard-widgets', dashboardWidgetRoutes);
v1.use('/custom-reports', customReportRoutes);
v1.use('/checkout', checkoutRoutes);
v1.use('/alerts', alertRoutes);
v1.use('/2fa', authLimiter, requireFeature('twoFactor'), twoFactorRoutes);
v1.use('/bulk', bulkRoutes);
v1.use('/map-config', mapConfigRoutes);
v1.use('/portal', portalRoutes);
v1.use('/portal-kb', portalKbRoutes);
v1.use('/portal-service-requests', portalServiceRequestsRoutes);
v1.use('/sms', smsRoutes);
v1.use('/message-outbox', messageOutboxRoutes);
v1.use('/communication-campaigns', communicationCampaignRoutes);
v1.use('/clients', clientDndRoutes);
v1.use('/invoice-settings', invoiceSettingsRoutes);
v1.use('/email-settings', ...adminIpAllowlist, emailSettingsRoutes);
v1.use('/late-fee-rules', lateFeeRulesRoutes);
v1.use('/payment-reminder-settings', paymentRemindersRoutes);
v1.use('/communication', communicationDeliveryRoutes);
v1.use('/payment-plans', paymentPlansRoutes);
v1.use('/cash-reconciliation', cashReconciliationRoutes);
v1.use('/money-tieout', moneyTieOutRoutes);
v1.use('/point-zones', pointZonesRoutes);
v1.use('/refund-requests', refundRequestRoutes);
v1.use('/billing-disputes', billingDisputeRoutes);
v1.use('/chargebacks', chargebackRoutes);
v1.use('/billing-adjustments', billingAdjustmentRoutes);
v1.use('/subscriber-certificates', requireFeature('radius'), subscriberCertificateRoutes);
v1.use('/dr-drill', ...adminIpAllowlist, drDrillRoutes);
v1.use('/standby-servers', ...adminIpAllowlist, standbyRoutes.adminRouter);
// Called by a standby server, not by a signed-in user: no admin allowlist.
v1.use('/standby-link', standbyRoutes.linkRouter);
v1.use('/backup-settings', ...adminIpAllowlist, backupSettingsRoutes);
v1.use('/whatsapp-settings', ...adminIpAllowlist, whatsappSettingsRoutes);
v1.use('/flow-collector', ...adminIpAllowlist, flowCollectorRoutes);
v1.use('/dsar', ...adminIpAllowlist, dsarRoutes);
v1.use('/profeco-complaints', profecoRoutes);
v1.use('/sso', ssoRoutes);
v1.use('/ai', aiRoutes);
v1.use('/queue-stats', ...adminIpAllowlist, queueStatsRoutes);
v1.use('/changelog', changelogRoutes);
// Remote signing (migration 009): no session, the link token is the credential.
v1.use('/public/signing', publicLimiter, publicSigningRoutes);
// Website feed (migration 057): no session, public data only.
v1.use('/public/site', publicLimiter, publicSiteRoutes);
v1.use('/public/referral', publicLimiter, publicReferralRoutes);
v1.use('/pppoe-service-profiles', pppoeServiceProfileRoutes);
v1.use('/pppoe', pppoeRoutes);
v1.use('/dhcp-servers', dhcpServerRoutes);
v1.use('/nat-pools', natManagementRoutes);
v1.use('/ptr-records', ptrRecordRoutes);
v1.use('/ipv6', ipv6ManagementRoutes);
v1.use('/transition-mechanisms', transitionMechanismRoutes);
v1.use('/olt-management', oltManagementRoutes);
v1.use('/onu-management', onuManagementRoutes);
v1.use('/fiber-plant', fiberPlantRoutes);
v1.use('/cpe-management', cpeManagementRoutes);
v1.use('/cpe-management', routerControlsRoutes);
v1.use('/cpe-profiles', cpeProfileRoutes);
v1.use('/wireless', wirelessManagementRoutes);
v1.use('/quality-classes', qualityClassRoutes);
v1.use('/queue-tree-nodes', queueTreeNodeRoutes);
v1.use('/rate-limit-templates', rateLimitTemplateRoutes);
v1.use('/protocol-shaping-rules', protocolShapingRuleRoutes);
v1.use('/', dataManagementRoutes);
v1.use('/', trafficEngineeringRoutes);
v1.use('/', bandwidthTestRoutes);
v1.use('/regulatory-compliance', regulatoryComplianceRoutes);
v1.use('/numbering-management', numberingManagementRoutes);
v1.use('/universal-service', universalServiceRoutes);
v1.use('/consumer-protection', consumerProtectionRoutes);
v1.use('/data-residency', dataResidencyRoutes);
v1.use('/security-admin', ...adminIpAllowlist, securityAdminRoutes);
v1.use('/network-security', ...adminIpAllowlist, networkSecurityRoutes);
v1.use('/data-security', ...adminIpAllowlist, dataSecurityRoutes);
v1.use('/webhook-security', requireFeature('webhooks'), ...adminIpAllowlist, webhookSecurityRoutes);

// §18 Automation & Scripting
v1.use('/automation-rules', automationRulesRoutes);
v1.use('/batch-jobs', batchJobsRoutes);
v1.use('/provisioning-pipelines', provisioningPipelinesRoutes);
v1.use('/remediation-rules', remediationRulesRoutes);
v1.use('/automation-scripts', ...adminIpAllowlist, automationScriptsRoutes);
v1.use('/router-drivers', ...adminIpAllowlist, routerDriversRoutes);
v1.use('/analytics', analyticsAIRoutes);

// §19 Multi-Tenancy / Reseller Support
v1.use('/resellers', resellerRoutes);
v1.use('/reseller-portal', resellerPortalRoutes);
v1.use('/reseller-app', resellerAppRoutes);
// Reseller app phase 3: cash bags, carriers and the carrier app.
v1.use('/carrier-app', carrierAppRoutes);
v1.use('/cash-bags', cashBagRoutes);
v1.use('/carriers', carrierRoutes);

// §20 APIs & Integrations
v1.use('/integrations', ...adminIpAllowlist, integrationRoutes);

// §21 AI Customer Support
v1.use('/support', supportConversationRoutes);
v1.use('/noc-ai', nocAiRoutes);

// WireGuard user-access tunnels (§6) — beside work-orders
v1.use('/wg-peers', wgPeerRoutes);

// GraphQL subscriptions stream over text/event-stream: they get the SSE
// limiter, the concurrent-stream caps and a bounded lifetime (GQL-06).
v1.use('/graphql', authenticate, orgScope, streamGuard({ when: isEventStream }), graphqlMiddleware);

// Every v1 route authenticates unless it is a reviewed public route (SEC-22).
applyDefaultDeny(v1);

app.use('/api/v1', v1);
app.use('/metrics', metricsRoutes);

// ---------------------------------------------------------------------------
// API documentation (Swagger UI)
// ---------------------------------------------------------------------------
const { registerHooks } = require('./services/notificationHooks');
registerHooks();
// Automation rules run on business events (ASY-36).
require('./services/automationActions').registerAutomationTriggers();

const { mountApiDocs } = require('./utils/openapi');
mountApiDocs(app);

// ---------------------------------------------------------------------------
// Static admin dashboard — served from frontend/dist/ (React build output)
// ---------------------------------------------------------------------------
// Hashed assets are immutable and served precompressed (FE-21).
const { staticAssets } = require('./middleware/staticAssets');
const frontendAssets = staticAssets(path.join(__dirname, '..', 'frontend', 'dist'));
// The customer's signing page (/firmar/<token>): the token is a credential, so
// the page sends no Referer (its scripts and API calls would otherwise carry
// the full URL to the proxy's access log) and is never cached or indexed.
app.use('/firmar', (req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', NO_STORE);
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  next();
});
app.use('/assets', frontendAssets.assets);
app.use(frontendAssets.spa);

// Under the customer portal's own name, the front page is the portal's sign-in.
app.use(portalDomain.redirect);

// Customer-facing addresses get the page with a neutral title and icon (see
// staticAssets.js).
app.get(/^\/(portal|firmar)(\/|$)/, frontendAssets.portalPage);

// SPA fallback: any non-API GET that doesn't match a file → serve index.html.
// Only the whole first segment is excluded, so a page whose address merely
// starts with those letters (/api-tokens) still loads on a refresh.
app.get(/^\/(?!(?:api|metrics|health|healthz)(?:\/|$))/, (req, res, next) => {
  const indexPath = path.join(__dirname, '..', 'frontend', 'dist', 'index.html');
  res.sendFile(indexPath, (err) => {
    if (err) next(); // fall through to 404
  });
});

// ---------------------------------------------------------------------------
// Error tracking — Sentry error handler (must come after all routes and
// before the application's own error handlers)
// ---------------------------------------------------------------------------
errorTracking.setupExpressErrorHandler(app);

// ---------------------------------------------------------------------------
// 404 handler
// ---------------------------------------------------------------------------
app.use((req, res) => {
  res.setHeader('Cache-Control', NO_STORE);
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'Route not found',
      ...(req.id && { requestId: req.id }),
    },
  });
});

// ---------------------------------------------------------------------------
// Global error handler
// ---------------------------------------------------------------------------
app.use((err, req, res, _next) => {
  // Helper — include requestId in every error response for traceability
  const errorBody = (code, message, extras) => ({
    error: {
      code,
      message,
      ...extras,
      ...(req.id && { requestId: req.id }),
    },
  });

  // Handle MySQL trigger errors (SQLSTATE 45000)
  if (err.code === 'ER_SIGNAL_EXCEPTION' || err.errno === 1644) {
    return res.status(422).json(
      errorBody('DB_RULE_VIOLATION', err.sqlMessage || err.message),
    );
  }

  // Handle MySQL duplicate key errors
  if (err.code === 'ER_DUP_ENTRY' || err.errno === 1062) {
    return res.status(409).json(
      errorBody('CONFLICT', 'A record with that value already exists'),
    );
  }

  // Handle MySQL FK constraint errors
  if (err.code === 'ER_NO_REFERENCED_ROW_2' || err.errno === 1452) {
    return res.status(422).json(
      errorBody('FK_VIOLATION', 'Referenced record does not exist'),
    );
  }

  // Handle malformed JSON written to a JSON-typed column. Defense-in-depth:
  // request bodies are no longer HTML-entity-encoded on input (see the
  // security-posture comment above app.use(firerelay)), so this should not
  // be reachable via normal client input anymore, but guards any future
  // caller that sends a non-well-formed JSON string to a JSON column.
  if (err.code === 'ER_INVALID_JSON_TEXT' || err.errno === 3140) {
    return res.status(422).json(
      errorBody('INVALID_JSON', 'One or more fields contain malformed JSON', { detail: err.sqlMessage || err.message }),
    );
  }

  // Handle database connectivity errors — return 503 so clients (and load
  // balancers) can distinguish "server is broken" from "DB is unreachable".
  // ECONNREFUSED / ENOTFOUND / ETIMEDOUT / ECONNRESET cover the case where
  // MySQL/MariaDB is not running or the DB_HOST is wrong.
  // ER_ACCESS_DENIED_ERROR covers bad DB_USER / DB_PASSWORD credentials.
  // ER_NO_SUCH_TABLE covers the case where migrations have not been run yet.
  const DB_CONNECT_CODES = new Set([
    'ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET',
  ]);
  if (DB_CONNECT_CODES.has(err.code)) {
    logger.error({ err, requestId: req.id }, 'Database unreachable');
    return res.status(503).json(
      errorBody('DB_UNAVAILABLE', 'Database is unreachable. Check that MySQL/MariaDB is running and that DB_HOST, DB_USER, DB_PASSWORD, and DB_NAME are correctly set in your .env file.'),
    );
  }
  if (err.code === 'ER_ACCESS_DENIED_ERROR' || err.errno === 1045) {
    logger.error({ err, requestId: req.id }, 'Database authentication failed');
    return res.status(503).json(
      errorBody('DB_AUTH_ERROR', 'Database authentication failed. Check DB_USER and DB_PASSWORD in your .env file.'),
    );
  }
  if (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146) {
    logger.error({ err, requestId: req.id }, 'Database table missing — migrations may not have been run');
    return res.status(503).json(
      errorBody('DB_MIGRATIONS_REQUIRED', 'A required database table is missing. Run `pnpm run migrate` to apply all migrations, then `pnpm run seed` to seed default data.'),
    );
  }

  // Row-lock contention. Reachable since guarded updates hold a row lock across
  // several statements (crudController transactionalWrites) and contend with
  // stamping, REP and add-item on the same invoice. The loser is NOT a server
  // fault and the request is safely retryable — reporting it as a raw 500
  // buries a routine, self-resolving condition in the unhandled-error stream
  // with no hint to the operator.
  if (err.code === 'ER_LOCK_WAIT_TIMEOUT' || err.errno === 1205
      || err.code === 'ER_LOCK_DEADLOCK' || err.errno === 1213) {
    logger.warn({ err: err.code, requestId: req.id }, 'Row lock contention — client should retry');
    return res.status(409).json(
      errorBody('LOCK_CONTENTION', 'This record is being modified by another operation. Nothing was changed — try again.'),
    );
  }

  if (err instanceof AppError) {
    return res.status(err.statusCode).json(
      errorBody(err.code, err.message, err.details ? { details: err.details } : undefined),
    );
  }

  // body-parser's own client errors (malformed JSON, a body over the limit)
  // are the caller's mistake: they used to be reported as INTERNAL_ERROR,
  // logged as unhandled and sent to Sentry (SEC-20).
  if (err.expose === true && err.statusCode >= 400 && err.statusCode < 500) {
    const tooLarge = err.type === 'entity.too.large' || err.statusCode === 413;
    return res.status(err.statusCode).json(
      errorBody(tooLarge ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
        tooLarge ? 'Request body is too large' : 'Request body could not be parsed'),
    );
  }

  // Unexpected errors
  logger.error({ err, requestId: req.id }, 'Unhandled error');
  errorTracking.captureException(err, { requestId: req.id });
  const statusCode = err.statusCode || 500;
  res.status(statusCode).json(
    errorBody(
      'INTERNAL_ERROR',
      config.env === 'production' ? 'Internal server error' : err.message,
    ),
  );
});

module.exports = app;
