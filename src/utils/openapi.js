// =============================================================================
// VigaBSS — OpenAPI Spec Generator
// =============================================================================
// Auto-generates an OpenAPI 3.1 spec from the registered routes and schemas.
// Serves Swagger UI at /api/docs and raw spec at /api/docs/openapi.json.
// =============================================================================

const fs = require('fs');
const path = require('path');
const product = require('../product');
const { tableRowSchema } = require('./tableRowSchema');
const { cashBagPaths } = require('./openapiCashBags');
const { settlementPaths } = require('./openapiSettlements');
const { moneyTieOutPaths } = require('./openapiMoneyTieOut');
const { supportPaths } = require('./openapiSupport');

/**
 * Build OpenAPI spec from routes and schema files.
 */
function generateSpec() {
  const schemaDir = path.join(__dirname, '../middleware/schemas');
  const schemas = {};

  // Load all schema files and convert to OpenAPI format
  if (fs.existsSync(schemaDir)) {
    // Sort so component schema order is deterministic across filesystems
    // (readdir order differs between Windows and Linux → spec-drift CI failures)
    for (const file of fs.readdirSync(schemaDir).filter(f => f.endsWith('.js')).sort()) {
      const name = file.replace('.js', '');
      const mod = require(path.join(schemaDir, file));
      for (const [key, schema] of Object.entries(mod)) {
        schemas[`${name}_${key}`] = convertSchemaToOpenApi(schema);
      }
    }
  }

  return {
    openapi: '3.1.0',
    info: {
      title: `${product.name} API`,
      version: product.version,
      description: 'Open source ISP management — customers, plans, billing, and network monitoring, with Mexican fiscal compliance (CFDI 4.0) enabled for MX organizations and omitted in global mode.',
      license: { name: 'MIT', url: 'https://opensource.org/licenses/MIT' },
    },
    servers: [
      { url: '/api/v1', description: 'VigaBSS API (v1)' },
    ],
    tags: [
      { name: 'Auth', description: 'Authentication and user management' },
      { name: 'Organizations', description: 'Organization management' },
      { name: 'Users', description: 'User management' },
      { name: 'Roles', description: 'Role and permission management' },
      { name: 'Two-Factor', description: 'TOTP two-factor authentication' },
      { name: 'API Tokens', description: 'API token management' },
      { name: 'Clients', description: 'Client management' },
      { name: 'Client Groups', description: 'Family/account grouping (shared billing)' },
      { name: 'Leads', description: 'Lead capture and prospect pipeline' },
      { name: 'Service Orders', description: 'Service order workflow — new → in_process → done, or cancelled' },
      { name: 'Win-back Campaigns', description: 'Win-back campaigns for cancelled customers' },
      { name: 'Lifecycle', description: 'Customer lifecycle analytics — monthly churn' },
      { name: 'Contracts', description: 'Contract management' },
      { name: 'Plans', description: 'Service plan management' },
      { name: 'Invoices', description: 'Invoice management' },
      { name: 'Payments', description: 'Payment management' },
      { name: 'Credit Notes', description: 'Credit note management' },
      { name: 'Quotes', description: 'Quote management' },
      { name: 'Billing', description: 'Billing workflow — periods, invoices, payments' },
      { name: 'Bulk', description: 'Bulk/batch operations' },
      { name: 'CFDI', description: 'Mexican fiscal compliance — XML generation, PAC stamping, cancellation' },
      { name: 'CFDI Documents', description: 'CFDI document CRUD' },
      { name: 'SAT Catalogs', description: 'SAT tax authority reference catalogs' },
      { name: 'Facturas Publicas', description: 'Public invoice (factura pública) management' },
      { name: 'CSD Certificates', description: 'Digital seal certificate management' },
      { name: 'PAC Providers', description: 'PAC provider configuration' },
      { name: 'Suspension', description: 'Contract suspension and reconnection' },
      { name: 'Suspension Rules', description: 'Auto-suspension rule configuration' },
      { name: 'Devices', description: 'Network device management' },
      { name: 'NAS', description: 'Network Access Server management' },
      { name: 'RADIUS', description: 'RADIUS account management' },
      { name: 'SNMP Profiles', description: 'SNMP polling profile management' },
      { name: 'Network Health', description: 'Network health snapshots' },
      { name: 'Network Links', description: 'Network link management' },
      { name: 'IP Pools', description: 'IP address pool management' },
      { name: 'IP Assignments', description: 'IP address assignments' },
      { name: 'VLANs', description: 'VLAN management' },
      { name: 'Speed Tests', description: 'Speed test results' },
      { name: 'Connection Logs', description: 'RADIUS accounting logs' },
      { name: 'Device Config Backups', description: 'Device configuration backups' },
      { name: 'Sites', description: 'Physical site management' },
      { name: 'Service Areas', description: 'Service area management' },
      { name: 'Coverage Zones', description: 'Coverage zone management' },
      { name: 'Tickets', description: 'Support ticket management' },
      { name: 'Interactions', description: 'Client interaction log and activity timeline' },
      { name: 'Follow-up Reminders', description: 'Scheduled client follow-ups with automated due notifications' },
      { name: 'Satisfaction Surveys', description: 'NPS / CSAT surveys and metrics' },
      { name: 'Escalations', description: 'Ticket escalation management for unresolved issues' },
      { name: 'SLA Definitions', description: 'Service level agreement definitions' },
      { name: 'Alerts', description: 'Alert rules and event history' },
      { name: 'Outages', description: 'Outage tracking' },
      { name: 'Events', description: 'Server-Sent Events for real-time updates' },
      { name: 'Dashboard', description: 'Aggregated metrics and KPIs' },
      { name: 'Reports', description: 'Report generation' },
      { name: 'Usage', description: 'Data usage tracking' },
      { name: 'Checkout', description: 'Self-service checkout' },
      { name: 'Expenses', description: 'Expense tracking' },
      { name: 'Revenue Summary', description: 'Revenue summaries' },
      { name: 'Scheduled Tasks', description: 'Cron task management' },
      { name: 'Warehouses', description: 'Warehouse management' },
      { name: 'Inventory', description: 'Inventory and stock management' },
      { name: 'Webhooks', description: 'Webhook subscription management' },
      { name: 'Payment Gateways', description: 'Payment gateway configuration' },
      { name: 'Payment Transactions', description: 'Payment transaction history' },
      { name: 'Payment Webhooks', description: 'Payment provider webhooks' },
      { name: 'Recurring Payments', description: 'Recurring payment profiles' },
      { name: 'Promotions', description: 'Promotion and coupon management' },
      { name: 'Tax Rules', description: 'Regional tax rule configuration' },
      { name: 'Tax Rates', description: 'Tax rate configuration' },
      { name: 'Settings', description: 'Organization settings' },
      { name: 'Audit Logs', description: 'Audit trail' },
      { name: 'Export', description: 'CSV export of data' },
      { name: 'Import', description: 'Bulk CSV import' },
      { name: 'PDF', description: 'PDF document generation' },
      { name: 'Metrics', description: 'Prometheus metrics' },
      { name: 'FireRelay', description: 'Multi-node cluster management' },
      { name: 'Regulatory', description: 'Regulatory compliance filings' },
      { name: 'SNII Reporting MX', description: 'MX-only, interactive-member preparation and immutable evidence workflow for restricted SNII infrastructure data; never automatic filing or certification' },
      { name: 'PROFECO Complaints', description: 'PROFECO consumer complaint register and export' },
      { name: 'Communication', description: 'Bulk campaigns, delivery tracking, and DND preferences — §1.4' },
      { name: 'AI Assistant', description: 'AI reply assistant — policy, providers, phrase library, reply generation, audit logs' },
      { name: 'DSAR', description: 'Data subject access requests (LFPDPPP / GDPR)' },
      { name: 'DR Drill', description: 'Disaster-recovery drill status' },
      { name: 'Invoice Settings', description: 'Per-org invoice branding — logo, color, footer legal text, payment instructions — §2.2B' },
      { name: 'Email Settings', description: 'Per-org outbound SMTP configuration — password never returned, write-only three-state contract' },
      { name: 'Late Fee Rules', description: 'Configurable late fee rules applied to overdue invoices — §2.2B' },
      { name: 'Payment Reminders', description: 'Automated payment reminder schedule settings — §2.2B' },
      { name: 'Payment Plans', description: 'Payment plan / installment management for overdue invoices — §2.3' },
      { name: 'Cash Reconciliation', description: 'Field agent cash collection reconciliation sessions — §2.3' },
      { name: 'Money Tie-out', description: "A month's collections tied to the bank: bank accounts, the safe and the cash still on its way" },
      { name: 'Refund Requests', description: 'Refund request workflow — create, review, and process refunds — §2.5.1' },
      { name: 'Billing Disputes', description: 'Dispute tracking with evidence attachment — §2.5.2' },
      { name: 'Chargebacks', description: 'Chargeback management with gateway webhook integration — §2.5.3' },
      { name: 'Billing Adjustments', description: 'Billing adjustment log with audit trail — §2.5.4' },
      { name: 'Subscriber Certificates', description: 'EAP-TLS subscriber certificate metadata registry — §3.1' },
      { name: 'PPPoE Service Profiles', description: 'PPPoE service profile management — MTU, DNS, rate-limit, address-list — §4B' },
      { name: 'PPPoE', description: 'PPPoE diagnostics (auth failures, MTU issues) and M2M event log ingest — §4B' },
      { name: 'DHCP Servers', description: 'DHCP server integrations (ISC Kea, MikroTik) and static reservations — §5.1. Reservations are records only: they are not pushed to the DHCP server or router (TNA-40).' },
      { name: 'NAT Management', description: 'CGNAT/NAT pool management — §5.1' },
      { name: 'PTR Records', description: 'Reverse DNS PTR record management — §5.1' },
      { name: 'IPv6 Management', description: 'DHCPv6, SLAAC, RA management, RA Guard, subnet visualization — §5.2' },
      { name: 'Transition Mechanisms', description: 'IPv6 transition mechanisms: 6rd, DS-Lite, MAP-E/MAP-T, 464XLAT — §5.4' },
      { name: 'Device Groups', description: 'Device group management — logical grouping by type/location/region/OLT — §6.1' },
      { name: 'Discovery Scans', description: 'Network device discovery via SNMP scan — §6.1' },
      { name: 'SNMP Traps', description: 'Privacy-scoped unsolicited SNMP trap metadata and privileged varbind detail' },
      { name: 'Trap Forwarding Rules', description: 'SNMP trap forwarding rule management — §6.1' },
      { name: 'SNMP Metrics', description: 'Bandwidth graphs, top talkers, interface utilization, error counters — §6.2/6.3' },
      { name: 'Config Templates', description: 'Configuration template management — §6.6' },
      { name: 'Config Backup Schedules', description: 'Per-device/org backup schedule management — §6.6' },
      { name: 'Config Compliance Rules', description: 'Configuration compliance rules and audit — §6.6' },
      { name: 'OLT Management', description: 'FTTH OLT device management: PON ports, chassis metrics, splitter inventory, vendor capabilities — §7.1' },
      { name: 'ONU Management', description: 'FTTH ONU provisioning, profiles, optical diagnostics, whitelist, OMCI/Wi-Fi config, firmware jobs — §7.2' },
      { name: 'CPE Management', description: 'CWMP/TR-069 CPE device registry, task queue, firmware versions and campaigns — §8.1' },
      { name: 'CPE Profiles', description: 'CPE provisioning profile templates with inheritance, parameter mappings, vendor seeds — §8.2' },
      { name: 'Wireless AP Sectors', description: 'AP sector RF configuration management — azimuth, frequency, channel, power, encryption — §9.1' },
      { name: 'Wireless Channel Plans', description: 'AP channel assignment registry per site for frequency conflict avoidance — §9.1' },
      { name: 'Wireless Clients', description: 'Wireless CPE client session snapshots per AP poll — §9.1' },
      { name: 'Wireless Channel Interference', description: 'Detected RF channel interference records per sector/site — §9.1' },
      { name: 'AP Command Jobs', description: 'AP remote command jobs for power/frequency/reboot adjustments — §9.1' },
      { name: 'PTP Links', description: 'PTP/PTMP link monitoring — signal, modulation, throughput, failover state — §9.2' },
      { name: 'Link Planning', description: 'Link budget calculator — haversine distance, FSPL, Fresnel zone, saved runs — §9.2' },
      { name: 'RF Metrics', description: 'RF metric dashboards — noise floor, air utilization, GPS sync, signal distribution — §9.3' },
      { name: 'Spectrum Scans', description: 'AP spectrum scan results — raw scan data, peak interference, channel recommendations — §9.3' },
      { name: 'Quality Classes', description: 'QoS priority class registry (VoIP/Video/Web/Download) with DSCP marks and MikroTik queue kind — §10.1' },
      { name: 'Queue Tree Nodes', description: 'Hierarchical queue tree node definitions (MikroTik Queue Tree / Simple Queue) with export to RouterOS script — §10.1' },
      { name: 'Rate Limit Templates', description: 'Named rate-limit templates per service type (PPPoE/DHCP/hotspot) with vendor-specific rate-string generation — §10.2' },
      { name: 'Protocol Shaping Rules', description: 'Per-protocol/port traffic shaping rules (torrent throttling, VoIP priority) with MikroTik mangle export — §10.2' },
      { name: 'Data Packs', description: 'Add-on data pack catalog: pricing, GB allowance, validity — §10.3' },
      { name: 'Data Rollover', description: 'Monthly unused-data carry-forward balances per subscriber contract — §10.3' },
      { name: 'Interface QoS Policies', description: 'Per-interface hierarchical QoS policy bindings (HTB/CBQ/HFSC/PCQ) — §10.4' },
      { name: 'MPLS VLAN Prioritization', description: 'MPLS EXP / 802.1p CoS / DSCP re-marking rules — §10.4' },
      { name: 'DSCP Marking Policies', description: 'DSCP/ToS marking policy catalog with MikroTik mangle export — §10.4' },
      { name: 'Bandwidth Test Servers', description: 'iperf3 / speedtest node registry for subscriber speed testing — §10.4' },
      { name: 'Subscriber Speed Test Jobs', description: 'Scheduled and on-demand per-subscriber speed test job queue — §10.4' },
      { name: 'Portal Auth', description: 'Client self-service portal authentication — login, refresh, logout, password change — §11' },
      { name: 'Portal Dashboard', description: 'Portal account overview: plan, balance, session status, usage graph — §11.1' },
      { name: 'Portal Billing', description: 'Portal invoice history, PDF/CFDI download, online payment, payment history — §11.2' },
      { name: 'Portal Service Requests', description: 'Self-service requests: plan upgrade, Wi-Fi/PPPoE password change, static IP, cancellation, visit schedule — §11.3' },
      { name: 'Portal Support', description: 'Portal support: tickets, knowledge base, callback request, speed test, AI chatbot — §11.4' },
      { name: 'Portal Push', description: 'Web Push notification subscription management — §11.5' },
      { name: 'NOC Dashboard', description: 'Network Operations Center dashboard — health, alarms, outages, ticket queue, SLA compliance — §12.2' },
      { name: 'Work Orders', description: 'Field work order management with GPS scheduling and material tracking — §12.3' },
      { name: 'Notifications', description: 'Staff in-app notifications (personal: always scoped to the authenticated user)' },
      { name: 'Technician Tracking', description: 'Real-time technician GPS breadcrumbs, last-known positions, and route optimization — §12.3' },
      { name: 'Topology Map', description: 'Network topology map — device graph, link utilization, geographic layers, geofences, dependency analysis — §13' },
      { name: 'Inventory & Asset Management', description: 'Vendor management, purchase orders, asset tracking, assignments, and RMA workflow' },
      { name: 'Analytics Dashboard', description: 'Drag/drop analytics dashboard — §15.5' },
      { name: 'Regulatory Compliance MX', description: '§16 consent, DSAR workflow, identity verification, gov data requests' },
      { name: 'Numbering Management', description: '§16.4 phone number inventory, portability, numbering blocks' },
      { name: 'Universal Service', description: '§16.6 USO obligations and rural coverage reporting' },
      { name: 'Consumer Protection MX', description: '§16.7 service modification notices and contract templates (MX)' },
      { name: 'Data Residency', description: '§16.8 data localization and residency compliance config' },
      { name: 'Security', description: '§17 security & access control — WebAuthn, IP allowlist, password policy, firewall, DDoS, DNS blocklists, CPE scans, encryption keys, data masking, secure deletion, webhook signing' },
      { name: 'Automation', description: '§18.1 workflow automation rules, batch subscriber operations, provisioning pipelines, auto-remediation' },
      { name: 'Scripting', description: '§18.2 script storage, library, execution logging (STUB — no live dispatch)' },
      { name: 'Router Drivers', description: '§18.3 vendor router API integration — MikroTik live, Cisco/Juniper/ZTE/Huawei/REST stubbed' },
      { name: 'Analytics', description: '§18.4 heuristic analytics — z-score anomaly detection, predictive failure, alert correlation, bandwidth forecast, churn scoring' },
      { name: 'Resellers', description: '§19 Multi-Tenancy / Reseller Support — hierarchy, pricing, commissions, resource allocation, and reseller portal' },
      { name: 'Reseller Portal', description: '§19.3 Reseller portal endpoints — dashboard, customer list, invoices, inventory' },
      { name: 'Reseller App', description: 'Reseller app (Punto de Venta) for users bound to a reseller — own clients, plans, and lead sign-ups' },
      { name: 'Carrier App', description: 'Carrier app (/ruta) for users in the carrier group — assigned resellers, cash bag pickup and drop-off; never an amount' },
      { name: 'Cash Bags', description: 'Numbered money bags resellers fill and carriers bring to the ISP — register, hand over, receive, void, lost' },
      { name: 'Carriers', description: 'Carrier accounts and the resellers each may visit' },
      { name: 'Integration Providers', description: '§20.2 Third-party integration provider catalog — read-only list of supported providers seeded at migration 348' },
      { name: 'Integration Connections', description: '§20.2 Per-org configured integration connections — credentials encrypted at rest, never returned in responses' },
      { name: 'AI Support', description: '§21 AI customer support — conversations, knowledge base, channel configs, diagnostics, and KPI metrics' },
      { name: 'NOC AI', description: '§21.11 NOC AI insights — alert explanation, capacity warnings, interference detection, shift summaries, runbook suggestions' },
      { name: 'WireGuard Peers', description: 'WireGuard user peer self-service, admin oversight, and network scope assignment management — §6d' },
    ],
    paths: {
      // ---- Auth ----
      '/auth/login': { post: { tags: ['Auth'], summary: 'Login', description: 'For an account with TOTP two-factor enabled no session is created and no cookies are set: the response is `{ data: { mfa_required: true, mfa_token, expires_in } }`. Complete it with POST /auth/login/2fa. Otherwise returns the token pair and user and sets the session cookies. Every attempt is written to the audit log (login_success, login_failed, account_locked); an IP blocked for repeated failures gets 429 LOGIN_IP_BLOCKED with Retry-After.', operationId: 'login', requestBody: jsonBody('auth_login'), responses: { ...r200('Token + User, or a two-factor challenge'), 429: errorResponse('Too many attempts, or the IP is blocked at sign-in (LOGIN_IP_BLOCKED)') } } },
      '/auth/login/2fa': { post: { tags: ['Auth'], summary: 'Complete a two-factor login', description: 'Exchanges the short-lived `mfa_token` from POST /auth/login (or an SSO callback) plus a 6-digit TOTP code or an XXXX-XXXX-XXXX-XXXX backup code for the session. Each TOTP step and backup code is accepted once; failures count towards the account lockout and are audited as login_mfa_failed. Returns the same body and cookies as a one-step login. A blocked IP gets 429 LOGIN_IP_BLOCKED.', operationId: 'loginTwoFactor', requestBody: typedJsonBody({ type: 'object', required: ['mfa_token', 'code'], properties: { mfa_token: { type: 'string', maxLength: 2048 }, code: { type: 'string', minLength: 4, maxLength: 24 } } }, 'Two-factor challenge and code'), responses: { ...r200('Token + User'), 401: errorResponse('Invalid or expired challenge, wrong or reused code, or locked account'), 429: errorResponse('The IP is blocked at sign-in (LOGIN_IP_BLOCKED)') } } },
      '/auth/logout': { post: { tags: ['Auth'], summary: 'Logout — revokes the presented refresh token (cookie or body) and clears auth cookies; no bearer required, so it still works after the access token expires', operationId: 'logout', requestBody: jsonBody('auth_refreshToken'), responses: r200('Message') } },
      '/auth/me': { get: { tags: ['Auth'], summary: 'Get current user profile (reseller_binding: {reseller_id, reseller_name} when the user is bound to a reseller in the active organization, else null; carrier: true when the user is in the carrier group and may use only the carrier app)', operationId: 'me', security: [{ bearerAuth: [] }], responses: r200('User') } },
      '/auth/password-reset/request': { post: { tags: ['Auth'], summary: 'Request password reset email', operationId: 'requestPasswordReset', requestBody: jsonBody('email'), responses: r200('Message') } },
      '/auth/password-reset': { post: { tags: ['Auth'], summary: 'Reset password with token', operationId: 'resetPassword', requestBody: jsonBody('token + password'), responses: r200('Message') } },
      '/auth/change-password': { post: { tags: ['Auth'], summary: 'Change password (authenticated)', operationId: 'changePassword', security: [{ bearerAuth: [] }], requestBody: jsonBody('currentPassword + newPassword'), responses: r200('Message') } },
      '/auth/verify-email': { post: { tags: ['Auth'], summary: 'Verify email with token', operationId: 'verifyEmail', requestBody: jsonBody('token'), responses: r200('Message') } },
      '/auth/verify-email/resend': { post: { tags: ['Auth'], summary: 'Resend the email verification link (authenticated); no-op if already verified', operationId: 'resendVerificationEmail', security: [{ bearerAuth: [] }], responses: r200('Message') } },
      '/auth/refresh': { post: { tags: ['Auth'], summary: 'Rotate access token using refresh token', operationId: 'refreshToken', requestBody: jsonBody('auth_refreshToken'), responses: r200('Token pair') } },
      '/auth/sessions': { get: { tags: ['Auth'], summary: "List the signed-in user's live sessions (one per sign-in); `current` marks the one whose refresh cookie came with the request", operationId: 'listAuthSessions', security: [{ bearerAuth: [] }], responses: r200('AuthSession[]') } },
      '/auth/sessions/{id}': { delete: { tags: ['Auth'], summary: 'End one of your own sessions (the whole sign-in it belongs to)', operationId: 'revokeAuthSession', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('Message'), 404: errorResponse('No such session for this user') } } },
      '/auth/switch-organization': { post: { tags: ['Auth'], summary: 'Switch the active organization for a multi-tenant user', operationId: 'switchOrganization', security: [{ bearerAuth: [] }], requestBody: jsonBody('auth_switchOrganization'), responses: { 200: { description: 'New token pair bound to the requested organization', content: { 'application/json': { schema: { type: 'object' } } } }, 403: { description: 'User is not a member of the requested organization' } } } },

      // ---- Organizations ----
      ...crudPaths('organizations', 'Organizations', 'Organization'),
      '/organizations/{id}/restore': { post: { tags: ['Organizations'], summary: 'Restore a soft-deleted organization', operationId: 'restoreOrganization', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Organization') } },
      '/organizations/{id}/settings': {
        get: { tags: ['Organizations'], summary: 'Get an organization\'s per-org settings (own org, or any org for the install operator)', operationId: 'getOrganizationSettings', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Settings map (per-org keys only)') },
      },
      '/organizations/{id}/settings/{key}': {
        put: { tags: ['Organizations'], summary: 'Update a single per-org setting (allowlisted keys only)', operationId: 'updateOrganizationSetting', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'key', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody('Setting value'), responses: r200('Settings map (per-org keys only)') },
      },
      '/organizations/{id}/quota': {
        get: { tags: ['Organizations'], summary: 'Get organization quota and usage', operationId: 'getOrganizationQuota', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Quota + usage') },
        put: { tags: ['Organizations'], summary: 'Update organization quota limits', operationId: 'updateOrganizationQuota', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('Quota limits'), responses: r200('Quota + usage') },
      },
      '/organizations/{id}/email-settings': {
        get: { tags: ['Organizations'], summary: 'List per-function outbound email identities (general/support/billing/noc; secrets masked)', operationId: 'listOrganizationEmailSettings', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('EmailSettings[]') },
      },
      '/organizations/{id}/email-settings/{function}': {
        put: { tags: ['Organizations'], summary: 'Update one function outbound email identity (write-only three-state password)', operationId: 'updateOrganizationEmailSettings', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'function', in: 'path', required: true, schema: { type: 'string', enum: ['general', 'support', 'billing', 'noc'] } }], requestBody: jsonBody('EmailSettingsUpdate'), responses: r200('EmailSettings') },
      },
      '/organizations/{id}/email-settings/{function}/test': {
        post: { tags: ['Organizations'], summary: 'Send a test email using one function identity (fallback function→general→global)', operationId: 'testOrganizationEmailSettings', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'function', in: 'path', required: true, schema: { type: 'string', enum: ['general', 'support', 'billing', 'noc'] } }], requestBody: jsonBody('EmailSettingsTest'), responses: r200('EmailTestResult') },
      },
      '/organizations/{id}/mx-profile': {
        get: { tags: ['Organizations'], summary: 'Get MX fiscal identity (emisor: RFC, razón social, régimen, C.P., CFDI series) — 404 REGION_DISABLED unless the target org is MX-locale', operationId: 'getOrganizationMxProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OrgMxProfile | null') },
        put: { tags: ['Organizations'], summary: 'Create/update MX fiscal identity (CSD lives at /csd-certificates, PAC creds at /pac-providers)', operationId: 'updateOrganizationMxProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('organizations_updateOrgMxProfile'), responses: r200('OrgMxProfile') },
      },

      // ---- Users ----
      ...crudPaths('users', 'Users', 'User'),
      '/users/{id}/permissions': {
        get: { tags: ['Users'], summary: "Resolved permission slugs for the user's active org", operationId: 'getUserPermissions', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('string[]') },
      },
      '/users/{id}/organizations': {
        get: { tags: ['Users'], summary: 'Organizations the user can access (memberships)', operationId: 'getUserOrganizations', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('UserOrganization[]') },
      },
      '/users/{id}/group': {
        patch: { tags: ['Users'], summary: "Reassign an ARCHIVED user's group without restoring (422 for active users)", operationId: 'setArchivedUserGroup', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('users_setArchivedGroup'), responses: r200('User') },
      },

      // ---- Roles ----
      '/roles': {
        get: { tags: ['Roles'], summary: 'List all roles', operationId: 'listRoles', security: [{ bearerAuth: [] }], responses: r200('Role[]') },
        post: { tags: ['Roles'], summary: 'Create a role', operationId: 'createRole', security: [{ bearerAuth: [] }], requestBody: jsonBody('roles_createRole'), responses: r201('Role') },
      },
      '/roles/{id}': {
        get: { tags: ['Roles'], summary: 'Get a role with permissions', operationId: 'getRole', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Role') },
        put: { tags: ['Roles'], summary: 'Update a role', operationId: 'updateRole', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('roles_updateRole'), responses: r200('Role') },
        delete: { tags: ['Roles'], summary: 'Delete a role', operationId: 'deleteRole', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/roles/permissions': {
        get: { tags: ['Roles'], summary: 'List all assignable permissions', operationId: 'listPermissions', security: [{ bearerAuth: [] }], responses: r200('Permission[]') },
      },
      '/roles/{id}/permissions': {
        post: { tags: ['Roles'], summary: 'Assign a permission to a role', operationId: 'assignPermission', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('permission_id'), responses: r201('Permission[]') },
        put: { tags: ['Roles'], summary: "Bulk-replace a role's entire permission set", operationId: 'setRolePermissions', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('roles_setPermissions'), responses: r200('Permission[]') },
      },
      '/roles/{id}/simple': {
        get: { tags: ['Roles'], summary: "A role's permissions as one level per area plus the sensitive switches", operationId: 'getRoleSimple', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SimpleRoleChoice') },
        put: { tags: ['Roles'], summary: "Set a role's permissions from one level per area plus the sensitive switches", operationId: 'setRoleSimple', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('roles_setSimple'), responses: r200('SimpleRoleChoice') },
      },
      '/roles/{id}/copy': {
        post: { tags: ['Roles'], summary: 'Copy a role into a new one with the same permissions', operationId: 'copyRole', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('roles_copyRole'), responses: r201('Role') },
      },
      '/roles/{id}/permissions/{permissionId}': {
        delete: { tags: ['Roles'], summary: 'Remove a permission from a role', operationId: 'removePermission', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'permissionId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },

      // ---- Two-Factor Auth ----
      '/2fa/status': { get: { tags: ['Two-Factor'], summary: 'Check 2FA status', operationId: 'twoFactorStatus', security: [{ bearerAuth: [] }], responses: r200('Status') } },
      '/2fa/setup': { post: { tags: ['Two-Factor'], summary: 'Generate TOTP secret', description: 'When 2FA is already enabled, replacing the secret disables it until re-verified, so a current `code` (TOTP or backup) or the account `password` is required (403 otherwise). API tokens are refused on every /2fa route.', operationId: 'twoFactorSetup', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', properties: { code: { type: 'string', minLength: 4, maxLength: 24 }, password: { type: 'string', maxLength: 1024 } } }, 'Re-verification, required only when 2FA is already enabled', false), responses: { ...r200('Secret + QR URI'), 403: errorResponse('2FA already enabled and no valid code/password, or API token') } } },
      '/2fa/verify': { post: { tags: ['Two-Factor'], summary: 'Verify and enable 2FA', operationId: 'twoFactorVerify', security: [{ bearerAuth: [] }], requestBody: jsonBody('code'), responses: r200('Status + backup codes') } },
      '/2fa/validate': { post: { tags: ['Two-Factor'], summary: 'Validate a 2FA code', operationId: 'twoFactorValidate', security: [{ bearerAuth: [] }], requestBody: jsonBody('code'), responses: r200('Valid') } },
      '/2fa/disable': { post: { tags: ['Two-Factor'], summary: 'Disable 2FA', operationId: 'twoFactorDisable', security: [{ bearerAuth: [] }], requestBody: jsonBody('code'), responses: r200('Status') } },
      '/2fa/backup-codes': { post: { tags: ['Two-Factor'], summary: 'Regenerate backup codes', operationId: 'twoFactorBackupCodes', security: [{ bearerAuth: [] }], requestBody: jsonBody('code'), responses: r200('Codes') } },

      // ---- API Tokens ----
      ...crudPaths('api-tokens', 'API Tokens', 'ApiToken'),
      '/api-tokens/{id}/revoke': { post: { tags: ['API Tokens'], summary: 'Revoke an API token (one-way)', operationId: 'revokeApiToken', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApiToken') } },

      // ---- Clients ----
      ...crudPaths('clients', 'Clients', 'Client'),
      '/clients/{id}/contacts': {
        get: { tags: ['Clients'], summary: 'List client contacts', operationId: 'listClientContacts', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Contact[]') },
        post: { tags: ['Clients'], summary: 'Add a contact', operationId: 'createClientContact', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clients_createContact'), responses: r201('Contact') },
      },
      '/clients/{id}/mx-profile': {
        get: { tags: ['Clients'], summary: 'Get MX fiscal profile', operationId: 'getClientMxProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('MxProfile') },
        put: { tags: ['Clients'], summary: 'Update MX fiscal profile', operationId: 'updateClientMxProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clients_updateMxProfile'), responses: r200('MxProfile') },
      },
      '/clients/{id}/contracts': { get: { tags: ['Clients'], summary: 'List client contracts', operationId: 'listClientContracts', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Contract[]') } },
      '/clients/{id}/invoices': { get: { tags: ['Clients'], summary: 'List client invoices', operationId: 'listClientInvoices', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Invoice[]') } },
      '/clients/{id}/bill-ahead': { post: { tags: ['Clients'], summary: 'Invoice the coming months of the client with the credit it holds (money paid ahead): each next billing period is invoiced at the current price and paid by the credit until none is left; the last invoice may be partly paid. Skips contracts in trial and plans that charge data overage. Needs payments.create', operationId: 'billClientAhead', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'The invoices created and the credit applied', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { applied: { type: 'number' }, invoices: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, invoice_number: { type: 'string' }, contract_id: { type: 'integer' }, period_start: { type: 'string', format: 'date' }, period_end: { type: 'string', format: 'date' }, total: { type: 'number' }, paid: { type: 'boolean' }, billed_ahead: { type: 'boolean' } } } } } } } } } } } } } },
      '/clients/{id}/open-invoices': { get: { tags: ['Clients'], summary: "List the client's payable open invoices with a computed balance_due, oldest first", operationId: 'listClientOpenInvoices', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OpenInvoiceWithBalance[]') } },
      '/clients/{id}/balance-ledger': { get: { tags: ['Clients'], summary: 'Get client balance ledger', operationId: 'getClientBalanceLedger', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('LedgerEntry[]') } },
      '/clients/{id}/portal-password': { put: { tags: ['Clients'], summary: 'Set or reset the client portal password', operationId: 'setClientPortalPassword', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('password'), responses: r200('Message') } },
      '/clients/{id}/restore': { post: { tags: ['Clients'], summary: 'Restore a soft-deleted client', operationId: 'restoreClient', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Client') } },
      '/clients/{id}/custom-fields': {
        get: { tags: ['Clients'], summary: 'List client custom fields', operationId: 'listClientCustomFields', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CustomField[]') },
        put: { tags: ['Clients'], summary: 'Create or update a custom field', operationId: 'setClientCustomField', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clients_setCustomField'), responses: r200('CustomField') },
      },
      '/clients/{id}/custom-fields/{key}': {
        delete: { tags: ['Clients'], summary: 'Delete a custom field by key', operationId: 'deleteClientCustomField', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'key', in: 'path', required: true, schema: { type: 'string' } }], responses: r204() },
      },
      '/clients/{id}/documents': {
        get: { tags: ['Clients'], summary: 'List client ID documents / photos', operationId: 'listClientDocuments', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Document[]') },
        post: { tags: ['Clients'], summary: 'Upload a client ID document / photo (multipart/form-data)', operationId: 'uploadClientDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, category: { type: 'string', enum: ['client_file', 'notification_log'] }, notes: { type: 'string' } } } } } }, responses: r201('Document') },
      },
      '/clients/{id}/documents/{fileId}': {
        delete: { tags: ['Clients'], summary: 'Delete a client document', operationId: 'deleteClientDocument', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'fileId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/clients/{id}/documents/{fileId}/download': {
        get: { tags: ['Clients'], summary: 'Download a client document', operationId: 'downloadClientDocument', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'fileId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200File('application/octet-stream') },
      },
      '/clients/{id}/geocode': { post: { tags: ['Clients'], summary: 'Geocode the client service address to GPS coordinates', operationId: 'geocodeClient', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clients_geocodeClient'), responses: r200('Client') } },
      '/clients/duplicates/scan': { get: { tags: ['Clients'], summary: 'Scan for duplicate clients by email/phone/tax_id', operationId: 'scanClientDuplicates', security: [{ bearerAuth: [] }], parameters: [{ name: 'email', in: 'query', schema: { type: 'string' } }, { name: 'phone', in: 'query', schema: { type: 'string' } }, { name: 'tax_id', in: 'query', schema: { type: 'string' } }], responses: r200('Client[]') } },
      '/clients/{id}/duplicates': { get: { tags: ['Clients'], summary: 'Find potential duplicates of this client', operationId: 'listClientDuplicates', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Client[]') } },
      '/clients/{id}/whatsapp-links': { get: { tags: ['Clients'], summary: 'WhatsApp numbers bound to the client', operationId: 'listClientWhatsappLinks', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Active WhatsApp links') } },
      '/clients/{id}/whatsapp-links/{linkId}': { delete: { tags: ['Clients'], summary: 'Revoke a WhatsApp binding (audited)', operationId: 'revokeClientWhatsappLink', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'linkId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() } },
      '/clients/{id}/merge': { post: { tags: ['Clients'], summary: 'Merge another client (source_id) into this client', operationId: 'mergeClient', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clients_mergeClient'), responses: r200('Merge result') } },

      // ---- Client Groups ----
      ...crudPaths('client-groups', 'Client Groups', 'ClientGroup'),
      '/client-groups/{id}/members': {
        get: { tags: ['Client Groups'], summary: 'List member clients of a group', operationId: 'listClientGroupMembers', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Client[]') },
        post: { tags: ['Client Groups'], summary: 'Add existing clients to the group (bulk)', operationId: 'addClientGroupMembers', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('AddGroupMembers'), responses: r200('GroupMembersResult') },
      },
      '/client-groups/{id}/members/{clientId}': {
        delete: { tags: ['Client Groups'], summary: 'Remove a client from the group', operationId: 'removeClientGroupMember', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('GroupMembersResult') },
      },
      '/client-groups/{id}/billing': { get: { tags: ['Client Groups'], summary: 'Shared-billing group: combined balance + open invoices across members', operationId: 'getClientGroupBilling', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('GroupBilling') } },
      '/client-groups/{id}/pay': { post: { tags: ['Client Groups'], summary: 'Primary pays the group balance on behalf of members (FIFO across open invoices)', description: 'One payment settles one currency. When the group has open invoices in several currencies, send currency (see payable_by_currency on GET /client-groups/{id}/billing).', operationId: 'payClientGroup', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('GroupPay'), responses: r201('GroupPaymentResult') } },
      '/client-groups/{id}/restore': { post: { tags: ['Client Groups'], summary: 'Restore a soft-deleted client group', operationId: 'restoreClientGroup', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ClientGroup') } },

      // ---- Leads (prospect pipeline) ----
      ...crudPaths('leads', 'Leads', 'Lead'),
      // Override the crudPaths-generated GET to document the optional `search`
      // query param (partial name/email/phone/company + exact id match — see
      // routes/leads.js); falls through to the generic list when omitted.
      '/leads': {
        get: { tags: ['Leads'], summary: 'List leads (optional free-text search); each row carries reseller_id and reseller_name', operationId: 'listLeads', security: [{ bearerAuth: [] }], parameters: [searchParam(), pageParam(), limitParam(), { name: 'reseller_id', in: 'query', required: false, schema: { type: 'integer' }, description: 'Only leads captured by this reseller in the reseller app' }], responses: r200('Lead[]') },
        post: { tags: ['Leads'], summary: 'Create a Lead', operationId: 'createLead', security: [{ bearerAuth: [] }], requestBody: jsonBody('Lead'), responses: r201('Lead') },
      },
      '/leads/pipeline': { get: { tags: ['Leads'], summary: 'Lead counts grouped by pipeline stage', operationId: 'getLeadPipeline', security: [{ bearerAuth: [] }], responses: r200('Pipeline counts') } },
      '/leads/{id}/feasibility': { get: { tags: ['Leads'], summary: 'Desk feasibility check: coverage-zone hit, nearest AP sectors, nearest active ODF frames for the lead coordinates', operationId: 'getLeadFeasibility', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Feasibility result') } },
      '/leads/{id}/geocode': { post: { tags: ['Leads'], summary: 'Resolve the lead address to GPS coordinates (optional body fields override the stored address)', operationId: 'geocodeLead', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('leads_geocodeLead'), responses: r200('Lead + geocode result') } },
      '/leads/{id}/restore': { post: { tags: ['Leads'], summary: 'Restore a soft-deleted lead', operationId: 'restoreLead', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Lead') } },
      '/leads/{id}/convert': { post: { tags: ['Leads'], summary: 'Convert a lead into a client', operationId: 'convertLead', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('leads_convertLead'), responses: r201('Lead + Client') } },

      // ---- Service Orders (workflow) ----
      ...crudPaths('service-orders', 'Service Orders', 'ServiceOrder'),
      // Override the crudPaths-generated GET (list is a dedicated JOIN handler
      // in routes/serviceOrders.js — carries client_name/lead_name — not the
      // generic crudController.list); POST stays exactly as crudPaths defines it.
      '/service-orders': {
        get: { tags: ['Service Orders'], summary: 'List service orders (includes client_name/lead_name from a LEFT JOIN)', operationId: 'listServiceOrders', security: [{ bearerAuth: [] }], responses: r200('ServiceOrder[]') },
        post: { tags: ['Service Orders'], summary: 'Create a ServiceOrder', operationId: 'createServiceOrder', security: [{ bearerAuth: [] }], requestBody: jsonBody('ServiceOrder'), responses: r201('ServiceOrder') },
      },
      '/service-orders/{id}/restore': { post: { tags: ['Service Orders'], summary: 'Restore a soft-deleted service order', operationId: 'restoreServiceOrder', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ServiceOrder') } },
      '/service-orders/{id}/start': { post: { tags: ['Service Orders'], summary: 'Start a service order (new -> in_process); auto-creates a pending contract and installation visit for new_install orders (MX requires an active activation document linked to the exact registered source)', operationId: 'startServiceOrder', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: serviceOrderStartResponse() } },
      '/service-orders/{id}/complete': { post: { tags: ['Service Orders'], summary: 'Complete an order; new_install uses the canonical evidence/signature activation gate and may return a recoverable network_activation warning', operationId: 'completeServiceOrder', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('serviceOrders_completeServiceOrder'), responses: r200('ServiceOrder, optional invoice, and activation network outcome') } },
      '/service-orders/{id}/cancel': { post: { tags: ['Service Orders'], summary: 'Cancel a service order; cancelling a new_install and its pending contract also requires contracts.update', operationId: 'cancelServiceOrder', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ServiceOrder') } },
      '/service-orders/{id}/tasks': {
        get: { tags: ['Service Orders'], summary: 'List onboarding checklist tasks', operationId: 'listServiceOrderTasks', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ServiceOrderTask[]') },
        post: { tags: ['Service Orders'], summary: 'Add an onboarding checklist task', operationId: 'createServiceOrderTask', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('serviceOrders_createServiceOrderTask'), responses: r201('ServiceOrderTask') },
      },
      '/service-orders/{id}/tasks/{taskId}': {
        patch: { tags: ['Service Orders'], summary: 'Update an onboarding checklist task', operationId: 'updateServiceOrderTask', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'taskId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('serviceOrders_updateServiceOrderTask'), responses: r200('ServiceOrderTask') },
      },

      // ---- Win-back Campaigns ----
      ...crudPaths('winback-campaigns', 'Win-back Campaigns', 'WinbackCampaign'),
      '/winback-campaigns/{id}/restore': { post: { tags: ['Win-back Campaigns'], summary: 'Restore a soft-deleted win-back campaign', operationId: 'restoreWinbackCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('WinbackCampaign') } },
      '/winback-campaigns/{id}/targets': { get: { tags: ['Win-back Campaigns'], summary: 'Preview cancelled-customer cohort for a campaign', operationId: 'getWinbackTargets', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Target[]') } },
      '/winback-campaigns/{id}/recipients': {
        get: { tags: ['Win-back Campaigns'], summary: 'The clients the campaign goes to (its group until a choice is saved), with who can be contacted, who was, and who came back', operationId: 'getWinbackRecipients', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('object') },
        put: { tags: ['Win-back Campaigns'], summary: 'Save exactly these clients as the campaign list (client_ids)', operationId: 'setWinbackRecipients', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('winbackCampaigns_setWinbackRecipients'), responses: r200('object') },
      },
      '/winback-campaigns/{id}/send': { post: { tags: ['Win-back Campaigns'], summary: 'Send the campaign message to the clients on its list not yet reached; consent and do-not-disturb are enforced by the message queue', operationId: 'sendWinbackCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('object'), 409: { description: 'The campaign is still sending' } } } },

      // ---- Lifecycle analytics ----
      '/lifecycle/churn': { get: { tags: ['Lifecycle'], summary: 'Monthly churn report', operationId: 'getChurnReport', security: [{ bearerAuth: [] }], parameters: [{ name: 'months', in: 'query', required: false, schema: { type: 'integer' } }], responses: r200('Churn report') } },

      // ---- Plans ----
      ...crudPaths('plans', 'Plans', 'Plan'),
      '/plans/addons/catalog': { get: { tags: ['Plans'], summary: 'Product/add-on catalog for invoice & quote generation — inventory-linked entries include quantity_on_hand (SUM of stock across the org\'s warehouses)', operationId: 'getAddonCatalog', security: [{ bearerAuth: [] }], responses: r200('PlanAddon[]') } },
      '/plans/addons': { post: { tags: ['Plans'], summary: 'Create a plan add-on catalog entry, optionally linked to an inventory item', operationId: 'createPlanAddon', security: [{ bearerAuth: [] }], requestBody: jsonBody('plans_createPlanAddon'), responses: r201('PlanAddon') } },
      '/plans/{id}/radius-attributes': { get: { tags: ['Plans'], summary: 'Preview RADIUS attributes for a plan', operationId: 'getPlanRadiusAttributes', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RadiusAttributes') } },
      '/plans/{id}/speed-windows': {
        get:  { tags: ['Plans'], summary: 'List time-based speed windows for a plan', operationId: 'listPlanSpeedWindows', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SpeedWindow[]') },
        post: { tags: ['Plans'], summary: 'Create a speed window for a plan', operationId: 'createPlanSpeedWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('plans_createSpeedWindow'), responses: r201('SpeedWindow') },
      },
      '/plans/{id}/speed-windows/{windowId}': {
        put:    { tags: ['Plans'], summary: 'Update a speed window', operationId: 'updatePlanSpeedWindow', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'windowId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('plans_createSpeedWindow'), responses: r200('SpeedWindow') },
        delete: { tags: ['Plans'], summary: 'Soft-delete a speed window', operationId: 'deletePlanSpeedWindow', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'windowId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/plans/{id}/access-windows': {
        get:  { tags: ['Plans'], summary: 'List time-based access restriction windows for a plan', operationId: 'listPlanAccessWindows', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AccessWindow[]') },
        post: { tags: ['Plans'], summary: 'Create an access window for a plan', operationId: 'createPlanAccessWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('plans_createAccessWindow'), responses: r201('AccessWindow') },
      },
      '/plans/{id}/access-windows/{windowId}': {
        put:    { tags: ['Plans'], summary: 'Update an access window', operationId: 'updatePlanAccessWindow', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'windowId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('plans_createAccessWindow'), responses: r200('AccessWindow') },
        delete: { tags: ['Plans'], summary: 'Soft-delete an access window', operationId: 'deletePlanAccessWindow', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'windowId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },

      // ---- Contracts ----
      ...withRowResponses(crudPaths('contracts', 'Contracts', 'Contract'), 'Contract'),
      '/contracts/{id}/connection-checks': {
        get: { tags: ['Contracts'], summary: 'Connection checks kept as evidence for the contract, newest first', operationId: 'listContractConnectionChecks', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('id, source, channel, ticket_id, conclusion_side, conclusion_state, summary, created_at') },
        post: { tags: ['Contracts'], summary: 'Run the connection check now and keep it as evidence, optionally on one of the client\'s tickets. A fault in our network is linked to its incident', operationId: 'keepContractConnectionCheck', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { ticket_id: { type: ['integer', 'null'] } } }, 'Options'), responses: { 201: { description: 'check_id, summary, incident_ids, path' } } },
      },
      '/network-incidents': { get: { tags: ['Topology'], summary: 'Network incidents for technicians: one per faulty line or piece of equipment of the network tree. An incident stays open when the fault clears by itself; only a technician closes it', operationId: 'listNetworkIncidents', security: [{ bearerAuth: [] }], parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['open', 'resolved'] } }], responses: r200('incidents') } },
      '/network-incidents/{id}': { get: { tags: ['Topology'], summary: 'One incident with its pattern over the last days (when it was bad, recurring or continuous) and the customers who reported it', operationId: 'getNetworkIncident', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('incident, pattern, reports[]') } },
      '/network-incidents/{id}/close': { post: { tags: ['Topology'], summary: 'Close an incident, saying what was done. The comment is rewritten for the customers who reported the fault: sent where the assistant may send by itself, otherwise left as a draft', operationId: 'closeNetworkIncident', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', required: ['comment'], properties: { comment: { type: 'string' } } }, 'Closing'), responses: r200('incident, notices') } },
      '/network-incidents/{id}/reports/{reportId}/send': { post: { tags: ['Topology'], summary: 'Approve the closing message to one customer, optionally edited, and send it', operationId: 'sendNetworkIncidentNotice', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'reportId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: typedJsonBody({ type: 'object', properties: { text: { type: 'string' }, lang: { type: 'string', description: 'The language the reviewer read and edited the draft in. Their changes are put into the customer\'s language before sending' } } }, 'Message'), responses: r200('id, notice_status, error') } },
      '/network-incidents/{id}/reports/{reportId}/draft': { get: { tags: ['Topology'], summary: 'A draft closing message as its reviewer should read it: in the language given by lang, next to what the customer will receive. Translated once per language', operationId: 'reviewNetworkIncidentNotice', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'reportId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'lang', in: 'query', schema: { type: 'string' } }], responses: r200('text, customer_text, translated') } },
      '/network-incidents/{id}/reports/{reportId}/preview': { post: { tags: ['Topology'], summary: 'What the customer would receive for a reviewer\'s edited draft: the text put into the customer\'s language. Sends and saves nothing. Sending the returned text without lang sends exactly it', operationId: 'previewNetworkIncidentNotice', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'reportId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: typedJsonBody({ type: 'object', required: ['text'], properties: { text: { type: 'string' } } }, 'Edited text'), responses: r200('customer_text') } },
      '/network-incidents/{id}/reports/{reportId}/discard': { post: { tags: ['Topology'], summary: 'Decide not to write to one customer about a closed incident', operationId: 'discardNetworkIncidentNotice', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'reportId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('id, notice_status') } },
      '/menus/mine': {
        get: { tags: ['Users'], summary: 'The sidebar menu of the signed-in user: their own, the template given to them or to their user group, or none (the standard sidebar). A menu lists page addresses only and grants no access', operationId: 'getMyMenu', security: [{ bearerAuth: [] }], responses: r200('layout, source, template, can_edit') },
        put: { tags: ['Users'], summary: 'Save the signed-in user\'s own menu: groups they name, each holding page addresses. Refused when their template is locked', operationId: 'saveMyMenu', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['layout'], properties: { layout: { type: 'object', required: ['groups'], properties: { groups: { type: 'array', items: { type: 'object', required: ['name', 'pages'], properties: { name: { type: 'string' }, pages: { type: 'array', items: { type: 'string' } } } } } } } } }, 'Menu'), responses: r200('layout, source, template, can_edit') },
        delete: { tags: ['Users'], summary: 'Drop the signed-in user\'s own menu: back to their template, or the standard sidebar', operationId: 'resetMyMenu', security: [{ bearerAuth: [] }], responses: r200('layout, source, template, can_edit') },
      },
      '/menus/templates': {
        get: { tags: ['Users'], summary: 'Menu templates of the organization, with the user groups and people each is given to', operationId: 'listMenuTemplates', security: [{ bearerAuth: [] }], responses: r200('templates') },
        post: { tags: ['Users'], summary: 'Prepare a menu as a template. Locked: the people who get it cannot change their own menu', operationId: 'createMenuTemplate', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['name', 'layout'], properties: { name: { type: 'string' }, locked: { type: 'boolean' }, layout: { type: 'object', required: ['groups'], properties: { groups: { type: 'array', items: { type: 'object', required: ['name', 'pages'], properties: { name: { type: 'string' }, pages: { type: 'array', items: { type: 'string' } } } } } } } } }, 'Template'), responses: r200('template') },
      },
      '/menus/templates/audience': { get: { tags: ['Users'], summary: 'The user groups and people a menu template can be given to', operationId: 'listMenuTemplateAudience', security: [{ bearerAuth: [] }], responses: r200('groups, people') } },
      '/menus/templates/{id}': {
        put: { tags: ['Users'], summary: 'Change a menu template', operationId: 'updateMenuTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', required: ['name', 'layout'], properties: { name: { type: 'string' }, locked: { type: 'boolean' }, layout: { type: 'object', required: ['groups'], properties: { groups: { type: 'array', items: { type: 'object', required: ['name', 'pages'], properties: { name: { type: 'string' }, pages: { type: 'array', items: { type: 'string' } } } } } } } } }, 'Template'), responses: r200('template') },
        delete: { tags: ['Users'], summary: 'Delete a menu template; the people who had it fall back to their own menu or the standard sidebar', operationId: 'deleteMenuTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('deleted') },
      },
      '/menus/templates/{id}/assignments': { put: { tags: ['Users'], summary: 'Say which user groups and people get a menu template, replacing who had it. A group or person holding another template moves to this one', operationId: 'assignMenuTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { group_ids: { type: 'array', items: { type: 'integer' } }, user_ids: { type: 'array', items: { type: 'integer' } } } }, 'Who gets it'), responses: r200('template') } },
      '/contracts/{id}/network-path': { get: { tags: ['Contracts'], summary: 'The contract\'s path through the network checked hop by hop: the customer\'s equipment, the sector or OLT, and everything above it up to the main NAS, each with its health. conclusion.side says where a fault is: backhaul, access, customer_link, customer_equipment, customer_plan, none or unknown. gaps lists what could not be checked', operationId: 'getContractNetworkPath', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('technology, plan, hops[], saturation, findings[], conclusion, reaches_main_nas, gaps[], checked_at') } },
      '/contracts/{id}/transition': { get: { tags: ['Contracts'], summary: 'Technology transition links of a contract: the contract it replaces and the contract replacing it (each id and status, or null)', operationId: 'getContractTransition', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('replaces, replaced_by') } },
      '/contracts/{id}/activation': {
        get: {
          tags: ['Contracts'],
          summary: 'Get the staged installation, bounded test, client-signature, and permanent-activation state for a contract',
          operationId: 'getContractActivationState',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: { ...activationStateResponse('Contract activation state'), 404: { description: 'Contract not found' } },
        },
      },
      '/contracts/{id}/activation/prepare': {
        post: {
          tags: ['Contracts'],
          summary: 'Prepare a pending contract, installation visit, and locale-aware customer signing document',
          operationId: 'prepareContractActivation',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          requestBody: typedJsonBody({
            type: 'object',
            properties: { assigned_to: { type: 'integer', minimum: 1 } },
            additionalProperties: false,
          }, 'Optional commissioning technician assignment', false),
          responses: { ...activationStateResponse('Contract activation state'), 404: { description: 'Contract not found' }, 422: { description: 'Contract is not pending or the technician is not assignable' } },
        },
      },
      '/contracts/{id}/activation/retry-network': {
        post: {
          tags: ['Contracts'],
          summary: 'Idempotently retry RouterOS provisioning for an already-activated contract without repeating activation or billing',
          operationId: 'retryContractNetworkActivation',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: { ...networkRetryResponse(), 404: { description: 'Contract not found' }, 422: { description: 'The previously activated PPPoE contract does not have exactly one active, provisionable RADIUS/NAS account' } },
        },
      },
      '/contracts/{id}/activation/cancel': {
        post: {
          tags: ['Contracts'],
          summary: 'Cancel a pending contract activation and fail-closed its linked installation order, visit, RADIUS access, and test window',
          operationId: 'cancelContractActivation',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: { ...activationStateResponse('Cancelled contract activation state and cancellation summary'), 404: { description: 'Contract not found' }, 422: { description: 'The contract is not pending or the activation changed concurrently' } },
        },
      },
      '/contracts/{id}/activate': {
        post: {
          tags: ['Contracts'],
          summary: 'Permanently activate after testing, handoff evidence, and the required MX contract or global acknowledgment are complete',
          operationId: 'activateContract',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          requestBody: activationBillingBody(),
          responses: { ...activationStateResponse('Activated contract state, optional invoice, and network activation outcome'), 404: { description: 'Contract or activation order not found' }, 422: { description: 'Activation prerequisite is incomplete' } },
        },
      },
      '/contracts/{id}/addons/{addonId}': {
        patch: {
          tags: ['Contracts'],
          summary: 'Change an active contract add-on: quantity, agreed unit price, end date or notes',
          operationId: 'updateContractAddon',
          security: [{ bearerAuth: [] }],
          parameters: [idParam(), { name: 'addonId', in: 'path', required: true, schema: { type: 'integer' } }],
          requestBody: jsonBody('contracts_updateContractAddon'),
          responses: { 200: { description: 'Updated add-on', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract or add-on not found' }, 422: { description: 'The add-on is not active' } },
        },
      },
      '/contracts/{id}/addons/{addonId}/cancel': {
        post: {
          tags: ['Contracts'],
          summary: 'Cancel a contract add-on so later billing periods no longer charge it; end_date is capped at today',
          operationId: 'cancelContractAddon',
          security: [{ bearerAuth: [] }],
          parameters: [idParam(), { name: 'addonId', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Cancelled add-on', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract or add-on not found' } },
        },
      },
      '/contracts/{id}/suspend': { post: { tags: ['Contracts'], summary: 'Suspend a contract and kick active RADIUS session via CoA Disconnect-Request', operationId: 'suspendContract', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('rule_id + invoice_id'), responses: { 200: { description: 'Contract suspended', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract not found' }, 422: { description: 'Contract is already suspended' } } } },
      '/contracts/{id}/unsuspend': { post: { tags: ['Contracts'], summary: 'Unsuspend a contract and restore RADIUS access via CoA-Request', operationId: 'unsuspendContract', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoice_id'), responses: { 200: { description: 'Contract unsuspended', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract not found' }, 422: { description: 'Contract is not suspended' } } } },
      '/contracts/{id}/renew': { post: { tags: ['Contracts'], summary: 'Renew a terminal contract; previously activated service returns active, while never-activated service returns pending with activation_required=true', operationId: 'renewContract', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('end_date + plan_id'), responses: { 200: { description: 'Renewal result, including activation_required and any recoverable network_activation warning', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract not found' }, 422: { description: 'Contract is not in a renewable state' } } } },
      '/contracts/{id}/terminate': { post: { tags: ['Contracts'], summary: 'Permanently terminate an active or suspended contract and send RADIUS disconnect', operationId: 'terminateContract', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Contract terminated', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract not found' }, 422: { description: 'Contract cannot be terminated from its current state' } } } },
      '/contracts/{id}/regenerate-pppoe': { post: { tags: ['Contracts'], summary: 'Regenerate (rotate) the PPPoE password for a contract’s RADIUS account; keeps the username and best-effort pushes the new secret to the NAS', operationId: 'regenerateContractPppoe', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'New PPPoE credentials', content: { 'application/json': { schema: { type: 'object' } } } }, 404: { description: 'Contract not found' }, 422: { description: 'Contract is not PPPoE or has no RADIUS account' } } } },

      // ---- Invoices ----
      ...withListParams(withRowResponses(crudPaths('invoices', 'Invoices', 'Invoice'), 'Invoice'), [clientFilterParam(), ...dateRangeParams('the issue date')]),
      '/invoices/{id}/items': {
        get: { tags: ['Invoices'], summary: 'List invoice line items', operationId: 'listInvoiceItems', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: arrayDataResponse('InvoiceItem') } },
        post: {
          tags: ['Invoices'],
          summary: 'Add invoice line item; inventory_item_id-linked lines draw down stock atomically',
          operationId: 'addInvoiceItem',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          requestBody: jsonBody('invoices_addInvoiceItem'),
          responses: {
            ...r201('InvoiceItem'),
            404: { description: 'Invoice not found' },
            422: { description: 'Validation error, cross-organization inventory_item_id, fractional quantity on an inventory-linked line (INTEGER required), or the invoice is void (INVOICE_VOID)' },
          },
        },
      },
      '/invoices/generate': { post: { tags: ['Invoices'], summary: 'Generate invoice from contract', operationId: 'generateContractInvoice', security: [{ bearerAuth: [] }], requestBody: jsonBody('contract_id (legacy) OR client_id + items[]; apply_credit (default true, migration 012): false keeps the client\'s credit off this invoice (stored as apply_client_credit = 0), otherwise the credit pays it at once — product/custom items take unit_price (or amount, from which unit_price is derived; one of the two is required, and both together must agree with quantity × unit_price); items[].inventory_item_id is optional on type:"product" lines and draws down stock in the same transaction as the invoice'), responses: r201('Invoice') } },
      '/invoices/{id}/payments': { get: { tags: ['Invoices'], summary: 'List invoice payments', operationId: 'listInvoicePayments', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: arrayDataResponse('PaymentAllocation') } } },
      '/invoices/{id}/stamp': { post: { tags: ['Invoices'], summary: 'Convert an MX-org invoice into a CFDI 4.0 and stamp it via the org PAC (stamp-later); 200 with stamped:false + stamp_error on retryable PAC failure', operationId: 'stampInvoice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoices_stampInvoice (optional uso_cfdi, forma_pago)'), responses: r200('{ cfdi_document_id, serie, uuid, sat_status, stamped }') } },
      '/invoices/{id}/receipt': {
        get: {
          tags: ['Invoices'],
          summary: 'Get thermal receipt for an invoice (plain text, 58mm or 80mm)',
          operationId: 'getInvoiceThermalReceipt',
          security: [{ bearerAuth: [] }],
          parameters: [
            idParam(),
            { name: 'width', in: 'query', schema: { type: 'string', enum: ['58', '80'] }, description: 'Printer width in mm (default: 80)' },
          ],
          responses: { 200: { description: 'Plain-text thermal receipt', content: { 'text/plain': { schema: { type: 'string' } } } } },
        },
      },

      // ---- Payments ----
      ...withListParams(withRowResponses(crudPaths('payments', 'Payments', 'Payment'), 'Payment'), [
        { name: 'reseller_id', in: 'query', required: false, schema: { type: 'integer' }, description: 'Only payments collected by this reseller in the reseller app' },
        clientFilterParam(), ...dateRangeParams('the payment date'),
        { name: 'collected_by', in: 'query', required: false, schema: { type: 'string' }, description: "Who took the money: 'staff:<user id>', 'reseller:<id>' (a reseller or collector) or 'system' (recorded by no one: a gateway, an import)" },
      ]),
      '/payments/collectors': { get: { tags: ['Payments'], summary: "Who has taken payments in the organization, for the list's collected_by filter: staff who recorded one, resellers and collectors that collected one, and whether any was recorded by no one", operationId: 'listPaymentCollectors', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Collectors', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { staff: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } } }, points: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, kind: { type: 'string', enum: ['reseller', 'collector'] } } } }, system: { type: 'boolean' } } } } } } } } } } },
      '/payments/bank-accounts': { get: { tags: ['Payments'], summary: "The organization's active bank accounts, for a payment by transfer, card or check to name the one it reached (bank_account_id on POST /payments). Needs payments.create or payments.view", operationId: 'listPaymentBankAccounts', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Active bank accounts', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, bank_name: { type: ['string', 'null'] }, account_hint: { type: ['string', 'null'] }, purpose: { type: 'string', enum: ['client_invoices', 'general_public', 'any'] } } } } } } } } } } } },
      '/payments/{id}/allocate': { post: { tags: ['Payments'], summary: 'Allocate payment to invoice', operationId: 'allocatePaymentToInvoice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('payments_allocatePayment'), responses: r201('Allocation') } },
      '/payments/{id}/allocate-auto': { post: { tags: ['Payments'], summary: 'Allocate a payment across the client\'s open invoices oldest→newest (FIFO waterfall), atomically', operationId: 'allocatePaymentAuto', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('payments_allocateAuto (optional invoice_ids — omitted = all payable invoices)'), responses: r201('{ allocations: Allocation[], remaining_credit: number }') } },
      '/payments/{id}/allocations': { get: { tags: ['Payments'], summary: 'List payment allocations', operationId: 'listPaymentAllocations', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Allocation[]') } },
      '/payments/{id}/reallocate': { post: { tags: ['Payments'], summary: 'Move a payment allocation from one invoice to another (same client only)', operationId: 'reallocatePayment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('from_invoice_id + to_invoice_id + optional amount'), responses: r201('Allocation') } },
      '/payments/{id}/reassign': { post: { tags: ['Payments'], summary: 'Reassign an unallocated payment to a different client', operationId: 'reassignPayment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('new_client_id'), responses: r200('Payment') } },
      '/payments/{id}/rep': { post: { tags: ['Payments'], summary: 'Manually generate + stamp a Complemento de Pago (REP) for one allocation (MX orgs; invoice must have a vigente PPD CFDI)', operationId: 'generatePaymentRep', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoice_id'), responses: r201('{ cfdi_document_id, uuid, sat_status, stamped, num_parcialidad }') } },
      '/payments/{id}/unapply': { post: { tags: ['Payments'], summary: 'Remove (soft-delete) a payment allocation from a specific invoice', operationId: 'unapplyPayment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoice_id'), responses: r200('UnapplyResult') } },
      '/payments/{id}/receipt': {
        get: {
          tags: ['Payments'],
          summary: 'Get thermal receipt for a payment (plain text, 58mm or 80mm)',
          operationId: 'getPaymentThermalReceipt',
          security: [{ bearerAuth: [] }],
          parameters: [
            idParam(),
            { name: 'width', in: 'query', schema: { type: 'string', enum: ['58', '80'] }, description: 'Printer width in mm (default: 80)' },
          ],
          responses: { 200: { description: 'Plain-text thermal receipt', content: { 'text/plain': { schema: { type: 'string' } } } } },
        },
      },

      // ---- Credit Notes ----
      ...withListParams(withRowResponses(crudPaths('credit-notes', 'Credit Notes', 'CreditNote'), 'CreditNote'), [clientFilterParam(), ...dateRangeParams('the issue date')]),
      '/credit-notes/{id}/stamp': { post: { tags: ['Credit Notes'], summary: 'Convert an MX-org credit note into a CFDI de Egreso (tipo E, related to the credited invoice via TipoRelacion 01) and stamp it via the org PAC; 200 with stamped:false + stamp_error on retryable PAC failure', operationId: 'stampCreditNote', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('creditNotes_stampCreditNote (optional uso_cfdi, forma_pago)'), responses: r200('{ cfdi_document_id, serie, uuid, sat_status, stamped }') } },

      // ---- Quotes ----
      ...crudPaths('quotes', 'Quotes', 'Quote'),
      '/quotes/{id}/items': {
        get: { tags: ['Quotes'], summary: 'List quote line items', operationId: 'listQuoteItems', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('QuoteItem[]') },
        post: {
          tags: ['Quotes'],
          summary: 'Add quote line item',
          operationId: 'addQuoteItem',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          requestBody: jsonBody('quotes_createQuoteItem'),
          responses: {
            ...r201('QuoteItem'),
            422: { description: 'Validation error, cross-organization inventory_item_id, or fractional quantity on an inventory-linked line (INTEGER required)' },
          },
        },
      },
      '/quotes/{id}/items/{itemId}': {
        delete: {
          tags: ['Quotes'],
          summary: 'Remove a quote line item and take it off the quote totals',
          operationId: 'removeQuoteItem',
          security: [{ bearerAuth: [] }],
          parameters: [idParam(), { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: {
            204: { description: 'Removed' },
            404: { description: 'Quote or item not found' },
            409: { description: 'The quote was already converted to an invoice' },
          },
        },
      },
      '/client-labels': {
        get: { tags: ['Clients'], summary: 'The labels this organization made up for its clients, each with how many clients carry it', operationId: 'listClientLabels', security: [{ bearerAuth: [] }], responses: r200('ClientLabel[]') },
        post: { tags: ['Clients'], summary: 'Create a client label (name, color as #rrggbb)', operationId: 'createClientLabel', security: [{ bearerAuth: [] }], requestBody: jsonBody('clientLabels_createClientLabel'), responses: { ...r201('ClientLabel'), 409: { description: 'A label with this name already exists' } } },
      },
      '/client-labels/{id}': {
        put: { tags: ['Clients'], summary: 'Rename or recolour a client label', operationId: 'updateClientLabel', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clientLabels_updateClientLabel'), responses: r200('ClientLabel') },
        delete: { tags: ['Clients'], summary: 'Delete a client label; it comes off every client that carried it', operationId: 'deleteClientLabel', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 204: { description: 'Deleted' } } },
      },
      '/clients/{id}/labels': {
        get: { tags: ['Clients'], summary: 'The labels a client carries', operationId: 'listLabelsOfClient', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ClientLabel[]') },
        put: { tags: ['Clients'], summary: 'Replace the labels a client carries with exactly these (label_ids)', operationId: 'setLabelsOfClient', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('clientLabels_setClientLabels'), responses: r200('ClientLabel[]') },
      },
      '/public/referral/{code}': {
        get: { tags: ['Public'], summary: 'Who invites and into which company, for a referral link; 404 unless the organization has referrals on', operationId: 'getReferralLink', security: [], parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }], responses: r200('object') },
        post: { tags: ['Public'], summary: 'The referral form: makes a prospect marked with the client the code names (name, and a phone or an email)', operationId: 'submitReferral', security: [], parameters: [{ name: 'code', in: 'path', required: true, schema: { type: 'string' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, address: { type: 'string' }, city: { type: 'string' } } } } } }, responses: { 201: { description: 'Received' }, 429: { description: 'The link was used too many times today' } } },
      },
      '/portal/referral': { get: { tags: ['Portal'], summary: 'The signed-in client personal referral link and what it has earned; { enabled: false } while referrals are off', operationId: 'getPortalReferral', security: [{ bearerAuth: [] }], responses: r200('object') } },
      '/invoices/{id}/discounts': { post: { tags: ['Invoices'], summary: 'Give a discount on an invoice: an amount or a percent of the subtotal, with a reason. Adds a negative line that records why and who', operationId: 'addInvoiceDiscount', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoices_documentDiscount'), responses: r201('InvoiceItem') } },
      '/invoices/{id}/discounts/{itemId}': { delete: { tags: ['Invoices'], summary: 'Take a discount back from an invoice', operationId: 'removeInvoiceDiscount', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 204: { description: 'Removed' } } } },
      '/quotes/{id}/discounts': { post: { tags: ['Quotes'], summary: 'Give a discount on a quote: an amount or a percent of the subtotal, with a reason. Adds a negative line that records why and who', operationId: 'addQuoteDiscount', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoices_documentDiscount'), responses: r201('QuoteItem') } },
      '/promotions/install-options': { get: { tags: ['Promotions'], summary: 'Install promotions in force, for the new-contract form', operationId: 'listInstallPromotionOptions', security: [{ bearerAuth: [] }], responses: r200('Promotion[]') } },
      '/promotions/product-prices': { get: { tags: ['Promotions'], summary: 'Product promotions in force, with each product price before and after', operationId: 'listProductPromotionPrices', security: [{ bearerAuth: [] }], responses: r200('ProductPromotionPrice[]') } },
      '/contracts/{id}/next-billing': { get: { tags: ['Contracts'], summary: 'What the contract will be billed next: the period, the day its invoice is made, the lines and the total. Read-only', operationId: 'getContractNextBilling', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ContractNextBilling') } },
      '/contracts/{id}/promotion': { get: { tags: ['Contracts'], summary: 'The promotion terms this contract was given and how much of them is used; null when it has none', operationId: 'getContractPromotion', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ContractPromotion') } },
      '/quotes/generate': { post: { tags: ['Quotes'], summary: 'Generate a quote with line items (client_id + items[], mirrors /invoices/generate)', operationId: 'generateQuote', security: [{ bearerAuth: [] }], requestBody: jsonBody('client_id + items[] — product/custom items take unit_price (or amount, from which unit_price is derived; one of the two is required); items[].inventory_item_id is optional on type:"product" lines; carried through to quote_items with no stock drawdown (quotes never draw down — only conversion to an invoice does)'), responses: r201('Quote') } },
      '/quotes/{id}/convert-to-invoice': {
        post: {
          tags: ['Quotes'],
          summary: 'Convert an accepted quote to an invoice (idempotent — a quote can only ever convert once)',
          operationId: 'convertQuoteToInvoice',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: {
            ...r201('Invoice'),
            404: { description: 'Quote not found' },
            422: { description: "The quote's client_id/contract_id does not belong to this organization (VALIDATION_ERROR)" },
            409: { description: 'Quote is not accepted (QUOTE_NOT_ACCEPTED), or has already been converted to an invoice — see quotes.converted_invoice_id (CONVERSION_EXISTS)' },
          },
        },
      },
      '/quotes/{id}/approve': { post: { tags: ['Quotes'], summary: 'Approve a quote (sets status to accepted)', operationId: 'approveQuote', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Quote') } },
      '/quotes/{id}/reject': { post: { tags: ['Quotes'], summary: 'Reject a quote (sets status to rejected)', operationId: 'rejectQuote', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Quote') } },

      // ---- Billing ----
      '/billing/generate-period': { post: { tags: ['Billing'], summary: 'Generate billing period for a contract', operationId: 'generatePeriod', security: [{ bearerAuth: [] }], requestBody: jsonBody('contract_id'), responses: r201('BillingPeriod') } },
      '/billing/generate-invoice': { post: { tags: ['Billing'], summary: 'Generate invoice for a contract', operationId: 'generateInvoice', security: [{ bearerAuth: [] }], requestBody: jsonBody('contract_id'), responses: r201('Invoice') } },
      '/billing/tax-reports': {
        get: {
          tags: ['Billing'],
          summary: 'Export tax report (invoices, payments, or credit notes)',
          operationId: 'exportTaxReports',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'from',   in: 'query', schema: { type: 'string', format: 'date' }, description: 'Start date (inclusive)' },
            { name: 'to',     in: 'query', schema: { type: 'string', format: 'date' }, description: 'End date (inclusive)' },
            { name: 'type',   in: 'query', schema: { type: 'string', enum: ['invoices', 'payments', 'credit_notes'] }, description: 'Document type (default: invoices)' },
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['json', 'csv'] }, description: 'Output format (default: json)' },
          ],
          responses: {
            200: {
              description: 'Tax report data',
              content: {
                'application/json': { schema: { type: 'object' } },
                'text/csv': { schema: { type: 'string' } },
              },
            },
          },
        },
      },

      // ---- Bulk Operations ----
      '/bulk/invoices/void': { post: { tags: ['Bulk'], summary: 'Mass-void invoices', operationId: 'bulkVoidInvoices', security: [{ bearerAuth: [] }], requestBody: jsonBody('invoice_ids'), responses: r200('Results') } },
      '/bulk/suspend': { post: { tags: ['Bulk'], summary: 'Mass-suspend contracts (as a batch job)', description: 'Queues a suspend batch job over up to 500 of the organization\'s contracts and answers 202 with it. Progress and per-contract results: GET /batch-jobs/{id} and /batch-jobs/{id}/items.', operationId: 'bulkSuspend', security: [{ bearerAuth: [] }], requestBody: jsonBody('contract_ids + reason'), responses: r202('Queued batch job') } },
      '/bulk/email': { post: { tags: ['Bulk'], summary: 'Mass-send emails to clients', operationId: 'bulkEmail', security: [{ bearerAuth: [] }], requestBody: jsonBody('client_ids + subject + body'), responses: r200('Results') } },

      // ---- CFDI ----
      '/cfdi/generate-xml': { post: { tags: ['CFDI'], summary: 'Generate CFDI 4.0 XML', operationId: 'cfdiGenerateXml', security: [{ bearerAuth: [] }], requestBody: jsonBody('cfdi_document_id'), responses: r200('XML') } },
      '/cfdi/stamp': { post: { tags: ['CFDI'], summary: 'Stamp CFDI via PAC', operationId: 'cfdiStamp', security: [{ bearerAuth: [] }], requestBody: jsonBody('cfdi_document_id'), responses: r200('UUID + status') } },
      '/cfdi/cancel': { post: { tags: ['CFDI'], summary: 'Cancel stamped CFDI', operationId: 'cfdiCancel', security: [{ bearerAuth: [] }], requestBody: jsonBody('cfdi_document_id + reason'), responses: r200('Cancellation') } },
      '/cfdi/{id}/xml': { get: { tags: ['CFDI'], summary: 'Download CFDI XML', operationId: 'cfdiDownloadXml', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200File('application/xml') } },
      '/cfdi/{id}/cancellation-status': { get: { tags: ['CFDI'], summary: 'Ask the PAC for the SAT cancellation status of a stamped CFDI', operationId: 'cfdiCancellationStatus', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Cancellation status') } },
      '/cfdi/{id}/cancellations': { get: { tags: ['CFDI'], summary: 'List the cancellation requests recorded for a CFDI', operationId: 'cfdiListCancellations', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Cancellation[]') } },
      '/cfdi/payment-complement': { post: { tags: ['CFDI'], summary: 'Generate a payment complement (REP) for a payment applied to a PPD invoice', operationId: 'cfdiCreatePaymentComplement', security: [{ bearerAuth: [] }], requestBody: jsonBody('payment_id + invoice_id'), responses: r201('Payment complement CFDI') } },
      '/cfdi/payment-complement/{id}': { get: { tags: ['CFDI'], summary: 'Get a payment complement', operationId: 'cfdiGetPaymentComplement', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Payment complement CFDI') } },
      '/cfdi/reconciliation': { get: { tags: ['CFDI'], summary: 'Monthly CFDI vs invoice reconciliation report', operationId: 'cfdiReconciliationReport', security: [{ bearerAuth: [] }], parameters: [{ name: 'year', in: 'query', required: true, schema: { type: 'integer' } }, { name: 'month', in: 'query', required: true, schema: { type: 'integer', minimum: 1, maximum: 12 } }], responses: r200('Reconciliation report') } },
      '/cfdi/{id}/pdf': { get: { tags: ['CFDI'], summary: 'Download CFDI PDF', operationId: 'cfdiDownloadPdf', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200File('application/pdf') } },

      // ---- CFDI Documents ----
      ...withListParams(crudPaths('cfdi-documents', 'CFDI Documents', 'CfdiDocument'), [clientFilterParam(), ...dateRangeParams('the day the document was created')]),
      '/cfdi-documents/unpaid-ppd': { get: { tags: ['CFDI Documents'], summary: 'Deferred-payment (PPD) invoice CFDIs still in force whose invoice is not paid, oldest first (at most 500). One that will not be collected should be cancelled', operationId: 'listUnpaidPpdCfdis', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Unpaid PPD CFDIs', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, uuid: { type: 'string', nullable: true }, serie: { type: 'string', nullable: true }, folio: { type: 'integer', nullable: true }, stamp_date: { type: 'string', format: 'date-time', nullable: true }, total: { type: 'number' }, moneda: { type: 'string' }, receptor_rfc: { type: 'string' }, receptor_nombre: { type: 'string' }, client_id: { type: 'integer', nullable: true }, invoice_id: { type: 'integer' }, invoice_number: { type: 'string' }, invoice_status: { type: 'string' }, due_date: { type: 'string', format: 'date', nullable: true }, amount_paid: { type: 'number' }, balance: { type: 'number' }, days_open: { type: 'integer' } } } }, meta: { type: 'object', properties: { total: { type: 'integer' }, balance: { type: 'number' } } } } } } } } } } },
      '/cfdi-documents/environment': { get: { tags: ['CFDI Documents'], summary: "The organization's PAC environment and whether this install runs in production (sandbox CFDIs are not fiscally valid)", operationId: 'getCfdiEnvironment', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Fiscal environment', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { pac_environment: { type: 'string', enum: ['sandbox', 'production'] }, production_install: { type: 'boolean' } } } } } } } } } } },
      '/cfdi-documents/{id}/conceptos': { get: { tags: ['CFDI Documents'], summary: 'List the conceptos (line items) of a CFDI', operationId: 'listCfdiDocumentConceptos', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Concepto[]') } },
      '/cfdi-documents/{id}/related': { get: { tags: ['CFDI Documents'], summary: 'List the CFDIs related to this one (substitutions, credit notes, payment complements)', operationId: 'listCfdiDocumentRelated', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CfdiDocument[]') } },
      '/cfdi-documents/{id}/cancel': { post: { tags: ['CFDI Documents'], summary: 'Cancel a stamped CFDI at SAT', operationId: 'cancelCfdiDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cancellation_reason (01-04) + replacement_uuid for 01'), responses: r200('Cancellation result') } },
      '/cfdi-documents/{id}/substitute': { post: { tags: ['CFDI Documents'], summary: 'Substitute a vigente invoice CFDI: stamp a replacement for the same invoice (TipoRelacion 04), then cancel this one with motivo 01; the invoice stays open', operationId: 'substituteCfdiDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r201('Stamp result for the replacement, with the cancellation of the original') } },
      '/cfdi-documents/{id}/rebuild': { post: { tags: ['CFDI Documents'], summary: 'Rebuild an invoice draft CFDI from the invoice (new Fecha, current receptor and conceptos) and submit it; refused while the last stamp attempt may have been stamped', operationId: 'rebuildCfdiDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Stamp result for the rebuilt CFDI') } },

      // ---- SAT Catalogs ----
      '/sat-catalogs/regimen-fiscal': { get: { tags: ['SAT Catalogs'], summary: 'List fiscal regimens', operationId: 'listRegimenFiscal', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') } },
      '/sat-catalogs/uso-cfdi': { get: { tags: ['SAT Catalogs'], summary: 'List CFDI usage types', operationId: 'listUsoCfdi', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') } },
      '/sat-catalogs/forma-pago': { get: { tags: ['SAT Catalogs'], summary: 'List payment forms', operationId: 'listFormaPago', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') } },
      '/sat-catalogs/metodo-pago': { get: { tags: ['SAT Catalogs'], summary: 'List payment methods', operationId: 'listMetodoPago', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') } },
      '/sat-catalogs/tipo-comprobante': { get: { tags: ['SAT Catalogs'], summary: 'List voucher types', operationId: 'listTipoComprobante', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') } },
      '/sat-catalogs/moneda': { get: { tags: ['SAT Catalogs'], summary: 'List currencies', operationId: 'listMoneda', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') } },
      '/sat-catalogs/clave-prod-serv': { get: { tags: ['SAT Catalogs'], summary: 'Search product/service codes', operationId: 'listClaveProdServ', security: [{ bearerAuth: [] }], parameters: [searchParam()], responses: r200('Catalog[]') } },
      '/sat-catalogs/clave-unidad': { get: { tags: ['SAT Catalogs'], summary: 'Search unit codes', operationId: 'listClaveUnidad', security: [{ bearerAuth: [] }], parameters: [searchParam()], responses: r200('Catalog[]') } },

      // ---- Facturas Publicas ----
      // Explicit rather than crudPaths: there is no DELETE route (CFD-14).
      '/facturas-publicas': {
        get: { tags: ['Facturas Publicas'], summary: 'List facturas-publicas', operationId: 'listFacturaPublicas', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: r200('FacturaPublica[]') },
        post: { tags: ['Facturas Publicas'], summary: 'Create a FacturaPublica', operationId: 'createFacturaPublica', security: [{ bearerAuth: [] }], requestBody: jsonBody('FacturaPublica'), responses: { ...r201('FacturaPublica'), 422: errorResponse('A period SAT cannot file, or an invalid field') } },
      },
      '/facturas-publicas/{id}': {
        get: { tags: ['Facturas Publicas'], summary: 'Get a FacturaPublica', operationId: 'getFacturaPublica', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('FacturaPublica') },
        put: { tags: ['Facturas Publicas'], summary: 'Update a FacturaPublica', operationId: 'updateFacturaPublica', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('FacturaPublica'), responses: r200('FacturaPublica') },
      },
      '/facturas-publicas/unreported-invoices': { get: { tags: ['Facturas Publicas'], summary: 'The paid invoices that were never stamped (no CFDI of their own, in no General Public invoice) whose settling payment falls in a range of days inside one month, each with that payment: its id, day, method and SAT form of payment. Amounts are net of credit notes', operationId: 'listUnreportedInvoices', security: [{ bearerAuth: [] }], parameters: [{ name: 'date_from', in: 'query', required: true, schema: { type: 'string', format: 'date' } }, { name: 'date_to', in: 'query', required: true, schema: { type: 'string', format: 'date' } }], responses: { '200': { description: 'Invoices with their payment', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { invoice_id: { type: 'integer' }, invoice_number: { type: 'string' }, client_id: { type: ['integer', 'null'] }, client_name: { type: ['string', 'null'] }, payment_id: { type: 'integer' }, payment_date: { type: 'string', format: 'date' }, payment_method: { type: 'string' }, forma_pago: { type: 'string' }, total: { type: 'number' } } } }, meta: { type: 'object', properties: { date_from: { type: 'string', format: 'date' }, date_to: { type: 'string', format: 'date' }, periodicidad: { type: 'string' }, meses: { type: 'string' }, anio: { type: 'integer' }, invoices: { type: 'integer' }, total: { type: 'number' }, by_forma: { type: 'array', items: { type: 'object', properties: { forma_pago: { type: 'string' }, invoices: { type: 'integer' }, total: { type: 'number' } } } } } } } } } } } } } },
      '/facturas-publicas/generate': { post: { tags: ['Facturas Publicas'], summary: 'Create draft General Public invoices from the unreported invoices of a range of payment days: all of them, or only invoice_ids. With separate (the default) each form of payment gets its own draft; with separate false one draft holds them all. 422 FACTURA_PUBLICA_EMPTY when none is left to report', operationId: 'generateFacturaPublica', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['date_from', 'date_to'], properties: { date_from: { type: 'string', format: 'date' }, date_to: { type: 'string', format: 'date' }, invoice_ids: { type: 'array', items: { type: 'integer' } }, separate: { type: 'boolean' } } } } } }, responses: { '201': { description: 'The drafts', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, status: { type: 'string' }, periodicidad: { type: 'string' }, meses: { type: 'string' }, anio: { type: 'integer' }, forma_pago: { type: ['string', 'null'] }, date_from: { type: 'string', format: 'date' }, date_to: { type: 'string', format: 'date' }, invoices: { type: 'integer' }, total: { type: 'number' } } } } } } } } } } } },
      '/facturas-publicas/{id}/stamp': {
        post: { tags: ['Facturas Publicas'], summary: 'Build and stamp the factura global (CFDI to PUBLICO EN GENERAL) from the linked paid invoices', description: 'One concepto per invoice (01010101/ACT), InformacionGlobal from the record period, PUE with the predominant forma de pago. 201 when stamped, 202 when the CFDI was created but the PAC failed (retry from the CFDI page).', operationId: 'stampFacturaPublica', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r201('Stamped: { data: { stamped, cfdi_document_id, uuid } }'), ...r202('Created, stamp pending'), 409: errorResponse('Not a draft'), 422: errorResponse('Unpaid invoices, invoices with their own CFDI, empty, mixed currency, or a period SAT cannot file') } },
      },
      '/facturas-publicas/{id}/items': {
        get: { tags: ['Facturas Publicas'], summary: 'List linked invoices, with each invoice\'s number, total, currency and payment date', operationId: 'listFacturaPublicaItems', security: [{ bearerAuth: [] }], parameters: [idParam(), pageParam(), limitParam()], responses: r200('Item[]') },
        post: { tags: ['Facturas Publicas'], summary: 'Link an invoice', operationId: 'addFacturaPublicaItem', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('invoice_id'), responses: { ...r201('Item'), 404: errorResponse('Factura pública not found'), 422: errorResponse('Not a draft, or the invoice is not this organization\'s') } },
      },
      '/facturas-publicas/{id}/items/{itemId}': {
        delete: { tags: ['Facturas Publicas'], summary: 'Unlink an invoice from a draft factura pública', operationId: 'removeFacturaPublicaItem', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { ...r204(), 404: errorResponse('Factura or item not found'), 422: errorResponse('Not a draft (FACTURA_PUBLICA_NOT_DRAFT)') } },
      },
      '/facturas-publicas/{id}/items/add-eligible': {
        post: { tags: ['Facturas Publicas'], summary: 'Link every eligible invoice of the period (paid in it, no CFDI of its own, in no other factura global)', operationId: 'addEligibleFacturaPublicaItems', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ $ref: '#/components/schemas/facturasPublicas_addEligibleFacturaPublicaItems' }, 'Optional currency to restrict to'), responses: { ...r200('{ added }'), 422: errorResponse('Not a draft (FACTURA_PUBLICA_NOT_DRAFT)') } },
      },
      '/facturas-publicas/{id}/eligible-invoices': {
        get: { tags: ['Facturas Publicas'], summary: 'List invoices that may join this factura pública, with per-currency count and sum', operationId: 'listEligibleFacturaPublicaInvoices', security: [{ bearerAuth: [] }], parameters: [idParam(), pageParam(), limitParam()], responses: r200('Invoice[] with pagination, period and byCurrency meta') },
      },

      // ---- CSD Certificates ----
      ...crudPaths('csd-certificates', 'CSD Certificates', 'CsdCertificate'),
      // Upload replaces the generic create: raw .cer/.key files (base64) +
      // passphrase, parsed and validated server-side.
      '/csd-certificates/{id}/restore': { post: { tags: ['CSD Certificates'], summary: 'Restore a deleted CSD certificate', operationId: 'restoreCsdCertificate', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CsdCertificate') } },
      '/pac-providers/{id}/restore': { post: { tags: ['PAC Providers'], summary: 'Restore a deleted PAC provider', operationId: 'restorePacProvider', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('PacProvider') } },
      '/csd-certificates/{id}/activate': {
        post: { tags: ['CSD Certificates'], summary: 'Activate this certificate for signing (deactivates siblings — zero-downtime renewal)', operationId: 'activateCsdCertificate', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CsdCertificate') },
      },

      // ---- PAC Providers ----
      '/pac-providers/auto-stamp': {
        get: { tags: ['PAC Providers'], summary: 'Whether the billing run stamps each invoice it generates', operationId: 'getCfdiAutoStamp', security: [{ bearerAuth: [] }], responses: r200('{ cfdi_auto_stamp: boolean }') },
        put: { tags: ['PAC Providers'], summary: 'Turn automatic stamping of generated invoices on or off', operationId: 'setCfdiAutoStamp', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['cfdi_auto_stamp'], properties: { cfdi_auto_stamp: { type: 'boolean' } } }, 'The setting'), responses: r200('{ cfdi_auto_stamp: boolean }') },
      },
      '/pac-providers/environment': {
        get: { tags: ['PAC Providers'], summary: "The fiscal environment (sandbox|production) PACs stamp in. It follows the install's live/test switch (INSTALL_MODE) and cannot be set; a CFDI is cancelled in the environment that stamped it", operationId: 'getPacEnvironment', security: [{ bearerAuth: [] }], responses: r200('{ pac_environment, sandbox_vigente_count }') },
        put: { tags: ['PAC Providers'], summary: 'Removed: the fiscal environment follows the install mode and cannot be set', operationId: 'setPacEnvironment', deprecated: true, security: [{ bearerAuth: [] }], responses: { 409: errorResponse('FISCAL_ENVIRONMENT_FIXED') } },
      },
      ...crudPaths('pac-providers', 'PAC Providers', 'PacProvider'),

      // ---- Suspension ----
      '/suspension/logs': { get: { tags: ['Suspension'], summary: 'Suspension/reconnection history (who the engine acted on, and why)', operationId: 'suspensionLogs', security: [{ bearerAuth: [] }], responses: r200('SuspensionLog[] + meta') } },
      '/suspension/evaluate': { post: { tags: ['Suspension'], summary: 'Evaluate suspension rules', operationId: 'suspensionEvaluate', security: [{ bearerAuth: [] }], responses: r200('Contracts') } },
      '/suspension/suspend': { post: { tags: ['Suspension'], summary: 'Suspend a contract', operationId: 'suspensionSuspend', security: [{ bearerAuth: [] }], requestBody: jsonBody('contract_id'), responses: r200('Status') } },
      '/suspension/reconnect': { post: { tags: ['Suspension'], summary: 'Reconnect a suspended contract', operationId: 'suspensionReconnect', security: [{ bearerAuth: [] }], requestBody: jsonBody('contract_id'), responses: r200('Status') } },
      '/suspension/run-auto': { post: { tags: ['Suspension'], summary: 'Run auto-suspend rules', operationId: 'suspensionRunAuto', security: [{ bearerAuth: [] }], responses: r200('Results') } },

      // ---- Suspension Rules ----
      ...crudPaths('suspension-rules', 'Suspension Rules', 'SuspensionRule'),

      // ---- Devices ----
      // Hand-added to the generic list: the optional `search` (routes/devices.js).
      '/devices': (() => {
        const paths = crudPaths('devices', 'Devices', 'Device')['/devices'];
        return { ...paths, get: { ...paths.get, summary: 'List devices (optional free-text search)', parameters: [{ ...searchParam(), description: 'Part of a name, IP address, MAC address, serial number or model' }, ...paths.get.parameters] } };
      })(),
      '/devices/{id}': {
        ...crudPaths('devices', 'Devices', 'Device')['/devices/{id}'],
        // Hand-added: crudPaths() has no `patch` case (it would falsely document
        // PATCH for ~40 other resources that don't have the route). Only /devices
        // actually registers PATCH /:id (src/routes/devices.js) — used to
        // assign/clear the client_id link from the UI without a full PUT.
        patch: { tags: ['Devices'], summary: 'Partially update a device (e.g. assign/clear client_id)', operationId: 'patchDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('devices_patchDevice'), responses: r200('Device') },
      },
      '/devices/{id}/restore': { post: { tags: ['Devices'], summary: 'Restore a soft-deleted device', operationId: 'restoreDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Device') } },
      '/devices/{id}/snmp-metrics': {
        get: {
          tags: ['Devices'], summary: 'SNMP metric history of a device, newest first', operationId: 'listDeviceSnmpMetrics', security: [{ bearerAuth: [] }],
          parameters: [
            idParam(),
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 500, default: 100 } },
            { name: 'device_level', in: 'query', required: false, schema: { type: 'string', enum: ['1'] }, description: '1: device-level rows only (interface_id IS NULL)' },
          ],
          responses: r200('SnmpMetric[]'),
        },
      },
      '/devices/{id}/reboot': { post: { tags: ['Devices'], summary: 'Reboot a device via its driver/type mechanism (422 when unsupported)', operationId: 'rebootDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 202: { description: 'Reboot issued or queued: { method, status, detail }', content: { 'application/json': { schema: { type: 'object' } } } } } } },

      // ---- NAS ----
      ...crudPaths('nas', 'NAS', 'Nas'),
      '/nas/{id}/secret': { get: { tags: ['NAS'], summary: 'Read the RADIUS shared secret of a NAS (requires radius.credentials.view; NAS responses only carry has_secret)', operationId: 'getNasSecret', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('NAS RADIUS shared secret') } },
      '/nas/{id}/health': { get: { tags: ['NAS'], summary: 'Get health status for a NAS device', operationId: 'getNasHealth', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('NAS health status') } },
      '/nas/{id}/health-check': { post: { tags: ['NAS'], summary: 'Trigger manual health check probe for org NAS devices', operationId: 'triggerNasHealthCheck', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Health check results') } },
      '/nas/{id}/test-connection': { post: { tags: ['NAS'], summary: 'Test the direct RouterOS API connection to a NAS (uses its configured api_port/credentials)', operationId: 'testNasConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Connection result (version, board, identity)') } },
      '/nas/{id}/seed': { post: { tags: ['NAS'], summary: 'Seed a MikroTik NAS: configure VigaBSS RADIUS client, PPP AAA, CoA incoming, and optionally fq-codel queue types, a queue-tree skeleton, Business/Residential priority simple queues, a PPPoE server + base profile, a suspended-subscriber walled garden, and real-time/VoIP traffic prioritisation (idempotent, non-destructive)', operationId: 'seedNasDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('nas_seedNas'), responses: r200('Seed result — per-step report') } },
      '/nas/{id}/voip/refresh': { post: { tags: ['NAS'], summary: 'Reconcile the vigabss-voip RTC/VoIP address-list on this NAS from the configured provider ranges (voipRangesService). Idempotent; skips NAS without real-time priority seeded', operationId: 'refreshNasVoipRanges', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Reconcile result — added/removed/kept + sources') } },

      '/nas/{id}/realtime-priority': { delete: { tags: ['NAS'], summary: 'Remove real-time (VoIP) priority from this NAS: the mangle rules, the priority queue and the address-list entries VigaBSS added, recognised by their vigabss-* comments. Entries added to the list by hand are kept. Safe to re-run', operationId: 'removeNasRealtimePriority', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Removal result: removed, mangle, queues, addresses, kept_addresses') } },
      '/nas/tunnel-status': { get: { tags: ['NAS'], summary: 'Whether the WireGuard server is on, so a new NAS can be registered through its tunnel', operationId: 'getNasTunnelStatus', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The status', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { wireguard_enabled: { type: 'boolean' } } } } } } } } } } },
      '/nas/voip/auto-refresh': {
        get: { tags: ['NAS'], summary: 'Whether the weekly VoIP range refresh (scheduled task refresh_voip_ranges) is on for this install', operationId: 'getNasVoipAutoRefresh', security: [{ bearerAuth: [] }], responses: r200('available, enabled, cron_expression, last_run_at, last_status, can_change') },
        put: { tags: ['NAS'], summary: 'Switch the weekly VoIP range refresh on or off for the whole install. Install operator only', operationId: 'setNasVoipAutoRefresh', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } } }, 'enabled'), responses: r200('The new state') },
      },

      // ---- NAS WireGuard ----
      '/nas/{id}/use-tunnel': { post: { tags: ['NAS'], summary: 'Send this router\'s RADIUS through its WireGuard tunnel: its RADIUS client is pointed at the server\'s tunnel address (over the RouterOS API when configured, otherwise the operator does it and sends manual: true) and the router is registered by its own tunnel address', operationId: 'nasUseTunnel', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { manual: { type: 'boolean', description: 'The RADIUS server was changed on the router by hand' } } } } } }, responses: { 200: { description: 'Moved', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { ip_address: { type: 'string' }, previous_ip_address: { type: 'string' }, radius_address: { type: 'string' }, pushed: { type: 'boolean' }, other_radius_clients: { type: 'integer' } } } } } } } }, 409: errorResponse('Already through the tunnel, no tunnel, the tunnel is down, or the WireGuard server is off'), 422: errorResponse('The router has no API access: change it by hand and send manual: true'), 502: errorResponse('The router could not be reached') } } },
      '/nas/{id}/wg': { get: { tags: ['NAS'], summary: 'Get WireGuard tunnel state for a NAS (redacted — private key never returned)', operationId: 'getNasWgTunnel', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('NasWgTunnel (redacted)') } },
      '/nas/{id}/wg/bootstrap': { post: { tags: ['NAS'], summary: 'Bootstrap WireGuard on a NAS via RouterOS API; falls back to a paste-once RouterOS CLI snippet if the device is unreachable', operationId: 'bootstrapNasWg', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Bootstrap result — method:api|snippet + steps[]') } },
      '/nas/{id}/wg/discover': { post: { tags: ['NAS'], summary: 'Probe a NAS for connected subnets (read-only topology scan); returns proposed CIDRs to route through the WireGuard tunnel', operationId: 'discoverNasWgSubnets', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Proposed CIDRs and the raw RouterOS topology read', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', required: ['proposed'], properties: {
        proposed: { type: 'array', items: { type: 'string' }, description: 'Connected device subnets to route (CIDR); excludes the WG server pool, the NAS WAN/management subnet, and /32 & /128 host-routes' },
        topology: { type: 'object', description: 'Raw read-only RouterOS topology', properties: {
          interfaces: { type: 'array', items: { type: 'object', additionalProperties: true } },
          addresses: { type: 'array', items: { type: 'object', additionalProperties: true } },
          routes: { type: 'array', items: { type: 'object', additionalProperties: true } },
        } },
      } } } } } } } } } },
      '/nas/{id}/wg/routes': { put: { tags: ['NAS'], summary: 'Confirm routed CIDRs for a NAS WireGuard tunnel and re-sync the server-side peer on wg-vigabss', operationId: 'confirmNasWgRoutes', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('nas_confirmWgRoutes'), responses: r200('Updated NasWgTunnel') } },

      // ---- RADIUS ----
      ...crudPaths('radius', 'RADIUS', 'RadiusAccount'),
      '/radius/{id}/disconnect': { post: { tags: ['RADIUS'], summary: 'Disconnect PPPoE session(s) for a RADIUS account — optional body { acct_session_id, nas_ip_address } narrows the kill to one session; empty body disconnects every session', operationId: 'disconnectRadiusSession', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('Optional per-session targeting: acct_session_id + nas_ip_address'), responses: r200('Disconnect result') } },
      '/radius/contract/{contractId}': { get: { tags: ['RADIUS'], summary: 'List RADIUS accounts for a contract (response excludes the cleartext `password` column — see /credentials for that)', operationId: 'listRadiusByContract', security: [{ bearerAuth: [] }], parameters: [{ name: 'contractId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('RadiusAccount[] (no password field)') } },
      '/radius/contract/{contractId}/credentials': { get: { tags: ['RADIUS'], summary: 'View cleartext PPPoE credentials (username+password) for a contract’s RADIUS account(s); requires radius.credentials.view', operationId: 'getRadiusContractCredentials', security: [{ bearerAuth: [] }], parameters: [{ name: 'contractId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('RadiusAccount[] (includes cleartext password)') } },
      '/radius/{id}/credentials': { get: { tags: ['RADIUS'], summary: 'View cleartext PPPoE credentials (username+password) for a single RADIUS account; requires radius.credentials.view', operationId: 'getRadiusCredentials', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RadiusAccount (includes cleartext password)') } },
      '/radius/sync-freeradius': { post: { tags: ['RADIUS'], summary: 'Trigger FreeRADIUS SQL table sync (radcheck, radreply, radusergroup, radgroupcheck, radgroupreply)', operationId: 'syncFreeradiusTables', security: [{ bearerAuth: [] }], responses: r200('Sync result') } },
      '/radius/{id}/push': { post: { tags: ['RADIUS'], summary: 'Push a RADIUS subscriber (PPPoE secret) directly to its NAS RouterOS device over the API, and to every other active NAS of the organization with API credentials', description: 'data is the home NAS result; other_nas lists each other NAS as { nas_id, ok, ... } so a client who moves or lives in two places can connect through any of them. A failure on another NAS does not fail the request.', operationId: 'pushRadiusToRouter', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Push result (router secret id, created/updated)') } },
      '/radius/server-status': { get: { tags: ['RADIUS'], summary: 'Status of the embedded RADIUS server (enabled, running, ports, request counters)', operationId: 'getRadiusServerStatus', security: [{ bearerAuth: [] }], responses: r200('Embedded RADIUS server status') } },
      '/radius/{id}/routes': {
        get:  { tags: ['RADIUS'], summary: 'List per-account injected routes (Framed-Route)', operationId: 'listRadiusAccountRoutes', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RadiusAccountRoute[]') },
        post: { tags: ['RADIUS'], summary: 'Add a per-account injected route', operationId: 'createRadiusAccountRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('radius_createRoute'), responses: r201('RadiusAccountRoute') },
      },
      '/radius/{id}/routes/{routeId}': {
        put:    { tags: ['RADIUS'], summary: 'Update a per-account injected route', operationId: 'updateRadiusAccountRoute', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'routeId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('radius_updateRoute'), responses: r200('RadiusAccountRoute') },
        delete: { tags: ['RADIUS'], summary: 'Delete a per-account injected route', operationId: 'deleteRadiusAccountRoute', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'routeId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/radius/walled-garden': {
        get: { tags: ['RADIUS'], summary: 'Get org walled garden settings', operationId: 'getWalledGardenSettings', security: [{ bearerAuth: [] }], responses: r200('WalledGardenSettings') },
        put: { tags: ['RADIUS'], summary: 'Update org walled garden settings', operationId: 'updateWalledGardenSettings', security: [{ bearerAuth: [] }], requestBody: jsonBody('radius_updateWalledGarden'), responses: r200('WalledGardenSettings') },
      },
      '/radius/kick-sessions': { post: { tags: ['RADIUS'], summary: 'Trigger manual duplicate-session kick for org', operationId: 'kickDuplicateSessions', security: [{ bearerAuth: [] }], responses: r200('Kick result') } },
      '/radius/accounting/tenant': { post: { tags: ['RADIUS'], summary: 'Organization-bound FreeRADIUS accounting ingest', description: 'Requires a dedicated organization API token whose only scope is connection_logs:ingest. The NAS is resolved only inside the token organization.', operationId: 'ingestTenantRadiusAccounting', security: [{ apiKeyAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/RadiusAccountingRequest' }, 'RADIUS accounting attributes'), responses: accountingIngestResponses() } },
      '/radius/cdr': { get: { tags: ['RADIUS'], summary: 'Export CDR session records from connection_logs', operationId: 'exportRadiusCdr', security: [{ bearerAuth: [] }], parameters: [{ name: 'from', in: 'query', required: true, schema: { type: 'string', format: 'date' } }, { name: 'to', in: 'query', required: true, schema: { type: 'string', format: 'date' } }, { name: 'username', in: 'query', schema: { type: 'string' } }, { name: 'format', in: 'query', schema: { type: 'string', enum: ['json', 'csv'] } }], responses: r200('CDR rows or CSV') } },
      '/radius/coa': { post: { tags: ['RADIUS'], summary: 'Send dynamic CoA-Request to NAS for a subscriber', operationId: 'sendDynamicCoA', security: [{ bearerAuth: [] }], requestBody: jsonBody('Dynamic CoA request'), responses: r200('CoA result') } },
      '/radius/mac-move-events': { get: {
        tags: ['RADIUS'],
        summary: 'List MAC move events detected during accounting ingest',
        operationId: 'listMacMoveEvents',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: macMoveEventsResponse(),
      } },
      '/radius/sessions/disconnect-batch': { post: { tags: ['RADIUS'], summary: 'Batch force-disconnect PPPoE sessions by sessions [{acct_session_id, nas_ip_address}], bare session ID, or username — bare ids colliding across NASes are rejected as ambiguous', operationId: 'batchDisconnectSessions', security: [{ bearerAuth: [] }], requestBody: jsonBody('BatchDisconnect request'), responses: r200('BatchDisconnect result') } },

      // ---- Subscriber Certificates ----
      ...crudPaths('subscriber-certificates', 'Subscriber Certificates', 'SubscriberCertificate'),
      '/subscriber-certificates/radius-account/{radiusAccountId}': { get: { tags: ['Subscriber Certificates'], summary: 'List certificates for a RADIUS account', operationId: 'listCertsByRadiusAccount', security: [{ bearerAuth: [] }], parameters: [{ name: 'radiusAccountId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('SubscriberCertificate[]') } },
      '/subscriber-certificates/client/{clientId}': { get: { tags: ['Subscriber Certificates'], summary: 'List certificates for a client', operationId: 'listCertsByClient', security: [{ bearerAuth: [] }], parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('SubscriberCertificate[]') } },
      '/subscriber-certificates/{id}/revoke': { post: { tags: ['Subscriber Certificates'], summary: 'Revoke a subscriber certificate', operationId: 'revokeSubscriberCertificate', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('subscriberCertificates_revokeSubscriberCertificate'), responses: r200('SubscriberCertificate') } },

      // ---- SNMP Profiles ----
      ...crudPaths('snmp-profiles', 'SNMP Profiles', 'SnmpProfile'),

      // ---- Network Health ----
      '/network-health': { get: { tags: ['Network Health'], summary: 'List network health snapshots', operationId: 'listNetworkHealth', security: [{ bearerAuth: [] }], responses: r200('Snapshot[]') } },

      // ---- Network Links ----
      ...crudPaths('network-links', 'Network Links', 'NetworkLink'),

      // ---- IP Pools ----
      ...crudPaths('ip-pools', 'IP Pools', 'IpPool'),
      '/ip-pools/site-plan': { post: { tags: ['IP Pools'], summary: 'Create the three IPv6 pools of a site (business, home wireless, home fibre) from its /44', operationId: 'createSiteIpPools', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['site_id', 'network'], properties: { site_id: { type: 'integer' }, network: { type: 'string', example: '2001:db8:1000::/44' } } }, 'Site and its /44'), responses: { 201: { description: 'The pools created', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, network: { type: 'string' }, service_type: { type: 'string' }, access_technology: { type: 'string' } } } } } } } } }, 404: errorResponse('Site not found'), 409: errorResponse('One of the three blocks overlaps an existing pool; nothing was created'), 422: errorResponse('The block is not an IPv6 /44') } } },
      '/ip-networks': {
        get: { tags: ['IP Pools'], summary: 'List the networks this organization registered, and its records whose addresses it does not hold', operationId: 'listIpNetworks', security: [{ bearerAuth: [] }], responses: { 200: dataResponse('OwnIpNetworks') } },
        post: { tags: ['IP Pools'], summary: 'Register a network for this organization. The first organization to register an address has it; the answer never says who has one that is in use', operationId: 'createIpNetwork', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/ipNetworks_createIpNetwork' }, 'A network and what it is for'), responses: { 201: dataResponse('IpNetwork'), 409: errorResponse('Already in use, or already in the list'), 422: errorResponse('Not a network that can be registered') } },
      },
      '/ip-networks/{id}': {
        delete: { tags: ['IP Pools'], summary: 'Give back a network this organization registered', operationId: 'deleteIpNetwork', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 204: { description: 'Removed' }, 404: errorResponse('Not found') } },
      },
      '/ip-networks/all': {
        get: { tags: ['IP Pools'], summary: 'List every address range and the organization that has it (install operator only)', operationId: 'listAddressRanges', security: [{ bearerAuth: [] }], parameters: [{ name: 'search', in: 'query', schema: { type: 'string', maxLength: 100 }, description: 'An address, a range, a name or an organization' }], responses: { 200: dataResponse('AddressRanges'), 403: errorResponse('Not the install operator') } },
      },
      '/ip-networks/{id}/release': {
        post: { tags: ['IP Pools'], summary: 'Take a range back from the organization that has it. Its records are kept but no longer hold the addresses (install operator only)', operationId: 'releaseAddressRange', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Released', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { cidr: { type: 'string' }, organization_id: { type: 'integer' }, records: { type: 'integer', description: 'Pools, devices, routers and tunnels that no longer hold their addresses' } } } } } } } }, 403: errorResponse('Not the install operator'), 404: errorResponse('Not found'), 409: errorResponse('Part of a larger range, which has to be released instead') } },
      },
      '/ip-pools/utilization': { get: { tags: ['IP Pools'], summary: 'List utilization for all IP pools in the org', operationId: 'listIpPoolUtilization', security: [{ bearerAuth: [] }], responses: r200('IpPoolUtilization[]') } },
      '/ip-pools/{id}/utilization': { get: { tags: ['IP Pools'], summary: 'Get utilization for a single IP pool', operationId: 'getIpPoolUtilization', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('IpPoolUtilization') } },
      '/ip-pools/{id}/assign-next': { post: { tags: ['IP Pools'], summary: 'Dynamically assign the next free IP from a pool', operationId: 'assignNextFreeIp', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('Assign-next request'), responses: { 201: { description: 'IP assignment created', content: { 'application/json': { schema: { type: 'object' } } } }, ...r200('IpAssignment') } } },

      // ---- IP Assignments ----
      ...crudPaths('ip-assignments', 'IP Assignments', 'IpAssignment'),

      // ---- VLANs ----
      ...crudPaths('vlans', 'VLANs', 'Vlan'),

      // ---- Speed Tests ----
      ...crudPaths('speed-tests', 'Speed Tests', 'SpeedTest'),

      // ---- Connection Logs ----
      '/connection-logs': { get: { tags: ['Connection Logs'], summary: 'List subscriber session records', description: 'Application-ingested lifecycles are one mutable projection row per session_instance_id. Deprecated direct-SQL rows are exposed as individual legacy accounting events; they cannot reconstruct reliable per-connection lifecycle history. Non-stopped records older than the configured receipt-liveness window return state=unknown rather than being presented as currently active.', operationId: 'listConnectionLogs', security: [{ bearerAuth: [] }], parameters: sessionQueryParameters(), responses: paginatedResponse('ConnectionSession') } },
      '/connection-logs/export': { get: { tags: ['Connection Logs'], summary: 'Export subscriber session records as CSV', description: 'Requires connection_logs.export. Both UTC/offset date bounds are mandatory, the window is limited to 366 days, and results over 50,000 rows are rejected explicitly. Access is audited.', operationId: 'exportConnectionLogs', security: [{ bearerAuth: [] }], parameters: sessionExportQueryParameters(), responses: csvExportResponses('Subscriber session CSV') } },
      '/connection-logs/active': { get: { tags: ['Connection Logs'], summary: 'List recently observed active PPPoE sessions', operationId: 'listActiveRadiusSessions', security: [{ bearerAuth: [] }], parameters: activeSessionQueryParameters(), responses: paginatedResponse('ConnectionSession') } },
      '/connection-logs/active/summary': { get: { tags: ['Connection Logs'], summary: 'Active session counts grouped by NAS and port', operationId: 'getActiveSessionSummary', security: [{ bearerAuth: [] }], responses: r200('ActiveSessionSummary') } },
      '/connection-logs/binding-report': { get: { tags: ['Connection Logs'], summary: 'IP binding history export (JSON or CSV)', description: 'Requires connection_logs.export and ip_pools.binding_report. Both YYYY-MM-DD bounds are mandatory and limited to 366 days.', operationId: 'getBindingReport', security: [{ bearerAuth: [] }], parameters: bindingReportQueryParameters(), responses: r200('BindingReport[]') } },
      '/connection-logs/daily-usage': { get: { tags: ['Connection Logs'], summary: 'Daily operational usage deltas aggregated per client', description: 'UTC end-day allocation from application-ingested monotonic accounting deltas. Estimated/incomplete rollups and overlapping pending-Start or legacy accounting records set usage_complete=false and expose unverifiable_session_rows.', operationId: 'getDailyUsage', security: [{ bearerAuth: [] }], parameters: usageQueryParameters(true), responses: r200('DailyUsage[]') } },
      '/connection-logs/top-consumers': { get: { tags: ['Connection Logs'], summary: 'Top clients by operational usage deltas in a period', description: 'Rows report usage_complete=false when the period overlaps incomplete rollups, a pending application Start, or deprecated direct-SQL accounting events.', operationId: 'getTopConsumers', security: [{ bearerAuth: [] }], parameters: usageQueryParameters(false), responses: r200('TopConsumer[]') } },
      '/connection-logs/cgnat-attribution/bindings/ingest': { post: { tags: ['Connection Logs'], summary: 'Ingest privacy-minimal CGNAT allocation/release evidence', description: 'Exact-scope organization API token only: cgnat_attribution:ingest. TCP/UDP endpoint-independent public tuples only. Destination addresses, URLs, content and packet data are rejected as unknown fields. V1 has no standalone heartbeat: a quiet exporter or long-lived mapping cannot support positive attribution after its last certain allocate/release evidence horizon.', operationId: 'ingestCgnatAttributionBindings', security: [{ apiKeyAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/CgnatBindingIngestRequest' }, 'Allocation/release evidence batch; hard ceiling 1,000'), responses: { 200: dataResponse('CgnatBindingIngestResult'), 401: errorResponse('API token required'), 403: errorResponse('Exact bound collector token required'), 409: errorResponse('Conflicting replay or overlapping tuple'), 422: errorResponse('Invalid or incomplete evidence') } } },
      '/connection-logs/cgnat-attribution/exporters': {
        get: { tags: ['Connection Logs'], summary: 'List approved CGNAT exporter evidence epochs', description: 'Interactive user plus cgnat_attribution.manage. Collector tokens cannot enumerate configurations.', operationId: 'listCgnatAttributionExporters', security: [{ bearerAuth: [] }], responses: { 200: arrayDataResponse('CgnatExporterConfig'), 403: errorResponse('Interactive manage permission required') } },
        put: { tags: ['Connection Logs'], summary: 'Create, approve, or retire a CGNAT exporter evidence epoch', description: 'Interactive user plus cgnat_attribution.manage. Evidentiary fields freeze after the first event; retirement requires enabled=false and is_required=false and no open allocations. Reconfiguration/token rotation uses a versioned identity.', operationId: 'saveCgnatAttributionExporter', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/CgnatExporterConfigInput' }, 'Explicit purpose, pool, exclusive-tuple capability, and bound collector token'), responses: { 200: dataResponse('CgnatExporterConfig'), 403: errorResponse('Interactive manage permission required'), 409: errorResponse('Frozen epoch or open allocations'), 422: errorResponse('Invalid configuration') } },
      },
      '/connection-logs/cgnat-attribution/exporters/{id}/release-recovery': {
        post: { tags: ['Connection Logs'], summary: 'Approve a release-only collector for a faulted exporter epoch', description: 'Interactive cgnat_attribution.manage only. Available only when the frozen collector is no longer valid and open allocations remain. The replacement token may close existing mappings but cannot allocate; approval permanently faults the old epoch so it can never produce positive attribution.', operationId: 'approveCgnatExporterReleaseRecovery', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ $ref: '#/components/schemas/CgnatExporterReleaseRecoveryRequest' }, 'Audited incident reference and unbound exact-scope recovery token'), responses: { 200: dataResponse('CgnatExporterConfig'), 403: errorResponse('Interactive manage permission required'), 404: errorResponse('Exporter configuration not found'), 409: errorResponse('Recovery is unnecessary, already approved, or no open allocations remain'), 422: errorResponse('Invalid recovery token or request') } },
      },
      '/connection-logs/ip-attribution/lookup': { post: { tags: ['Connection Logs'], summary: 'Resolve one approved-case public-IP attribution', description: 'Interactive JWT only. Requires gov_data_requests.view and ip_attribution.view plus a same-organization processing ip_traceability case whose exact address/time and optional TCP/UDP port tuple match. IPv4: direct assignment, or CGNAT with port and protocol. IPv6: direct only, the session whose WAN address it is or whose delegated or framed prefix contains it; no port. No routine binding browser is exposed.', operationId: 'lookupIpAttribution', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/IpAttributionLookupRequest' }, 'Direct assignment omits port/protocol; shared CGNAT supplies both'), responses: { 200: dataResponse('IpAttributionLookupResult'), 403: errorResponse('Case, permission, subject, or interactive-session gate failed'), 404: errorResponse('Government data request not found'), 422: errorResponse('Invalid exact lookup') } } },
      '/connection-logs/ip-attribution/export': { post: { tags: ['Connection Logs'], summary: 'Export one approved-case public-IP attribution as CSV', description: 'Interactive JWT only. Requires gov_data_requests.view and ip_attribution.export. Access is audited before disclosure and the response carries X-Evidence-SHA256.', operationId: 'exportIpAttribution', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/IpAttributionLookupRequest' }, 'Exact approved-case lookup'), responses: csvExportResponses('One case-bound IP-attribution result') } },
      '/connection-logs/readiness': { get: { tags: ['Connection Logs'], summary: 'Get operational IP-attribution readiness', description: 'Operational evidence health, not a legal certification or proof of a human action. CGNAT detail is visible only with ip_attribution.view or cgnat_attribution.manage.', operationId: 'getConnectionLoggingReadiness', security: [{ bearerAuth: [] }], responses: { 200: dataResponse('ConnectionLoggingReadiness'), 403: errorResponse('Permission denied') } } },

      // ---- Device Config Backups ----
      ...crudPaths('device-config-backups', 'Device Config Backups', 'DeviceConfigBackup'),

      // ---- Sites ----
      ...crudPaths('sites', 'Sites', 'Site'),
      '/sites/{id}/timeline': {
        get: {
          tags: ['Sites'],
          summary: 'Unified site/tower activity timeline (work orders + outages + maintenance windows)',
          operationId: 'getSiteTimeline',
          security: [{ bearerAuth: [] }],
          parameters: [idParam(), { name: 'limit', in: 'query', required: false, schema: { type: 'integer', default: 50 } }],
          responses: r200('{ site_id, site_name, events[] }'),
        },
      },

      // ---- Service Areas ----
      ...crudPaths('service-areas', 'Service Areas', 'ServiceArea'),

      // ---- Coverage Zones ----
      ...crudPaths('coverage-zones', 'Coverage Zones', 'CoverageZone'),

      // ---- Tickets ----
      ...withRowResponses(crudPaths('tickets', 'Tickets', 'Ticket'), 'Ticket'),

      // ---- Interactions (§1.3) ----
      ...crudPaths('interactions', 'Interactions', 'Interaction'),
      '/interactions/{id}/restore': { post: { tags: ['Interactions'], summary: 'Restore a soft-deleted interaction', operationId: 'restoreInteraction', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Interaction') } },
      '/clients/{id}/timeline': { get: { tags: ['Interactions'], summary: 'Unified client activity timeline (interactions, tickets, payments, emails, SMS)', operationId: 'getClientTimeline', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } }], responses: r200('Timeline') } },

      // ---- Follow-up Reminders (§1.3) ----
      ...crudPaths('follow-up-reminders', 'Follow-up Reminders', 'FollowUpReminder'),
      '/follow-up-reminders/due': { get: { tags: ['Follow-up Reminders'], summary: 'List pending reminders that are due', operationId: 'listDueFollowUpReminders', security: [{ bearerAuth: [] }], parameters: [{ name: 'assigned_to', in: 'query', required: false, schema: { type: 'integer' } }], responses: r200('FollowUpReminder[]') } },
      '/follow-up-reminders/{id}/restore': { post: { tags: ['Follow-up Reminders'], summary: 'Restore a soft-deleted reminder', operationId: 'restoreFollowUpReminder', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('FollowUpReminder') } },
      '/follow-up-reminders/{id}/complete': { post: { tags: ['Follow-up Reminders'], summary: 'Mark a reminder as completed', operationId: 'completeFollowUpReminder', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('FollowUpReminder') } },

      // ---- Satisfaction Surveys (§1.3) ----
      ...crudPaths('satisfaction-surveys', 'Satisfaction Surveys', 'SatisfactionSurvey'),
      '/satisfaction-surveys/metrics': { get: { tags: ['Satisfaction Surveys'], summary: 'Aggregate NPS score and CSAT average', operationId: 'getSatisfactionSurveyMetrics', security: [{ bearerAuth: [] }], parameters: [{ name: 'months', in: 'query', required: false, schema: { type: 'integer' } }], responses: r200('Survey metrics') } },
      '/satisfaction-surveys/{id}/restore': { post: { tags: ['Satisfaction Surveys'], summary: 'Restore a soft-deleted survey', operationId: 'restoreSatisfactionSurvey', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SatisfactionSurvey') } },
      '/satisfaction-surveys/{id}/send': { post: { tags: ['Satisfaction Surveys'], summary: 'Send (or re-send) a survey to the client', operationId: 'sendSatisfactionSurvey', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SatisfactionSurvey') } },
      '/satisfaction-surveys/{id}/respond': { post: { tags: ['Satisfaction Surveys'], summary: 'Record the client response (NPS: 0-10, CSAT: 1-5)', operationId: 'respondSatisfactionSurvey', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('interactions_respondSurvey'), responses: r200('SatisfactionSurvey') } },

      // ---- Escalations (§1.3) ----
      '/escalations': {
        get: { tags: ['Escalations'], summary: 'List ticket escalations', operationId: 'listEscalations', security: [{ bearerAuth: [] }], responses: r200('Escalation[]') },
        post: { tags: ['Escalations'], summary: 'Escalate a ticket (level auto-increments)', operationId: 'createEscalation', security: [{ bearerAuth: [] }], requestBody: jsonBody('interactions_createEscalation'), responses: r201('Escalation') },
      },
      '/escalations/candidates': { get: { tags: ['Escalations'], summary: 'Unresolved tickets without an open escalation', operationId: 'listEscalationCandidates', security: [{ bearerAuth: [] }], parameters: [{ name: 'hours', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } }], responses: r200('Candidate[]') } },
      '/escalations/{id}': { get: { tags: ['Escalations'], summary: 'Get an escalation', operationId: 'getEscalation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Escalation') } },
      '/escalations/{id}/transition': { post: { tags: ['Escalations'], summary: 'Acknowledge or resolve an escalation', operationId: 'transitionEscalation', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('interactions_transitionEscalation'), responses: r200('Escalation') } },

      // ---- SLA Definitions ----
      ...crudPaths('sla-definitions', 'SLA Definitions', 'SlaDefinition'),

      // ---- Alerts ----
      '/alerts/rules': {
        get: { tags: ['Alerts'], summary: 'List alert rules', operationId: 'listAlertRules', security: [{ bearerAuth: [] }], responses: r200('AlertRule[]') },
        post: { tags: ['Alerts'], summary: 'Create alert rule', operationId: 'createAlertRule', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/alerts_createRule' }, 'Create alert rule'), responses: { ...r201('AlertRule'), 422: errorResponse('Invalid metric, operator, threshold, or rule fields') } },
      },
      '/alerts/rules/{id}': {
        put: { tags: ['Alerts'], summary: 'Update alert rule', operationId: 'updateAlertRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ $ref: '#/components/schemas/alerts_updateRule' }, 'Update alert rule'), responses: { ...r200('AlertRule'), 404: errorResponse('Alert rule not found in the caller organization'), 422: errorResponse('Invalid metric, operator, threshold, or rule fields') } },
        delete: { tags: ['Alerts'], summary: 'Delete alert rule', operationId: 'deleteAlertRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/alerts/events': { get: { tags: ['Alerts'], summary: 'Alert event history', operationId: 'listAlertEvents', security: [{ bearerAuth: [] }], responses: r200('AlertEvent[]') } },
      '/alerts/events/{id}/acknowledge': { post: { tags: ['Alerts'], summary: 'Acknowledge an alert', operationId: 'acknowledgeAlert', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('Status'), 404: errorResponse('Alert event not found in the caller organization') } } },
      '/alerts/evaluate': { post: { tags: ['Alerts'], summary: 'Trigger alert evaluation', operationId: 'evaluateAlerts', security: [{ bearerAuth: [] }], responses: r200('Results') } },
      '/alerts/escalation-chains': {
        get:  { tags: ['Alerts'], summary: 'List escalation chains',    operationId: 'listEscalationChains',   security: [{ bearerAuth: [] }], responses: r200('EscalationChain[]') },
        post: { tags: ['Alerts'], summary: 'Create escalation chain',   operationId: 'createEscalationChain',  security: [{ bearerAuth: [] }], requestBody: jsonBody('alertEscalations_createChain'), responses: r201('EscalationChain') },
      },
      '/alerts/escalation-chains/{id}': {
        put:    { tags: ['Alerts'], summary: 'Update escalation chain',  operationId: 'updateEscalationChain',  security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('alertEscalations_updateChain'), responses: r200('EscalationChain') },
        delete: { tags: ['Alerts'], summary: 'Delete escalation chain',  operationId: 'deleteEscalationChain',  security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/alerts/escalation-chains/{id}/steps': {
        get:  { tags: ['Alerts'], summary: 'List escalation steps',     operationId: 'listEscalationSteps',    security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('EscalationStep[]') },
        post: { tags: ['Alerts'], summary: 'Add escalation step',       operationId: 'createEscalationStep',   security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('alertEscalations_createStep'), responses: r201('EscalationStep') },
      },
      '/alerts/escalation-chains/{id}/steps/{stepId}': {
        delete: { tags: ['Alerts'], summary: 'Delete escalation step',   operationId: 'deleteEscalationStep',   security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'stepId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/alerts/maintenance-windows': {
        get:  { tags: ['Alerts'], summary: 'List maintenance windows',  operationId: 'listMaintenanceWindows',  security: [{ bearerAuth: [] }], responses: r200('MaintenanceWindow[]') },
        post: { tags: ['Alerts'], summary: 'Create maintenance window', operationId: 'createMaintenanceWindow', security: [{ bearerAuth: [] }], requestBody: jsonBody('maintenanceWindows_createWindow'), responses: r201('MaintenanceWindow') },
      },
      '/alerts/maintenance-windows/active': {
        get: { tags: ['Alerts'], summary: 'List active maintenance windows', operationId: 'listActiveMaintenanceWindows', security: [{ bearerAuth: [] }], responses: r200('MaintenanceWindow[]') },
      },
      '/alerts/maintenance-windows/{id}': {
        put:    { tags: ['Alerts'], summary: 'Update maintenance window', operationId: 'updateMaintenanceWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('maintenanceWindows_updateWindow'), responses: r200('MaintenanceWindow') },
        delete: { tags: ['Alerts'], summary: 'Delete maintenance window', operationId: 'deleteMaintenanceWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/alerts/notification-channels': {
        get:  { tags: ['Alerts'], summary: 'List notification channels',  operationId: 'listAlertNotificationChannels',  security: [{ bearerAuth: [] }], responses: r200('AlertNotificationChannel[]') },
        post: { tags: ['Alerts'], summary: 'Create notification channel', operationId: 'createAlertNotificationChannel', security: [{ bearerAuth: [] }], requestBody: jsonBody('alertNotificationChannels_createChannel'), responses: r201('AlertNotificationChannel') },
      },
      '/alerts/notification-channels/{id}': {
        put:    { tags: ['Alerts'], summary: 'Update notification channel', operationId: 'updateAlertNotificationChannel', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('alertNotificationChannels_updateChannel'), responses: r200('AlertNotificationChannel') },
        delete: { tags: ['Alerts'], summary: 'Delete notification channel', operationId: 'deleteAlertNotificationChannel', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/alerts/suppression-rules': {
        get:  { tags: ['Alerts'], summary: 'List alert suppression rules',  operationId: 'listAlertSuppressionRules',  security: [{ bearerAuth: [] }], responses: r200('AlertSuppressionRule[]') },
        post: { tags: ['Alerts'], summary: 'Create alert suppression rule', operationId: 'createAlertSuppressionRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('alertSuppressionRules_createRule'), responses: r201('AlertSuppressionRule') },
      },
      '/alerts/suppression-rules/{id}': {
        put:    { tags: ['Alerts'], summary: 'Update alert suppression rule', operationId: 'updateAlertSuppressionRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('alertSuppressionRules_updateRule'), responses: r200('AlertSuppressionRule') },
        delete: { tags: ['Alerts'], summary: 'Delete alert suppression rule', operationId: 'deleteAlertSuppressionRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/alerts/evaluate-v2': {
        post: { tags: ['Alerts'], summary: 'Trigger enhanced alert evaluation (v2)', operationId: 'evaluateAlertsV2', security: [{ bearerAuth: [] }], responses: r200('Results') },
      },

      // ---- Outages ----
      ...crudPaths('outages', 'Outages', 'Outage'),

      // ---- Events (SSE) ----
      '/events/stream': { get: { tags: ['Events'], summary: 'Organization notification stream (SSE)', operationId: 'eventStream', security: [{ bearerAuth: [] }], responses: { 200: { description: 'SSE event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } } } } },
      '/events/metrics': { get: { tags: ['Events'], summary: 'Live SNMP metrics stream (SSE)', operationId: 'eventMetrics', security: [{ bearerAuth: [] }], responses: { 200: { description: 'SSE event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } } } } },
      '/events/tickets/{id}': { get: { tags: ['Events'], summary: 'Ticket update stream (SSE)', operationId: 'eventTicket', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'SSE event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } } } } },
      '/events/outages': { get: { tags: ['Events'], summary: 'Outage alert stream (SSE)', operationId: 'eventOutages', security: [{ bearerAuth: [] }], responses: { 200: { description: 'SSE event stream', content: { 'text/event-stream': { schema: { type: 'string' } } } } } } },
      '/events/stats': { get: { tags: ['Events'], summary: 'SSE connection stats', operationId: 'eventStats', security: [{ bearerAuth: [] }], responses: r200('Stats') } },

      // ---- Dashboard ----
      '/dashboard/summary': { get: { tags: ['Dashboard'], summary: 'Organization KPI summary', operationId: 'dashboardSummary', security: [{ bearerAuth: [] }], responses: r200('KPIs') } },
      '/dashboard/revenue': { get: { tags: ['Dashboard'], summary: 'Monthly revenue (12 months)', operationId: 'dashboardRevenue', security: [{ bearerAuth: [] }], responses: r200('Revenue') } },
      '/dashboard/mrr': { get: { tags: ['Dashboard'], summary: 'MRR and ARPU', operationId: 'dashboardMrr', security: [{ bearerAuth: [] }], responses: r200('MRR/ARPU') } },
      '/dashboard/device-health': { get: { tags: ['Dashboard'], summary: 'Device health overview', operationId: 'dashboardDeviceHealth', security: [{ bearerAuth: [] }], responses: r200('Health') } },
      '/dashboard/throughput': { get: { tags: ['Dashboard'], summary: 'Aggregate interface throughput series', operationId: 'dashboardThroughput', security: [{ bearerAuth: [] }], parameters: [{ name: 'range', in: 'query', required: false, schema: { type: 'string', enum: ['1H', '6H', '24H', '7D'], default: '24H' } }], responses: r200('Throughput series') } },
      '/dashboard/live-sessions': { get: { tags: ['Dashboard'], summary: 'Live RADIUS session counts', operationId: 'dashboardLiveSessions', security: [{ bearerAuth: [] }], responses: r200('Live sessions') } },
      '/dashboard/sites-utilization': { get: { tags: ['Dashboard'], summary: 'Device counts and online share per site', operationId: 'dashboardSitesUtilization', security: [{ bearerAuth: [] }], responses: r200('Site utilization[]') } },
      '/dashboard/network-devices': { get: { tags: ['Dashboard'], summary: 'Network devices with live session counts', operationId: 'dashboardNetworkDevices', security: [{ bearerAuth: [] }], responses: r200('Network devices[]') } },
      '/dashboard/overdue': { get: { tags: ['Dashboard'], summary: 'Overdue invoices', operationId: 'dashboardOverdue', security: [{ bearerAuth: [] }], responses: r200('Invoices') } },

      // ---- Reports ----
      '/reports/financial': { get: { tags: ['Reports'], summary: 'Financial summary report', operationId: 'financialReport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/aging': { get: { tags: ['Reports'], summary: 'Accounts receivable aging report', operationId: 'agingReport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/subscriber-growth': { get: { tags: ['Reports'], summary: 'Subscriber growth and churn report', operationId: 'subscriberGrowthReport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/technicians': { get: { tags: ['Reports'], summary: 'Technician productivity report', operationId: 'technicianReport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/revenue-by-period': { get: { tags: ['Reports'], summary: 'Revenue by period (daily/weekly/monthly/quarterly/annually)', operationId: 'revenueByPeriod', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/revenue-by-plan': { get: { tags: ['Reports'], summary: 'Revenue by service plan', operationId: 'revenueByPlan', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/revenue-by-region': { get: { tags: ['Reports'], summary: 'Revenue by region/city', operationId: 'revenueByRegion', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/revenue-by-agent': { get: { tags: ['Reports'], summary: 'Revenue by sales agent', operationId: 'revenueByAgent', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/cash-flow': { get: { tags: ['Reports'], summary: 'Cash flow (inflow vs outflow by month)', operationId: 'cashFlow', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/payment-methods': { get: { tags: ['Reports'], summary: 'Payment method breakdown', operationId: 'paymentMethodBreakdown', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/churn-revenue': { get: { tags: ['Reports'], summary: 'Churn revenue impact', operationId: 'churnRevenue', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/agent-commissions': { get: { tags: ['Reports'], summary: 'Agent commission calculations', operationId: 'agentCommissions', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/tax-summary': { get: { tags: ['Reports'], summary: 'Tax summary (IVA/ISR)', operationId: 'taxSummary', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/sat-export': { get: { tags: ['Reports'], summary: 'SAT-compliant export for Mexico', operationId: 'satExport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/subscriber-counts': { get: { tags: ['Reports'], summary: 'Subscriber counts over time', operationId: 'subscriberCounts', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/arpu': { get: { tags: ['Reports'], summary: 'Average revenue per user (ARPU)', operationId: 'arpuReport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/bandwidth-utilization': { get: { tags: ['Reports'], summary: 'Bandwidth utilization per device', operationId: 'bandwidthUtilization', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/top-consumers': { get: { tags: ['Reports'], summary: 'Top consumers by bandwidth', operationId: 'topConsumers', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/uptime-by-area': { get: { tags: ['Reports'], summary: 'Uptime/downtime by service area', operationId: 'uptimeByArea', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/mttr': { get: { tags: ['Reports'], summary: 'Mean Time To Repair (MTTR)', operationId: 'mttrReport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/installation-completion': { get: { tags: ['Reports'], summary: 'Installation completion rate', operationId: 'installationCompletion', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/congested-links': { get: { tags: ['Reports'], summary: 'Top congested network links', operationId: 'congestedLinks', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/sfp-lifespan': { get: { tags: ['Reports'], summary: 'SFP lifespan and replacement forecast', operationId: 'sfpLifespan', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/optical-degradation': { get: { tags: ['Reports'], summary: 'Optical power degradation trends', operationId: 'opticalDegradation', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/device-reboots': { get: { tags: ['Reports'], summary: 'Reboot frequency per device', operationId: 'deviceReboots', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/snmp-poll-success': { get: { tags: ['Reports'], summary: 'SNMP polling success rate', operationId: 'snmpPollSuccess', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/alert-frequency': { get: { tags: ['Reports'], summary: 'Alert frequency and resolution time', operationId: 'alertFrequency', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/capacity-forecast': { get: { tags: ['Reports'], summary: 'Capacity planning forecast', operationId: 'capacityForecast', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/pon-utilization': { get: { tags: ['Reports'], summary: 'PON port utilization forecast', operationId: 'ponUtilization', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/data-retention-compliance': { get: { tags: ['Reports'], summary: 'Data retention compliance report', operationId: 'dataRetentionCompliance', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/ip-assignment-log': { get: { tags: ['Reports'], summary: 'IP assignment log', operationId: 'ipAssignmentLog', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/subscriber-identity': { get: { tags: ['Reports'], summary: 'Subscriber identity verification report', operationId: 'subscriberIdentity', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/interception-readiness': { get: { tags: ['Reports'], summary: 'Operational connection-logging readiness', description: 'Compatibility endpoint for connection-logging pipeline health. The result is operational information, not a legal-compliance certification.', operationId: 'interceptionReadiness', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/regulatory-export': { get: { tags: ['Reports'], summary: 'Regulatory filing data export', operationId: 'regulatoryExport', security: [{ bearerAuth: [] }], responses: r200('Report') } },
      '/reports/{report}/export': { get: { tags: ['Reports'], summary: 'Export any report as CSV/XLSX/PDF', operationId: 'exportReport', security: [{ bearerAuth: [] }], parameters: [{ name: 'report', in: 'path', required: true, schema: { type: 'string' } }, { name: 'format', in: 'query', schema: { type: 'string', enum: ['csv', 'xlsx', 'pdf'] } }], responses: r200File('application/octet-stream') } },
      '/reports/generate': { post: { tags: ['Reports'], summary: 'Generate a report on-demand', description: 'Generates the report and emails the file to the requesting user. The generated_reports row is completed only once the email was sent.', operationId: 'generateReport', security: [{ bearerAuth: [] }], requestBody: jsonBody('report_def_name + format + parameters'), responses: { '202': { description: 'Accepted — generated_reports record created; the file was emailed to the requester', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/report-definitions': {
        get: { tags: ['Reports'], summary: 'List report definitions (built-in + org)', operationId: 'listReportDefinitions', security: [{ bearerAuth: [] }], responses: r200('ReportDefinition[]') },
        post: { tags: ['Reports'], summary: 'Create a report definition', operationId: 'createReportDefinition', security: [{ bearerAuth: [] }], requestBody: jsonBody('ReportDefinition'), responses: r201('ReportDefinition') },
      },
      '/report-definitions/{id}': {
        get: { tags: ['Reports'], summary: 'Get a report definition', operationId: 'getReportDefinition', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ReportDefinition') },
        put: { tags: ['Reports'], summary: 'Update a report definition', operationId: 'updateReportDefinition', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('ReportDefinition'), responses: r200('ReportDefinition') },
        delete: { tags: ['Reports'], summary: 'Delete a report definition', operationId: 'deleteReportDefinition', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/scheduled-reports': {
        get: { tags: ['Reports'], summary: 'List scheduled reports', operationId: 'listScheduledReports', security: [{ bearerAuth: [] }], responses: r200('ScheduledReport[]') },
        post: { tags: ['Reports'], summary: 'Create a scheduled report', operationId: 'createScheduledReport', security: [{ bearerAuth: [] }], requestBody: jsonBody('ScheduledReport'), responses: r201('ScheduledReport') },
      },
      '/scheduled-reports/{id}': {
        get: { tags: ['Reports'], summary: 'Get a scheduled report', operationId: 'getScheduledReport', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ScheduledReport') },
        put: { tags: ['Reports'], summary: 'Update a scheduled report', operationId: 'updateScheduledReport', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('ScheduledReport'), responses: r200('ScheduledReport') },
        delete: { tags: ['Reports'], summary: 'Delete a scheduled report', operationId: 'deleteScheduledReport', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/scheduled-reports/{id}/run': { post: { tags: ['Reports'], summary: 'Manually trigger a scheduled report now', description: 'Generates the schedule\'s report and emails the file to the requesting user.', operationId: 'runScheduledReport', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { '202': { description: 'Accepted — generated_reports record created; the file was emailed to the requester', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/dashboard-widgets': {
        get: { tags: ['Reports'], summary: 'List dashboard widgets', operationId: 'listDashboardWidgets', security: [{ bearerAuth: [] }], responses: r200('DashboardWidget[]') },
        post: { tags: ['Reports'], summary: 'Create a dashboard widget', operationId: 'createDashboardWidget', security: [{ bearerAuth: [] }], requestBody: jsonBody('DashboardWidget'), responses: r201('DashboardWidget') },
      },
      '/dashboard-widgets/batch': { put: { tags: ['Reports'], summary: 'Bulk update widget positions', operationId: 'batchUpdateWidgets', security: [{ bearerAuth: [] }], requestBody: jsonBody('Widget positions'), responses: r200('DashboardWidget[]') } },
      '/dashboard-widgets/{id}': {
        put: { tags: ['Reports'], summary: 'Update a dashboard widget', operationId: 'updateDashboardWidget', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('DashboardWidget'), responses: r200('DashboardWidget') },
        delete: { tags: ['Reports'], summary: 'Delete a dashboard widget', operationId: 'deleteDashboardWidget', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/custom-reports': {
        get: { tags: ['Reports'], summary: 'List custom reports', operationId: 'listCustomReports', security: [{ bearerAuth: [] }], responses: r200('CustomReport[]') },
        post: { tags: ['Reports'], summary: 'Create a custom report (install operator only)', operationId: 'createCustomReport', security: [{ bearerAuth: [] }], requestBody: jsonBody('CustomReport'), responses: r201('CustomReport') },
      },
      '/custom-reports/{id}': {
        get: { tags: ['Reports'], summary: 'Get a custom report', operationId: 'getCustomReport', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CustomReport') },
        put: { tags: ['Reports'], summary: 'Update a custom report (install operator only)', operationId: 'updateCustomReport', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('CustomReport'), responses: r200('CustomReport') },
        delete: { tags: ['Reports'], summary: 'Delete a custom report', operationId: 'deleteCustomReport', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/custom-reports/{id}/execute': { post: { tags: ['Reports'], summary: 'Execute a custom SQL report (install operator only)', operationId: 'executeCustomReport', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Query results') } },

      // ---- Usage ----
      '/usage/client/{clientId}': { get: { tags: ['Usage'], summary: 'Usage summary for a client', operationId: 'getClientUsage', security: [{ bearerAuth: [] }], parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } }], responses: r200('Usage summary') } },
      '/usage/contract/{contractId}/daily': { get: { tags: ['Usage'], summary: 'Daily usage for a contract', operationId: 'getContractDailyUsage', security: [{ bearerAuth: [] }], parameters: [{ name: 'contractId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'from', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } }], responses: r200('Usage[]') } },
      '/usage/top': { get: { tags: ['Usage'], summary: 'Top bandwidth users', operationId: 'getTopUsage', security: [{ bearerAuth: [] }], parameters: [{ name: 'from', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'to', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } }], responses: r200('Usage[]') } },
      '/usage/data-caps': { get: { tags: ['Usage'], summary: 'Contracts over their data cap', operationId: 'getDataCapUsage', security: [{ bearerAuth: [] }], responses: r200('Usage[]') } },

      // ---- Checkout ----
      '/checkout/session': { post: { tags: ['Checkout'], summary: 'Create checkout session', operationId: 'createCheckoutSession', security: [{ bearerAuth: [] }], requestBody: jsonBody('invoice_id + gateway'), responses: r201('Session') } },
      '/checkout/payment-link': { post: { tags: ['Checkout'], summary: 'Generate a payment link for an invoice', operationId: 'createPaymentLink', security: [{ bearerAuth: [] }], requestBody: jsonBody('invoice_id'), responses: r201('Payment link') } },

      // ---- Expenses ----
      ...crudPaths('expenses', 'Expenses', 'Expense'),
      '/expenses/{id}/approve': { post: { tags: ['Expenses'], summary: 'Approve a pending expense (not your own)', operationId: 'approveExpense', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Expense') } },
      '/expenses/{id}/reject': { post: { tags: ['Expenses'], summary: 'Reject a pending expense (not your own)', operationId: 'rejectExpense', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Expense') } },

      // ---- Revenue Summary ----
      '/revenue-summary': { get: { tags: ['Revenue Summary'], summary: 'List revenue summaries', operationId: 'listRevenueSummaries', security: [{ bearerAuth: [] }], responses: r200('RevenueSummary[]') } },

      // ---- Scheduled Tasks ----
      ...crudPaths('scheduled-tasks', 'Scheduled Tasks', 'ScheduledTask'),
      '/scheduled-tasks/{id}/run': {
        post: {
          tags: ['Scheduled Tasks'],
          summary: 'Run a scheduled task now (install operator only)',
          operationId: 'runScheduledTask',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: {
            200: {
              description: 'Task completed and its result was recorded',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['data'],
                    properties: {
                      data: {
                        type: 'object',
                        required: ['task_name', 'result'],
                        properties: {
                          task_name: { type: 'string' },
                          result: {},
                        },
                      },
                    },
                  },
                },
              },
            },
            403: { description: 'Scheduled tasks may only be run by the install operator' },
            404: { description: 'Scheduled task not found in the active organization' },
          },
        },
      },

      // ---- Queue Stats ----
      '/queue-stats': { get: { tags: ['Queue Stats'], summary: 'Get background job queue statistics', operationId: 'getQueueStats', security: [{ bearerAuth: [] }], responses: r200('QueueStats') } },

      // ---- Warehouses ----
      ...crudPaths('warehouses', 'Warehouses', 'Warehouse'),

      // ---- Inventory ----
      // The catalog lives under /inventory/items (routes/inventory.js); the
      // list adds quantity_on_hand and filters on any other column (FE-23).
      ...(() => {
        const items = crudPaths('inventory/items', 'Inventory', 'InventoryItem');
        items['/inventory/items'].get.parameters = [
          pageParam(), limitParam(),
          { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['active', 'discontinued'] } },
          { name: 'category', in: 'query', required: false, schema: { type: 'string', enum: ['antenna', 'cable', 'router', 'switch', 'onu', 'olt', 'cpe', 'connector', 'power_supply', 'enclosure', 'tool', 'other'] } },
        ];
        return items;
      })(),
      '/inventory/items/{id}/restore': {
        post: { tags: ['Inventory'], summary: 'Restore a soft-deleted InventoryItem', operationId: 'restoreInventoryItem', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('InventoryItem') },
      },
      '/inventory/items/{id}/stock': {
        get: { tags: ['Inventory'], summary: 'Stock levels of an item per warehouse', operationId: 'getInventoryItemStock', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('InventoryStock[]') },
      },
      '/inventory/transactions': {
        get: {
          tags: ['Inventory'],
          summary: 'List inventory stock-movement ledger entries (org-scoped, paginated, newest first)',
          operationId: 'listInventoryTransactions',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'item_id', in: 'query', required: false, schema: { type: 'integer' }, description: 'Filter by inventory_items.id' },
            { name: 'stock_id', in: 'query', required: false, schema: { type: 'integer' }, description: 'Filter by inventory_stock.id' },
            { name: 'transaction_type', in: 'query', required: false, schema: { type: 'string', enum: ['receive', 'assign_to_job', 'sell_to_client', 'transfer_out', 'transfer_in', 'return', 'adjustment'] } },
            limitParam(),
            { name: 'offset', in: 'query', required: false, schema: { type: 'integer' } },
          ],
          responses: r200('InventoryTransaction[]'),
        },
      },

      // ---- Webhooks ----
      '/webhooks': {
        get: { tags: ['Webhooks'], summary: 'List privacy-safe webhook configurations', operationId: 'listWebhooks', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: paginatedResponse('WebhookSafe') },
        post: { tags: ['Webhooks'], summary: 'Create a public-HTTPS webhook', operationId: 'createWebhook', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/webhooks_createWebhook' }, 'Create webhook'), responses: dataResponses('WebhookSafe', 201) },
      },
      '/webhooks/{id}': {
        get: { tags: ['Webhooks'], summary: 'Get a privacy-safe webhook configuration', operationId: 'getWebhook', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('WebhookSafe') },
        put: { tags: ['Webhooks'], summary: 'Update a webhook', operationId: 'updateWebhook', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ $ref: '#/components/schemas/webhooks_updateWebhook' }, 'Update webhook'), responses: dataResponses('WebhookSafe') },
        delete: { tags: ['Webhooks'], summary: 'Delete a webhook', operationId: 'deleteWebhook', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/webhooks/{id}/configuration': {
        get: { tags: ['Webhooks'], summary: 'Get the raw editable URL (requires webhooks.update; never cached)', operationId: 'getWebhookConfiguration', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('WebhookEditableConfiguration') },
      },

      // ---- Payment Gateways ----
      ...crudPaths('payment-gateways', 'Payment Gateways', 'PaymentGateway'),
      '/payment-gateways/{id}/test': {
        post: { tags: ['Payment Gateways'], summary: 'Ask the provider whether the stored key works (Stripe only; moves no money)', operationId: 'testPaymentGateway', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('{ ok, mode?, error? }'), 404: errorResponse('Gateway not found') } },
      },
      '/payment-gateways/webhook-events': {
        get: {
          tags: ['Payment Gateways'], summary: 'List the organization\'s payment webhook events (no payloads), newest first', operationId: 'listPaymentWebhookEvents', security: [{ bearerAuth: [] }],
          parameters: [
            pageParam(), limitParam(),
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['received', 'processing', 'processed', 'failed', 'ignored', 'no_match'] } },
            { name: 'provider', in: 'query', schema: { type: 'string' } },
          ],
          responses: { ...r200('WebhookEvent[] with pagination meta'), 422: errorResponse('Unknown status') },
        },
      },
      '/payment-gateways/unsettled-transactions': {
        get: { tags: ['Payment Gateways'], summary: 'List succeeded gateway transactions with no payment or ledger credit', operationId: 'listUnsettledPaymentTransactions', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: r200('PaymentTransaction[] with pagination meta') },
      },
      '/payment-gateways/refunded-with-live-rep': {
        get: { tags: ['Payment Gateways'], summary: 'List refunded payments a live REP still reports to SAT (cancel the REP, motivo 02)', operationId: 'listRefundedPaymentsWithLiveRep', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: r200('Refunded payment and REP rows with pagination meta') },
      },

      // ---- Payment Transactions ----
      '/payment-transactions': { get: { tags: ['Payment Transactions'], summary: 'List payment transactions', operationId: 'listPaymentTransactions', security: [{ bearerAuth: [] }], responses: r200('PaymentTransaction[]') } },

      // ---- Payment Webhooks ----
      // Public (no bearer auth): authenticated by per-provider HMAC signature.
      // Fail closed — a request the server cannot verify is rejected, not trusted.
      // Bare path = global (env-var secret); /:gatewayId = per-tenant (DB secret).
      '/payment-webhooks/stripe': { post: { tags: ['Payment Webhooks'], summary: 'Stripe webhook endpoint (global, env-var secret)', operationId: 'stripeWebhook', responses: { ...r200('OK'), ...webhookErrorResponses() } } },
      '/payment-webhooks/conekta': { post: { tags: ['Payment Webhooks'], summary: 'Conekta webhook endpoint (global, env-var secret)', operationId: 'conektaWebhook', responses: { ...r200('OK'), ...webhookErrorResponses() } } },
      '/payment-webhooks/stripe/{gatewayId}': { post: { tags: ['Payment Webhooks'], summary: 'Stripe webhook endpoint (per-gateway secret)', operationId: 'stripeWebhookForGateway', parameters: [gatewayIdParam()], responses: { ...r200('OK'), ...webhookErrorResponses(), 404: { description: 'Unknown payment gateway (WEBHOOK_GATEWAY_NOT_FOUND)' } } } },
      '/payment-webhooks/conekta/{gatewayId}': { post: { tags: ['Payment Webhooks'], summary: 'Conekta webhook endpoint (per-gateway secret)', operationId: 'conektaWebhookForGateway', parameters: [gatewayIdParam()], responses: { ...r200('OK'), ...webhookErrorResponses(), 404: { description: 'Unknown payment gateway (WEBHOOK_GATEWAY_NOT_FOUND)' } } } },

      // ---- Recurring Payment Profiles ----
      ...crudPaths('recurring-payment-profiles', 'Recurring Payments', 'RecurringPaymentProfile'),

      // ---- Promotions ----
      ...crudPaths('promotions', 'Promotions', 'Promotion'),

      // ---- Tax Rules ----
      ...crudPaths('tax-rules', 'Tax Rules', 'TaxRule'),

      // ---- Tax Rates ----
      ...crudPaths('tax-rates', 'Tax Rates', 'TaxRate'),

      // ---- Settings ----
      // Two scopes behind one surface (migration 443, j56): per-org rows plus
      // install-wide rows, each entry stamped {key, value, description, scope:
      // 'org'|'install', editable}. Install keys 403 for non-operators on PUT.
      '/settings': {
        get: { tags: ['Settings'], summary: 'List settings visible to the caller (org + install scope)', operationId: 'listSettings', security: [{ bearerAuth: [] }], responses: r200('SettingEntry[]') },
      },
      '/settings/server-addresses': {
        get: { tags: ['Settings'], summary: 'The addresses a provider marked IP-restricted must accept: this server and each standby server. The install operator also gets the names of the providers marked so', operationId: 'getServerAddresses', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Server addresses', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: { type: 'object', required: ['servers'], properties: {
          servers: { type: 'array', items: { type: 'object', required: ['role', 'name', 'addresses'], properties: { role: { type: 'string', enum: ['main', 'standby'] }, name: { type: 'string' }, addresses: { type: 'array', items: { type: 'string' } } } } },
          restricted_providers: { type: 'array', items: { type: 'object', required: ['kind', 'name'], properties: { kind: { type: 'string', enum: ['payment_gateway', 'pac_provider'] }, name: { type: 'string' } } } },
        } } } } } } }, 403: { description: 'Forbidden' } } },
      },
      '/settings/{key}': {
        put: { tags: ['Settings'], summary: 'Update a single setting by key (allowlisted; install keys are operator-only)', operationId: 'updateSetting', security: [{ bearerAuth: [] }], parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody('Setting value'), responses: r200('SettingEntry') },
      },

      // ---- Message Templates ----
      ...crudPaths('message-templates', 'Settings', 'MessageTemplate'),
      '/message-templates/{id}/restore': { post: { tags: ['Settings'], summary: 'Restore a soft-deleted message template', operationId: 'restoreMessageTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('MessageTemplate') } },
      // Legal document templates + on-site signing (migration 447)
      '/document-templates': {
        get: { tags: ['Settings'], summary: 'List legal document templates (installation authorization, activation contract, comodato)', operationId: 'listDocumentTemplates', security: [{ bearerAuth: [] }], responses: r200('DocumentTemplate[]') },
        post: { tags: ['Settings'], summary: 'Create a legal document template', operationId: 'createDocumentTemplate', security: [{ bearerAuth: [] }], requestBody: jsonBody('legalDocuments_createDocumentTemplate'), responses: r201('DocumentTemplate') },
      },
      '/document-templates/{id}': {
        put: { tags: ['Settings'], summary: 'Update a legal document template', operationId: 'updateDocumentTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('legalDocuments_updateDocumentTemplate'), responses: r200('DocumentTemplate') },
        delete: { tags: ['Settings'], summary: 'Soft-delete a legal document template', operationId: 'deleteDocumentTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/signed-documents': { get: { tags: ['Settings'], summary: 'List generated legal-document instances (filter by client_id/contract_id/service_order_id/work_order_id/status)', operationId: 'listSignedDocuments', security: [{ bearerAuth: [] }], responses: r200('SignedDocument[] (bodies omitted)') } },
      '/signed-documents/{id}': { get: { tags: ['Settings'], summary: 'Read one legal-document instance including its frozen body and signature', operationId: 'getSignedDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SignedDocument') } },
      '/signed-documents/{id}/pdf': { get: { tags: ['Settings'], summary: 'Download a signed document as PDF: the frozen text, the signature and the evidence summary', operationId: 'getSignedDocumentPdf', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200File('application/pdf') } },
      '/signed-documents/{id}/sign': { post: { tags: ['Settings'], summary: 'Atomically capture the customer signature and, for handoff documents, explicit optional communication choices', operationId: 'signDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('legalDocuments_signDocument'), responses: r200('SignedDocument') } },
      '/signed-documents/{id}/cancel': { post: { tags: ['Settings'], summary: 'Cancel a stale pending document instance', operationId: 'cancelSignedDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SignedDocument') } },
      '/signed-documents/generate': { post: { tags: ['Settings'], summary: 'Generate missing MX reviewed-template instances or the global neutral acknowledgment for a service order', operationId: 'generateSignedDocuments', security: [{ bearerAuth: [] }], requestBody: jsonBody('legalDocuments_generateDocuments'), responses: r201('Generation result') } },

      // ---- Audit Logs ----
      '/audit-logs': { get: { tags: ['Audit Logs'], summary: 'List audit log entries', description: 'scope=install lists install-wide events (no organization) and requires the install operator. category filters by every action of that category (GET /audit-logs/actions); action wins when both are sent.', operationId: 'listAuditLogs', security: [{ bearerAuth: [] }], parameters: [auditScopeParam(), { name: 'action', in: 'query', required: false, schema: { type: 'string' } }, { name: 'category', in: 'query', required: false, schema: { type: 'string', enum: AUDIT_ACTION_CATEGORIES } }], responses: r200('AuditLog[]') } },

      // ---- DSAR ----
      '/dsar/clients/{id}': { get: { tags: ['DSAR'], summary: 'Export all personal data held for a client', operationId: 'exportClientDsar', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DSAR export document') } },

      // ---- DR Drill ----
      '/dr-drill/run': { post: { tags: ['DR Drill'], summary: 'Start a disaster-recovery drill now, in the background: a fresh backup, its structure check, the integrity and financial checks on the live database, and a restore of the backup into a scratch database (<database>_drill) that is checked and dropped. Read the result from /dr-drill/status, which says running while it goes. Install operator only', operationId: 'runDrDrill', security: [{ bearerAuth: [] }], responses: { 202: { description: 'Started, or already running', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { started: { type: 'boolean' }, running: { type: 'boolean' }, running_since: { type: 'string', format: 'date-time' } } } } } } } } } } },
      '/dr-drill/status': { get: { tags: ['DR Drill'], summary: 'Get latest disaster-recovery drill status (install operator only)', operationId: 'getDrDrillStatus', security: [{ bearerAuth: [] }], responses: r200('DR drill status') } },

      // ---- Standby servers ----
      '/standby-servers': {
        get: { tags: ['Standby'], summary: 'List the standby servers paired with this installation and what each last reported about its copy of the database (install operator only)', operationId: 'listStandbyServers', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Standby servers', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { $ref: '#/components/schemas/StandbyServer' } }, meta: { type: 'object', properties: { main_version: { type: 'string' }, channel: { type: 'string', enum: ['stable', 'beta', 'alpha', 'main'] } } } } } } } } } },
        post: { tags: ['Standby'], summary: 'Add a standby server. The answer carries its one-time pairing code, which is shown only here and works for 30 minutes (install operator only)', operationId: 'createStandbyServer', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name'], properties: { name: { type: 'string', maxLength: 100 } } } } } }, responses: { 201: { description: 'Added', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { standby: { $ref: '#/components/schemas/StandbyServer' }, pairing_code: { type: 'string' }, expires_in_minutes: { type: 'integer' } } } } } } } } } },
      },
      '/standby-servers/routers': {
        get: { tags: ['Standby'], summary: 'The active routers registered by their own address: they send RADIUS outside the tunnel and need a change by hand after a switch-over (install operator only)', operationId: 'listRoutersOutsideTunnel', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The count and up to 50 names', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { total: { type: 'integer' }, outside_tunnel: { type: 'integer' }, routers: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' } } } } } } } } } } }, 403: errorResponse('Not the install operator') } },
      },
      '/standby-servers/routers/use-tunnel': {
        post: { tags: ['Standby'], summary: 'Send the RADIUS of every active router that is still outside the tunnel through its tunnel. Only routers managed through their API are changed; the answer says what happened to each (install operator only)', operationId: 'moveRoutersIntoTunnel', security: [{ bearerAuth: [] }], responses: { 200: { description: 'What happened to each router', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { moved: { type: 'integer' }, left: { type: 'integer' }, results: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, outcome: { type: 'string', enum: ['moved', 'moved_meanwhile', 'manual', 'no_tunnel', 'tunnel_down', 'failed'] } } } } } } } } } } }, 403: errorResponse('Not the install operator'), 409: errorResponse('The WireGuard server is turned off') } },
      },
      '/standby-servers/become-standby': {
        get: { tags: ['Standby'], summary: 'Whether this server has been asked to become a standby of another, and why the last attempt failed (install operator only)', operationId: 'getBecomeStandbyStatus', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The request', content: { 'application/json': { schema: { type: 'object', properties: { data: { $ref: '#/components/schemas/BecomeStandbyStatus' } } } } } }, 403: errorResponse('Not the install operator') } },
        post: { tags: ['Standby'], summary: 'Make THIS server a standby of the server a pairing code names: its database is replaced by a copy of that server\'s. Needs the caller\'s password again. The host carries it out within a minute (install operator only)', operationId: 'becomeStandby', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['code', 'password', 'confirm'], properties: { code: { type: 'string', description: 'A pairing code made on the other server' }, password: { type: 'string' }, confirm: { type: 'boolean', description: 'Must be true: the database here is replaced' }, own_name: { type: 'string', description: 'Optional. A DNS name that already leads to this server, for it to answer under as a standby. Without one it keeps the installation\'s name, whose certificate can no longer be renewed here' } } } } } }, responses: { 202: { description: 'Requested', content: { 'application/json': { schema: { type: 'object', properties: { data: { $ref: '#/components/schemas/BecomeStandbyStatus' } } } } } }, 403: errorResponse('Not the install operator, or the password is wrong'), 409: errorResponse('The code was made on this server'), 422: errorResponse('Not a pairing code, not confirmed, or the name is not a host name') } },
      },
      '/standby-servers/{id}': {
        delete: { tags: ['Standby'], summary: 'Revoke a standby server: it can no longer sign in and its open links are closed (install operator only)', operationId: 'revokeStandbyServer', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 204: { description: 'Revoked' }, 404: { description: 'Not found' } } },
      },
      '/standby-link/pair': {
        post: { tags: ['Standby'], summary: 'Called by a new standby server\'s installer: exchanges a one-time pairing code for the link token, the database account and the keys the standby needs. Works once per code', operationId: 'pairStandbyServer', security: [], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['code'], properties: { code: { type: 'string' } } } } } }, responses: { 200: { description: 'Paired', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { standby_id: { type: 'integer' }, link_token: { type: 'string' }, main_version: { type: 'string' }, main_channel: { type: 'string', enum: ['stable', 'beta', 'alpha', 'main'] }, database: { type: 'object', properties: { name: { type: 'string' }, user: { type: 'string' }, password: { type: 'string' } } }, secrets: { type: 'object', additionalProperties: { type: 'string' } } } } } } } } }, 403: { description: 'The code is not valid, was used, or has expired' } } },
      },
      '/standby-link/files': {
        get: { tags: ['Standby'], summary: 'Called by a paired standby server with its link token: lists the uploaded files it should hold (backups are not included)', operationId: 'listStandbyFiles', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The files', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { path: { type: 'string' }, size: { type: 'integer' }, mtime_ms: { type: 'integer' } } } } } } } } }, 401: { description: 'Not a paired standby' } } },
      },
      '/standby-link/files/content': {
        get: { tags: ['Standby'], summary: 'Called by a paired standby server with its link token: one uploaded file', operationId: 'getStandbyFile', security: [{ bearerAuth: [] }], parameters: [{ name: 'path', in: 'query', required: true, schema: { type: 'string' }, description: 'A path from the list of files' }], responses: { 200: { description: 'The file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }, 401: { description: 'Not a paired standby' }, 404: { description: 'No such file' } } },
      },
      '/standby-link/wireguard-keys': {
        post: { tags: ['Standby'], summary: 'Called by a paired standby server with its link token: this server\'s WireGuard hub keys, sealed to the receiving key of the standby\'s WireGuard helper so that only that helper can read them', operationId: 'getStandbyWireguardKeys', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['recipient'], properties: { recipient: { type: 'string', description: 'The receiving key of the standby\'s WireGuard helper (base64)' } } } } } }, responses: { 200: { description: 'The sealed keys, or null when this server has no hub keys', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { sealed: { type: 'string', nullable: true } } } } } } } }, 401: { description: 'Not a paired standby' }, 422: { description: 'Not a receiving key' } } },
      },
      '/standby-link/report': {
        post: { tags: ['Standby'], summary: 'Called by a paired standby server with its link token: reports whether it is following the database and how far behind it is', operationId: 'reportStandbyStatus', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { io_running: { type: 'boolean' }, sql_running: { type: 'boolean' }, seconds_behind: { type: 'integer', nullable: true }, last_error: { type: 'string', nullable: true }, version: { type: 'string' }, last_backup_at: { type: 'string', format: 'date-time', nullable: true }, last_backup_bytes: { type: 'integer', nullable: true }, last_backup_error: { type: 'string', nullable: true } } } } } }, responses: { 200: { description: 'Recorded; answers with the main server\'s version', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { main_version: { type: 'string' }, main_channel: { type: 'string', enum: ['stable', 'beta', 'alpha', 'main'] } } } } } } } }, 401: { description: 'Not a paired standby' } } },
      },

      // ---- Export ----
      '/export/invoices': { get: { tags: ['Export'], summary: 'Export invoices as CSV', operationId: 'exportInvoices', security: [{ bearerAuth: [] }], parameters: [{ name: 'include_deleted', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Include soft-deleted rows (default false)' }], responses: r200File('text/csv') } },
      '/export/clients': { get: { tags: ['Export'], summary: 'Export clients as CSV', operationId: 'exportClients', security: [{ bearerAuth: [] }], parameters: [{ name: 'include_deleted', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Include soft-deleted rows (default false)' }], responses: r200File('text/csv') } },
      '/export/contracts': { get: { tags: ['Export'], summary: 'Export contracts as CSV', operationId: 'exportContracts', security: [{ bearerAuth: [] }], parameters: [{ name: 'include_deleted', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Include soft-deleted rows (default false)' }], responses: r200File('text/csv') } },
      '/export/payments': { get: { tags: ['Export'], summary: 'Export payments as CSV', operationId: 'exportPayments', security: [{ bearerAuth: [] }], parameters: [{ name: 'include_deleted', in: 'query', required: false, schema: { type: 'boolean' }, description: 'Include soft-deleted rows (default false)' }], responses: r200File('text/csv') } },

      // ---- Import ----
      // Every import is a background job (migration 522): 202 with the job, then
      // GET /import/jobs/{id} until it is completed or failed.
      ...Object.fromEntries(['clients', 'devices', 'contracts', 'invoices', 'payments'].flatMap(entity => [
        [`/import/${entity}`, { post: { tags: ['Import'], summary: `Queue a CSV import of ${entity} (CSV in the body)${entity === 'contracts' ? '; optional pppoe_username/pppoe_password columns carry over pre-existing PPPoE credentials' : ''}`, operationId: `import${entity[0].toUpperCase()}${entity.slice(1)}`, security: [{ bearerAuth: [] }], requestBody: jsonBody('csv'), responses: { ...r202('ImportJob'), 422: errorResponse('No CSV') } } }],
        [`/import/${entity}/upload`, { post: { tags: ['Import'], summary: `Queue a CSV import of ${entity} (multipart file field "file", .csv)`, operationId: `import${entity[0].toUpperCase()}${entity.slice(1)}File`, security: [{ bearerAuth: [] }], responses: { ...r202('ImportJob'), 422: errorResponse('No file, or not a .csv') } } }],
      ])),
      '/import/jobs': {
        get: { tags: ['Import'], summary: 'The caller\'s recent imports of the entities they may import, newest first', operationId: 'listImportJobs', security: [{ bearerAuth: [] }], parameters: [limitParam()], responses: r200('ImportJob[]') },
      },
      '/import/jobs/{id}': {
        get: { tags: ['Import'], summary: 'An import job: status, row counts and row errors (never the CSV)', operationId: 'getImportJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('ImportJob'), 403: errorResponse('No permission to import this entity'), 404: errorResponse('Not found') } },
      },

      // ---- Files ----

      // ---- PDF ----
      '/pdf/invoices/{id}': { get: { tags: ['PDF'], summary: 'Download invoice PDF', operationId: 'pdfInvoice', security: [{ bearerAuth: [] }], parameters: [idParam(), localeParam()], responses: r200File('application/pdf') } },
      '/pdf/credit-notes/{id}': { get: { tags: ['PDF'], summary: 'Download credit note PDF', operationId: 'pdfCreditNote', security: [{ bearerAuth: [] }], parameters: [idParam(), localeParam()], responses: r200File('application/pdf') } },
      '/pdf/quotes/{id}': { get: { tags: ['PDF'], summary: 'Download quote PDF', operationId: 'pdfQuote', security: [{ bearerAuth: [] }], parameters: [idParam(), localeParam()], responses: r200File('application/pdf') } },
      '/pdf/cfdi/{id}': { get: { tags: ['PDF'], summary: 'Download CFDI PDF', operationId: 'pdfCfdi', security: [{ bearerAuth: [] }], parameters: [idParam(), localeParam()], responses: r200File('application/pdf') } },

      // ---- Metrics ----
      '/metrics': { servers: ROOT_SERVERS, get: { tags: ['Metrics'], summary: 'Prometheus metrics', operationId: 'getMetrics', responses: { 200: { description: 'Prometheus exposition format', content: { 'text/plain': { schema: { type: 'string' } } } } } } },

      // ---- FireRelay ----
      // Install-operator only (legacy users.role='admin'); 404s for anyone else
      // rather than 403, so a tenant admin cannot learn it exists.
      // Install-operator only. POST inserts a request row and nothing else —
      // a root systemd timer OUTSIDE the container services it. 503 when no
      // agent has checked in, so a request is never queued for nobody.
      // POST, not GET: it has a side effect the operator asked for (an outbound
      // request), and must not be issued by a prefetcher.
      '/system/version/check': {
        post: { tags: ['System'], summary: 'Force a fresh main-build check, bypassing the cache', operationId: 'forceSystemVersionCheck', security: [{ bearerAuth: [] }], responses: dataResponses('SystemVersion') },
      },
      '/system/channel': {
        put: { tags: ['System'], summary: 'Follow another release channel (stable, beta or alpha); the host agent writes it', operationId: 'setSystemChannel', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['channel'], additionalProperties: false, properties: { channel: { type: 'string', enum: ['stable', 'beta', 'alpha'] } } }, 'The channel to follow'), responses: { ...dataResponses('SystemVersion'), 422: errorResponse('Not one of stable, beta or alpha'), 503: errorResponse('The host update agent has not reported in') } },
      },
      '/system/deploy': {
        get: { tags: ['System'], summary: 'Newest deploy request and host agent liveness', operationId: 'getSystemDeploy', security: [{ bearerAuth: [] }], responses: r200('SystemDeploy') },
        post: { tags: ['System'], summary: 'Ask the host to redeploy', operationId: 'requestSystemDeploy', security: [{ bearerAuth: [] }], responses: r202('SystemDeploy request accepted') },
      },
      '/system/version': { get: { tags: ['System'], summary: 'Installed release, running commit, and whether a newer build exists on its channel', operationId: 'getSystemVersion', security: [{ bearerAuth: [] }], responses: dataResponses('SystemVersion') } },
      '/firerelay/health': { get: { tags: ['FireRelay'], summary: 'Node health (cluster token required)', operationId: 'firerelayHealth', security: [{ relayTokenAuth: [] }], responses: { ...r200('NodeHealth'), 401: { description: 'Invalid or missing relay token' }, 503: { description: 'Relay token not configured' } } } },
      '/firerelay/nodes': {
        get: { tags: ['FireRelay'], summary: 'List cluster nodes', operationId: 'listFirerelayNodes', security: [{ bearerAuth: [] }], responses: r200('Node[]') },
        post: { tags: ['FireRelay'], summary: 'Register a node', operationId: 'registerFirerelayNode', security: [{ bearerAuth: [] }], requestBody: jsonBody('firerelay_firerelayNode'), responses: r201('Node') },
      },
      '/firerelay/nodes/{id}': {
        put: { tags: ['FireRelay'], summary: 'Update node status', operationId: 'updateFirerelayNode', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('firerelay_firerelayNodeUpdate'), responses: r200('Node') },
        delete: { tags: ['FireRelay'], summary: 'Deregister a node', operationId: 'deleteFirerelayNode', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- Regulatory ----
      ...crudPaths('concession-titles', 'Regulatory', 'ConcessionTitle'),
      ...crudPaths('regulatory-filings', 'Regulatory', 'RegulatoryFiling'),
      ...crudPaths('ift-statistical-reports', 'Regulatory', 'IftStatisticalReport'),
      '/snii-reporting/catalog': {
        get: { tags: ['SNII Reporting MX'], summary: 'Get the versioned SNII preparation catalog and current-source posture', operationId: 'getSniiReportingCatalog', security: [{ bearerAuth: [] }], responses: r200('SNII catalog') },
      },
      '/snii-reporting/profile': {
        get: { tags: ['SNII Reporting MX'], summary: 'Get the MX SNII profile, applicability decisions and current readiness blockers', operationId: 'getSniiReportingProfile', security: [{ bearerAuth: [] }], responses: r200('SNII profile envelope') },
        put: { tags: ['SNII Reporting MX'], summary: 'Create or update independently pinned current-Ventanilla source evidence', operationId: 'upsertSniiReportingProfile', security: [{ bearerAuth: [] }], requestBody: jsonBody('sniiReporting_upsertProfile'), responses: r200('SNII profile') },
      },
      '/snii-reporting/profile/applicability/{elementType}': {
        put: { tags: ['SNII Reporting MX'], summary: 'Review an object type applicability and population decision', operationId: 'reviewSniiElementApplicability', security: [{ bearerAuth: [] }], parameters: [{ name: 'elementType', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody('sniiReporting_setApplicability'), responses: r200('SNII applicability decision') },
      },
      '/snii-reporting/profile/subject-applicability': {
        put: { tags: ['SNII Reporting MX'], summary: 'Review the organization-level SNII applicability decision', operationId: 'reviewSniiSubjectApplicability', security: [{ bearerAuth: [] }], requestBody: jsonBody('sniiReporting_setSubjectApplicability'), responses: r200('SNII profile') },
      },
      '/snii-reporting/candidates': {
        get: { tags: ['SNII Reporting MX'], summary: 'List sanitized operational infrastructure candidates requiring explicit review', operationId: 'listSniiCandidates', security: [{ bearerAuth: [] }], responses: r200('SNII candidate list') },
      },
      '/snii-reporting/assets': {
        get: { tags: ['SNII Reporting MX'], summary: 'List explicit tenant asset registry decisions', operationId: 'listSniiAssets', security: [{ bearerAuth: [] }], responses: r200('SNII asset registry') },
        post: { tags: ['SNII Reporting MX'], summary: 'Create an unreviewed or explicitly classified asset mapping', operationId: 'createSniiAsset', security: [{ bearerAuth: [] }], requestBody: jsonBody('sniiReporting_createAsset'), responses: r201('SNII asset mapping') },
      },
      '/snii-reporting/assets/{id}': {
        get: { tags: ['SNII Reporting MX'], summary: 'Get audited sensitive classification detail for review or approval', operationId: 'getSniiAssetDetail', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SNII asset classification detail') },
        patch: { tags: ['SNII Reporting MX'], summary: 'Classify an asset; any decision becomes pending separate approval', operationId: 'classifySniiAsset', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('sniiReporting_updateAsset'), responses: r200('SNII asset mapping') },
      },
      '/snii-reporting/assets/{id}/approve': {
        post: { tags: ['SNII Reporting MX'], summary: 'Separately approve an unchanged source classification', operationId: 'approveSniiAsset', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('sniiReporting_approveAsset'), responses: r200('Approved SNII asset mapping') },
      },
      '/snii-reporting/batches': {
        get: { tags: ['SNII Reporting MX'], summary: 'List immutable full-load preparation batches', operationId: 'listSniiBatches', security: [{ bearerAuth: [] }], responses: r200('SNII batch list') },
        post: { tags: ['SNII Reporting MX'], summary: 'Freeze a first batch or a directly linked replacement revision', description: 'A filing series is identified by profile, workflow, year, exact period and frequency. Distinct voluntary anytime periods may each begin at revision 1; recurring windows remain single-series. Replacing a draft or validated revision atomically marks it superseded and requires supersession_reason. A correction_required predecessor starts an immutable correction root carried through internal replacement hops, preserving filing identity, period and authority-attempt lineage. Every predecessor remains immutable and undeletable.', operationId: 'createSniiBatch', security: [{ bearerAuth: [] }], requestBody: jsonBody('sniiReporting_createBatch'), responses: r201('SNII batch') },
      },
      '/snii-reporting/batches/{id}': {
        get: { tags: ['SNII Reporting MX'], summary: 'Get audited metadata-only batch detail, artifacts and filing events', description: 'The sanitized approval context includes the frozen concession-title and applicability snapshots, correction-root/predecessor lineage, source-review actor/time/freshness policy, pinned package versions and hashes, and the immutable batch hash; exact coordinates remain excluded.', operationId: 'getSniiBatch', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SNII batch detail') },
      },
      '/snii-reporting/batches/{id}/validate': {
        post: { tags: ['SNII Reporting MX'], summary: 'Validate frozen content and current review/source state', operationId: 'validateSniiBatch', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Validated SNII batch') },
      },
      '/snii-reporting/batches/{id}/approve': {
        post: { tags: ['SNII Reporting MX'], summary: 'Separately approve an unchanged validated full-load snapshot', operationId: 'approveSniiBatch', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('sniiReporting_approveBatch'), responses: r200('Approved SNII batch') },
      },
      '/snii-reporting/batches/{id}/artifacts': {
        post: { tags: ['SNII Reporting MX'], summary: 'Generate one deterministic artifact from its immutable reconciled contract snapshot', description: 'The batch remains approved until every due object artifact exists, then changes to exported. Generation never records filing or acceptance.', operationId: 'generateSniiArtifact', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('sniiReporting_generateArtifact'), responses: r201('SNII artifact metadata') },
      },
      '/snii-reporting/artifacts/{id}/download': {
        get: { tags: ['SNII Reporting MX'], summary: 'Download an audited restricted SNII artifact', operationId: 'downloadSniiArtifact', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'CSV or KML bytes with X-Evidence-SHA256 and no-store headers', headers: { 'X-Evidence-SHA256': { schema: { type: 'string', pattern: '^[a-f0-9]{64}$' } } }, content: { 'text/csv': { schema: { type: 'string' } }, 'application/vnd.google-earth.kml+xml': { schema: { type: 'string' } } } } } },
      },
      '/snii-reporting/batches/{id}/filing-events': {
        get: { tags: ['SNII Reporting MX'], summary: 'List immutable operator-recorded filing and authority evidence', operationId: 'listSniiFilingEvents', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SNII filing events') },
        post: { tags: ['SNII Reporting MX'], summary: 'Atomically preserve evidence bytes and record a filing or authority event', operationId: 'createSniiFilingEvent', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['evidence_file', 'event_type', 'attempt_no', 'occurred_at', 'occurred_timezone', 'authority_reference'], properties: { evidence_file: { type: 'string', format: 'binary', description: 'PDF, XML, TXT, CSV, JPEG, or PNG; maximum 10 MiB' }, event_type: { type: 'string', enum: ['submitted', 'acuse_received', 'accepted', 'rejected', 'correction_requested', 'corrected_submission'] }, attempt_no: { type: 'integer', minimum: 1, maximum: 65535 }, occurred_at: { type: 'string', format: 'date-time', example: '2026-08-15T10:00:00-06:00', description: 'Explicit offset must match occurred_timezone' }, occurred_timezone: { type: 'string', example: 'America/Chihuahua' }, authority_reference: { type: 'string', maxLength: 191 }, notes: { type: 'string', maxLength: 2000 } } } } } }, responses: r201('SNII filing event with server-computed evidence SHA-256') },
      },
      '/snii-reporting/filing-events/{id}/evidence/download': {
        get: { tags: ['SNII Reporting MX'], summary: 'Download audited immutable filing evidence', operationId: 'downloadSniiFilingEvidence', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Original evidence bytes with attachment, no-store, and X-Evidence-SHA256 headers', headers: { 'X-Evidence-SHA256': { schema: { type: 'string', pattern: '^[a-f0-9]{64}$' } } }, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } } } },
      },
      '/snii-reporting/audit-events': {
        get: { tags: ['SNII Reporting MX'], summary: 'List the tenant-local immutable SNII audit ledger', operationId: 'listSniiAuditEvents', security: [{ bearerAuth: [] }], responses: r200('SNII audit events') },
      },

      // ---- PROFECO Complaints ----
      ...crudPaths('profeco-complaints', 'PROFECO Complaints', 'ProfecoComplaint'),
      '/profeco-complaints/export': {
        get: {
          tags: ['PROFECO Complaints'],
          summary: 'Export complaints as JSON or CSV',
          operationId: 'exportProfecoComplaints',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'date_from', in: 'query', schema: { type: 'string', format: 'date' }, description: 'Start date (inclusive)' },
            { name: 'date_to',   in: 'query', schema: { type: 'string', format: 'date' }, description: 'End date (inclusive)' },
            { name: 'status',    in: 'query', schema: { type: 'string', enum: ['recibida', 'en_tramite', 'resuelta', 'archivada'] } },
            { name: 'format',    in: 'query', schema: { type: 'string', enum: ['json', 'csv'] }, description: 'Output format (default: json)' },
          ],
          responses: {
            200: {
              description: 'Complaint export',
              content: {
                'application/json': { schema: { type: 'object' } },
                'text/csv':         { schema: { type: 'string' } },
              },
            },
          },
        },
      },

      // ---- AI Assistant ----
      '/ai/policy': {
        get:  { tags: ['AI Assistant'], summary: 'Get AI reply policy, with month-to-date spend against monthly_budget_usd', operationId: 'getAiPolicy', security: [{ bearerAuth: [] }], responses: r200('AiPolicy') },
        put:  { tags: ['AI Assistant'], summary: 'Upsert AI reply policy', operationId: 'upsertAiPolicy', security: [{ bearerAuth: [] }], requestBody: jsonBody('ai_updateAiPolicy'), responses: r200('AiPolicy') },
      },
      '/ai/providers/catalog': {
        get: { tags: ['AI Assistant'], summary: 'List supported LLM provider kinds', operationId: 'getAiProviderCatalog', security: [{ bearerAuth: [] }], responses: r200('Catalog[]') },
      },
      '/ai/providers/models': {
        get: {
          tags: ['AI Assistant'],
          summary: 'Live model catalog for a provider kind (OpenRouter)',
          description: 'Mirrors OpenRouter\'s public model list so the picker never goes stale. '
            + 'Returns 200 with an empty array and a non-null `error` when the upstream catalog is '
            + 'unreachable, so the form degrades to free text rather than failing.',
          operationId: 'listAiProviderModels',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'kind', in: 'query', required: false, schema: { type: 'string', enum: ['openrouter'], default: 'openrouter' } },
            { name: 'force', in: 'query', required: false, description: 'Set to 1 to bypass the cache.', schema: { type: 'string', enum: ['1'] } },
          ],
          responses: r200('AiProviderModels'),
        },
      },
      '/ai/providers': {
        get:  { tags: ['AI Assistant'], summary: 'List LLM providers', operationId: 'listAiProviders', security: [{ bearerAuth: [] }], responses: r200('AiProvider[]') },
        post: { tags: ['AI Assistant'], summary: 'Create LLM provider', operationId: 'createAiProvider', security: [{ bearerAuth: [] }], requestBody: jsonBody('ai_createAiProvider'), responses: r201('AiProvider') },
      },
      '/ai/providers/{id}': {
        put:    { tags: ['AI Assistant'], summary: 'Update LLM provider', operationId: 'updateAiProvider', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('ai_updateAiProvider'), responses: r200('AiProvider') },
        delete: { tags: ['AI Assistant'], summary: 'Delete LLM provider', operationId: 'deleteAiProvider', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/ai/providers/{id}/verify': {
        post: { tags: ['AI Assistant'], summary: 'Test provider connectivity', operationId: 'verifyAiProvider', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('VerifyResult') },
      },
      '/ai/phrases': {
        get:  { tags: ['AI Assistant'], summary: 'List phrase library entries', operationId: 'listAiPhrases', security: [{ bearerAuth: [] }], responses: r200('AiPhrase[]') },
        post: { tags: ['AI Assistant'], summary: 'Add a phrase', operationId: 'createAiPhrase', security: [{ bearerAuth: [] }], requestBody: jsonBody('ai_createAiPhrase'), responses: r201('AiPhrase') },
      },
      '/ai/phrases/{id}': {
        put:    { tags: ['AI Assistant'], summary: 'Update a phrase', operationId: 'updateAiPhrase', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('ai_updateAiPhrase'), responses: r200('AiPhrase') },
        delete: { tags: ['AI Assistant'], summary: 'Delete a phrase', operationId: 'deleteAiPhrase', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/ai/forbidden-terms': {
        get:  { tags: ['AI Assistant'], summary: 'List forbidden terms', operationId: 'listAiForbiddenTerms', security: [{ bearerAuth: [] }], responses: r200('AiForbiddenTerm[]') },
        post: { tags: ['AI Assistant'], summary: 'Add a forbidden term', operationId: 'createAiForbiddenTerm', security: [{ bearerAuth: [] }], requestBody: jsonBody('ai_createForbiddenTerm'), responses: r201('AiForbiddenTerm') },
      },
      '/ai/forbidden-terms/{id}': {
        delete: { tags: ['AI Assistant'], summary: 'Remove a forbidden term', operationId: 'deleteAiForbiddenTerm', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/ai/reply/draft': {
        post: { tags: ['AI Assistant'], summary: 'Generate a draft reply (never auto-sends)', operationId: 'aiReplyDraft', security: [{ bearerAuth: [] }], requestBody: jsonBody('ai_replyDraft'), responses: r200('AiDraftResult') },
      },
      '/ai/reply/send': {
        post: { tags: ['AI Assistant'], summary: 'Record reviewer decision and optionally send reply', operationId: 'aiReplySend', security: [{ bearerAuth: [] }], requestBody: jsonBody('ai_replySend'), responses: r200('AiSendResult') },
      },
      '/ai/voice-notes/status': {
        get: { tags: ['AI Assistant'], summary: 'Whether WhatsApp voice notes are transcribed for this organization, and what stops them if not', operationId: 'getAiVoiceNotesStatus', security: [{ bearerAuth: [] }], responses: r200('{ ready, reason, provider, model }') },
      },
      '/ai/logs': {
        get: {
          tags: ['AI Assistant'],
          summary: 'List AI reply audit logs',
          operationId: 'listAiReplyLogs',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'ticket_id', in: 'query', schema: { type: 'integer' }, description: 'Filter by ticket' },
            { name: 'action',    in: 'query', schema: { type: 'string', enum: ['proposed', 'edited', 'sent', 'auto_sent', 'discarded', 'failed'] } },
            { name: 'date_from', in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'date_to',   in: 'query', schema: { type: 'string', format: 'date' } },
            { name: 'limit',     in: 'query', schema: { type: 'integer', default: 50 } },
            { name: 'offset',    in: 'query', schema: { type: 'integer', default: 0 } },
          ],
          responses: r200('AiReplyLog[]'),
        },
      },
      // ---- Invoice Settings — §2.2B ----
      '/invoice-settings': {
        get: { tags: ['Invoice Settings'], summary: 'Get invoice settings for current org: branding, and number_prefix (the letters before invoice numbers; null = the default) with default_number_prefix (REM for a Mexican organization, INV otherwise) and effective_number_prefix', operationId: 'getInvoiceSettings', security: [{ bearerAuth: [] }], responses: r200('InvoiceSettings') },
        put: { tags: ['Invoice Settings'], summary: 'Upsert invoice settings. number_prefix: 1 to 10 letters, digits or dashes; left out it is kept, sent empty it goes back to the default. Only invoices created afterwards take it', operationId: 'updateInvoiceSettings', security: [{ bearerAuth: [] }], requestBody: jsonBody('InvoiceSettings'), responses: r200('InvoiceSettings') },
      },

      // ---- Email Settings — per-org outbound SMTP (migration 386) ----
      '/email-settings': {
        get: { tags: ['Email Settings'], summary: 'Get per-org outbound email (SMTP) configuration (password masked)', operationId: 'getEmailSettings', security: [{ bearerAuth: [] }], responses: r200('EmailSettings') },
        put: { tags: ['Email Settings'], summary: 'Update per-org outbound email (SMTP) configuration', operationId: 'updateEmailSettings', security: [{ bearerAuth: [] }], requestBody: jsonBody('EmailSettingsUpdate'), responses: r200('EmailSettings') },
      },
      '/email-settings/test': {
        post: { tags: ['Email Settings'], summary: "Send a test email using the org's (or global fallback) SMTP config", operationId: 'testEmailSettings', security: [{ bearerAuth: [] }], requestBody: jsonBody('EmailSettingsTest'), responses: r200('EmailTestResult') },
      },

      // ---- Backup Settings — remote database-backup destination (migration 404) ----
      '/backup-settings': {
        get: { tags: ['Backup Settings'], summary: 'Get install-wide backup settings (install operator only; secret masked)', operationId: 'getBackupSettings', security: [{ bearerAuth: [] }], responses: r200('BackupSettingsOverview') },
        put: { tags: ['Backup Settings'], summary: 'Update the install-wide remote backup destination (install operator only)', operationId: 'updateBackupSettings', security: [{ bearerAuth: [] }], requestBody: jsonBody('BackupSettingsUpdate'), responses: r200('BackupSettings') },
      },
      '/whatsapp-settings': {
        get: { tags: ['WhatsApp Settings'], summary: 'Get the install-wide WhatsApp (Meta Cloud API) connection (install operator only; secrets reported as set/unset)', operationId: 'getWhatsappSettings', security: [{ bearerAuth: [] }], responses: r200('WhatsappSettingsView') },
        put: { tags: ['WhatsApp Settings'], summary: 'Update the install-wide WhatsApp connection (install operator only; omit = keep, empty = remove)', operationId: 'updateWhatsappSettings', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties: { phone_number_id: { type: ['string', 'null'] }, business_number: { type: ['string', 'null'] }, access_token: { type: ['string', 'null'] }, app_secret: { type: ['string', 'null'] }, verify_token: { type: ['string', 'null'] } } } } } }, responses: r200('WhatsappSettingsView') },
      },
      // ---- VigaFLOW record collector (install-wide; operator only) ----
      '/flow-collector': {
        get: { tags: ['Record Collector'], summary: 'Get the connection to the record collector and its state (install operator only; key reported as set/unset)', operationId: 'getFlowCollector', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The connection and the collector\'s state', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: {
          settings: { type: 'object', properties: { url: { type: 'string' }, has_api_key: { type: 'boolean' }, router_endpoint: { type: 'string' }, tunnel_address: { type: 'string' }, ipfix_port: { type: 'integer' }, configured: { type: 'boolean' }, linked: { type: 'boolean', description: 'Reached through this install\'s WireGuard hub' } } },
          status: { type: 'object', nullable: true, properties: { ok: { type: 'boolean' }, code: { type: 'string' }, error: { type: 'string' }, version: { type: 'string' },
            storage: { type: 'array', items: { type: 'object', properties: { source: { type: 'string' }, hours: { type: 'integer' }, bytes: { type: 'integer' }, oldest: { type: 'integer', nullable: true }, newest: { type: 'integer', nullable: true }, lostRecords: { type: 'integer' } } } },
            sources: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' }, public_key: { type: 'string', nullable: true }, packets: { type: 'integer' }, records: { type: 'integer' }, lastSeen: { type: 'integer', nullable: true } } } },
            unknown: { type: 'array', items: { type: 'object', properties: { address: { type: 'string' }, packets: { type: 'integer' }, lastSeen: { type: 'integer' } } } },
            wireguard: { type: 'object', properties: { enabled: { type: 'boolean' }, public_key: { type: 'string' }, listen_port: { type: 'integer', nullable: true } } } } } } } } } } } }, 403: errorResponse('Install operator only') } },
        put: { tags: ['Record Collector'], summary: 'Update the connection to the record collector (install operator only; omit = keep, empty = remove)', operationId: 'updateFlowCollector', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', additionalProperties: false, properties: { url: { type: 'string', nullable: true }, api_key: { type: 'string', nullable: true }, router_endpoint: { type: 'string', nullable: true }, tunnel_address: { type: 'string', nullable: true }, ipfix_port: { type: 'string', nullable: true } } } } } }, responses: { 200: { description: 'The connection and the collector\'s state', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: {
          settings: { type: 'object', properties: { url: { type: 'string' }, has_api_key: { type: 'boolean' }, router_endpoint: { type: 'string' }, tunnel_address: { type: 'string' }, ipfix_port: { type: 'integer' }, configured: { type: 'boolean' }, linked: { type: 'boolean', description: 'Reached through this install\'s WireGuard hub' } } },
          status: { type: 'object', nullable: true, properties: { ok: { type: 'boolean' }, code: { type: 'string' }, error: { type: 'string' }, version: { type: 'string' },
            storage: { type: 'array', items: { type: 'object', properties: { source: { type: 'string' }, hours: { type: 'integer' }, bytes: { type: 'integer' }, oldest: { type: 'integer', nullable: true }, newest: { type: 'integer', nullable: true }, lostRecords: { type: 'integer' } } } },
            sources: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' }, public_key: { type: 'string', nullable: true }, packets: { type: 'integer' }, records: { type: 'integer' }, lastSeen: { type: 'integer', nullable: true } } } },
            unknown: { type: 'array', items: { type: 'object', properties: { address: { type: 'string' }, packets: { type: 'integer' }, lastSeen: { type: 'integer' } } } },
            wireguard: { type: 'object', properties: { enabled: { type: 'boolean' }, public_key: { type: 'string' }, listen_port: { type: 'integer', nullable: true } } } } } } } } } } } }, 403: errorResponse('Install operator only'), 409: errorResponse('The connection is not set'), 422: errorResponse('A value is wrong'), 502: errorResponse('The collector cannot be reached') } },
      },
      '/flow-collector/sources': {
        put: { tags: ['Record Collector'], summary: 'Replace the list of routers the collector accepts records from (install operator only)', operationId: 'setFlowCollectorSources', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['sources'], properties: { sources: { type: 'array', items: { type: 'object', required: ['name', 'address'], properties: { name: { type: 'string' }, address: { type: 'string' }, public_key: { type: 'string' } } } } } } } } }, responses: { 200: { description: 'The connection and the collector\'s state', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: {
          settings: { type: 'object', properties: { url: { type: 'string' }, has_api_key: { type: 'boolean' }, router_endpoint: { type: 'string' }, tunnel_address: { type: 'string' }, ipfix_port: { type: 'integer' }, configured: { type: 'boolean' }, linked: { type: 'boolean', description: 'Reached through this install\'s WireGuard hub' } } },
          status: { type: 'object', nullable: true, properties: { ok: { type: 'boolean' }, code: { type: 'string' }, error: { type: 'string' }, version: { type: 'string' },
            storage: { type: 'array', items: { type: 'object', properties: { source: { type: 'string' }, hours: { type: 'integer' }, bytes: { type: 'integer' }, oldest: { type: 'integer', nullable: true }, newest: { type: 'integer', nullable: true }, lostRecords: { type: 'integer' } } } },
            sources: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string' }, public_key: { type: 'string', nullable: true }, packets: { type: 'integer' }, records: { type: 'integer' }, lastSeen: { type: 'integer', nullable: true } } } },
            unknown: { type: 'array', items: { type: 'object', properties: { address: { type: 'string' }, packets: { type: 'integer' }, lastSeen: { type: 'integer' } } } },
            wireguard: { type: 'object', properties: { enabled: { type: 'boolean' }, public_key: { type: 'string' }, listen_port: { type: 'integer', nullable: true } } } } } } } } } } } }, 403: errorResponse('Install operator only'), 409: errorResponse('The connection is not set'), 422: errorResponse('A value is wrong'), 502: errorResponse('The collector cannot be reached') } },
      },
      '/organizations/{id}/website-feed': {
        get: { tags: ['Organizations'], summary: 'Whether the organization has a website feed, and its address path', operationId: 'getOrganizationWebsiteFeed', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'The feed state', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { enabled: { type: 'boolean' }, path: { type: 'string', nullable: true, description: 'Path of the feed address on this server; null while the feed is off' } } } } } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Organization not found') } },
        post: { tags: ['Organizations'], summary: 'Turn the website feed on, or replace its address; the address used before stops working', operationId: 'createOrganizationWebsiteFeed', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'The new feed address', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { enabled: { type: 'boolean' }, path: { type: 'string', nullable: true, description: 'Path of the feed address on this server; null while the feed is off' } } } } } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Organization not found') } },
        delete: { tags: ['Organizations'], summary: 'Turn the website feed off', operationId: 'deleteOrganizationWebsiteFeed', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'The feed is off', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { enabled: { type: 'boolean' }, path: { type: 'string', nullable: true, description: 'Path of the feed address on this server; null while the feed is off' } } } } } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Organization not found') } },
      },
      '/organizations/{id}/branches': {
        get: { tags: ['Organizations'], summary: 'The branches the organization keeps for its own website', operationId: 'listOrganizationBranchs', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'The list', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, opening_hours: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true }, show_on_website: { type: 'boolean' }, sort_order: { type: 'integer' } } } } } } } } }, 403: errorResponse('Another organization') } },
        post: { tags: ['Organizations'], summary: 'Add a branch for the website', operationId: 'createOrganizationBranch', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, opening_hours: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true }, show_on_website: { type: 'boolean' }, sort_order: { type: 'integer' } } } } } }, responses: { 201: { description: 'Added', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, opening_hours: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true }, show_on_website: { type: 'boolean' }, sort_order: { type: 'integer' } } } } } } } }, 403: errorResponse('Another organization'), 422: errorResponse('A value is wrong') } },
      },
      '/organizations/{id}/branches/{itemId}': {
        put: { tags: ['Organizations'], summary: 'Change a branch; only the fields sent are changed', operationId: 'updateOrganizationBranch', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, opening_hours: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true }, show_on_website: { type: 'boolean' }, sort_order: { type: 'integer' } } } } } }, responses: { 200: { description: 'Changed', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, opening_hours: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true }, show_on_website: { type: 'boolean' }, sort_order: { type: 'integer' } } } } } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Not found'), 422: errorResponse('A value is wrong') } },
        delete: { tags: ['Organizations'], summary: 'Remove a branch', operationId: 'deleteOrganizationBranch', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Removed', content: { 'application/json': { schema: { type: 'object' } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Not found') } },
      },
      '/organizations/{id}/notices': {
        get: { tags: ['Organizations'], summary: 'The notices the organization keeps for its own website', operationId: 'listOrganizationNotices', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'The list', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, body: { type: 'string', nullable: true }, published_on: { type: 'string', format: 'date' }, expires_on: { type: 'string', format: 'date', nullable: true }, show_on_website: { type: 'boolean' } } } } } } } } }, 403: errorResponse('Another organization') } },
        post: { tags: ['Organizations'], summary: 'Add a notice for the website', operationId: 'createOrganizationNotice', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, body: { type: 'string', nullable: true }, published_on: { type: 'string', format: 'date' }, expires_on: { type: 'string', format: 'date', nullable: true }, show_on_website: { type: 'boolean' } } } } } }, responses: { 201: { description: 'Added', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, body: { type: 'string', nullable: true }, published_on: { type: 'string', format: 'date' }, expires_on: { type: 'string', format: 'date', nullable: true }, show_on_website: { type: 'boolean' } } } } } } } }, 403: errorResponse('Another organization'), 422: errorResponse('A value is wrong') } },
      },
      '/organizations/{id}/notices/{itemId}': {
        put: { tags: ['Organizations'], summary: 'Change a notice; only the fields sent are changed', operationId: 'updateOrganizationNotice', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, body: { type: 'string', nullable: true }, published_on: { type: 'string', format: 'date' }, expires_on: { type: 'string', format: 'date', nullable: true }, show_on_website: { type: 'boolean' } } } } } }, responses: { 200: { description: 'Changed', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { id: { type: 'integer' }, title: { type: 'string' }, body: { type: 'string', nullable: true }, published_on: { type: 'string', format: 'date' }, expires_on: { type: 'string', format: 'date', nullable: true }, show_on_website: { type: 'boolean' } } } } } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Not found'), 422: errorResponse('A value is wrong') } },
        delete: { tags: ['Organizations'], summary: 'Remove a notice', operationId: 'deleteOrganizationNotice', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'Removed', content: { 'application/json': { schema: { type: 'object' } } } }, 403: errorResponse('Another organization'), 404: errorResponse('Not found') } },
      },
      '/public/site/{key}': {
        get: { tags: ['Public'], summary: "No session: what the organization's own website shows. The plans marked for the website with their tariff registration numbers, the contact details, the branches, the notices in force and the legal links. Readable from any origin; cached for five minutes", operationId: 'getPublicSiteFeed', security: [], parameters: [{ name: 'key', in: 'path', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'The feed', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { organization: { type: 'object', properties: { name: { type: 'string' }, email: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, country: { type: 'string', nullable: true }, currency: { type: 'string' }, website: { type: 'string', nullable: true }, online_payment_url: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true } } }, plans: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string', nullable: true }, download_speed_mbps: { type: 'number' }, upload_speed_mbps: { type: 'number' }, data_cap_gb: { type: 'number', nullable: true }, price: { type: 'string' }, currency: { type: 'string' }, billing_cycle: { type: 'string' }, access_technology: { type: 'string' }, service_class: { type: 'string' }, tariff_registration_number: { type: 'string', nullable: true } } } }, branches: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, address: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, zip_code: { type: 'string', nullable: true }, phone: { type: 'string', nullable: true }, opening_hours: { type: 'string', nullable: true }, map_url: { type: 'string', nullable: true } } } }, notices: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string', nullable: true }, published_on: { type: 'string', format: 'date' }, expires_on: { type: 'string', format: 'date', nullable: true } } } }, legal: { type: 'object', nullable: true, properties: { profeco_registro: { type: 'string', nullable: true }, carta_derechos_url: { type: 'string', nullable: true }, codigo_practicas_url: { type: 'string', nullable: true }, codigo_etica_url: { type: 'string', nullable: true } } } } } } } } } }, 404: errorResponse('FEED_NOT_FOUND'), 429: errorResponse('Too many requests') } },
      },
      '/flow-collector/setup-code': {
        post: { tags: ['Record Collector'], summary: 'Set up a new collector: give it a place on the WireGuard hub and return the code its installer asks for (install operator only; the code is returned once; a collector set up before is disconnected)', operationId: 'createFlowCollectorSetupCode', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The setup code, with the connection and the collector\'s state', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { code: { type: 'string' }, settings: { type: 'object' }, status: { type: 'object', nullable: true } } } } } } } }, 403: errorResponse('Install operator only'), 409: errorResponse('The WireGuard hub is off'), 422: errorResponse('A value is wrong') } },
      },
      '/flow-collector/routeros': {
        get: { tags: ['Record Collector'], summary: 'RouterOS 7 commands that connect one router to the collector (install operator only)', operationId: 'getFlowCollectorRouterScript', security: [{ bearerAuth: [] }], parameters: [{ name: 'address', in: 'query', required: true, description: 'The router\'s address inside the tunnel', schema: { type: 'string' } }], responses: { 200: { description: 'The script', content: { 'text/plain': { schema: { type: 'string' } } } }, 403: errorResponse('Install operator only'), 409: errorResponse('The connection is not set'), 422: errorResponse('A value is wrong'), 502: errorResponse('The collector cannot be reached') } },
      },
      '/flow-collector/routers': {
        get: { tags: ['Record Collector'], summary: 'Routers managed through their API, which can be connected to the collector with one request (install operator only)', operationId: 'listFlowCollectorRouters', security: [{ bearerAuth: [] }], responses: { 200: { description: 'OK' }, 403: { description: 'Install operator only' } } },
      },
      '/flow-collector/routers/connect': {
        post: { tags: ['Record Collector'], summary: 'Set one router up through its API (tunnel to the collector and NAT event export), read its public key and add it to the collector (install operator only)', operationId: 'connectFlowCollectorRouter', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['nas_id'], properties: { nas_id: { type: 'integer' }, name: { type: 'string' }, address: { type: 'string', description: 'Address inside the tunnel; the next free one when omitted' } } } } } }, responses: { 200: { description: 'OK' }, 403: { description: 'Install operator only' }, 422: { description: 'The router is not managed through its API, or the name or address cannot be used' }, 502: { description: 'The router or the collector could not be reached' } } },
      },
      '/whatsapp-settings/test': {
        post: { tags: ['WhatsApp Settings'], summary: 'Ask Meta about the configured number with the configured token (install operator only)', operationId: 'testWhatsappSettings', security: [{ bearerAuth: [] }], responses: r200('WhatsappTestResult') },
      },
      '/backup-settings/test': {
        post: { tags: ['Backup Settings'], summary: 'Test the effective remote destination (install operator only)', operationId: 'testBackupSettings', security: [{ bearerAuth: [] }], responses: r200('BackupTestResult') },
      },
      '/backup-settings/runs': {
        get: { tags: ['Backup Settings'], summary: 'List install-wide backup runs and files (install operator only)', operationId: 'listBackupRuns', security: [{ bearerAuth: [] }], responses: r200('BackupRunsList') },
      },
      '/backup-settings/run-now': {
        post: { tags: ['Backup Settings'], summary: 'Trigger an install-wide database backup (install operator only)', operationId: 'runBackupNow', security: [{ bearerAuth: [] }], responses: { 202: { description: 'Backup started', content: { 'application/json': { schema: { type: 'object' } } } } } },
      },
      '/backup-settings/download/{filename}': {
        get: { tags: ['Backup Settings'], summary: 'Download a full database backup (install operator only; audit-logged)', operationId: 'downloadBackupFile', security: [{ bearerAuth: [] }], parameters: [{ name: 'filename', in: 'path', required: true, schema: { type: 'string' } }], responses: r200File('application/gzip') },
      },

      // ---- Late Fee Rules — §2.2B ----
      ...crudPaths('late-fee-rules', 'Late Fee Rules', 'LateFeeRule'),

      // ---- Payment Reminders — §2.2B ----
      '/payment-reminder-settings': {
        get: { tags: ['Payment Reminders'], summary: 'Get payment reminder schedule settings', operationId: 'getPaymentReminderSettings', security: [{ bearerAuth: [] }], responses: r200('PaymentReminderSettings') },
        put: { tags: ['Payment Reminders'], summary: 'Upsert payment reminder schedule settings', operationId: 'updatePaymentReminderSettings', security: [{ bearerAuth: [] }], requestBody: jsonBody('PaymentReminderSettings'), responses: r200('PaymentReminderSettings') },
      },

      // ---- Payment Plans — §2.3 ----
      ...crudPaths('payment-plans', 'Payment Plans', 'PaymentPlan'),
      '/payment-plans/{id}/installments/{seq}/pay': { post: { tags: ['Payment Plans'], summary: 'Record payment for a specific installment', operationId: 'payPlanInstallment', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'seq', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('paymentPlans_payInstallmentSchema'), responses: r200('Installment') } },

      // ---- Cash Reconciliation — §2.3 ----
      '/cash-reconciliation/sessions': {
        get: { tags: ['Cash Reconciliation'], summary: "List cash reconciliation sessions: all of them for the company's admin; for anyone else their own open session and their counts not settled", operationId: 'listCashReconciliationSessions', security: [{ bearerAuth: [] }], parameters: dateRangeParams('the day the cashier was opened'), responses: r200('CashReconciliationSession[]') },
        post: { tags: ['Cash Reconciliation'], summary: 'Open a new cash reconciliation session', operationId: 'openCashReconciliationSession', security: [{ bearerAuth: [] }], requestBody: jsonBody('cashReconciliation_openSessionSchema'), responses: r201('CashReconciliationSession') },
      },
      '/cash-reconciliation/sessions/{id}': {
        get: { tags: ['Cash Reconciliation'], summary: "Get session detail with included cash payments. The company's admin: any session; a supervisor: open sessions and counts not settled; anyone else: the same of their own (404 otherwise)", operationId: 'getCashReconciliationSession', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CashReconciliationSession') },
      },
      '/cash-reconciliation/sessions/{id}/close': { post: { tags: ['Cash Reconciliation'], summary: 'Close a session with counted total', operationId: 'closeCashReconciliationSession', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cashReconciliation_closeSessionSchema'), responses: r200('CashReconciliationSession') } },
      '/cash-reconciliation/sessions/{id}/approve': { post: { tags: ['Cash Reconciliation'], summary: 'Approve a closed or disputed session whose count did not match (a matching count is approved when the session is closed). Needs a note; not allowed on your own session (403 OWN_CASHIER) unless you are the admin of the organization', operationId: 'approveCashReconciliationSession', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: false, content: { 'application/json': { schema: { type: 'object', properties: { note: { type: 'string', maxLength: 1000 } } } } } }, responses: r200('CashReconciliationSession') } },
      '/cash-reconciliation/sessions/{id}/dispute': { post: { tags: ['Cash Reconciliation'], summary: 'Dispute a closed session whose count did not match. Needs a note; not allowed on your own session (403 OWN_CASHIER) unless you are the admin of the organization', operationId: 'disputeCashReconciliationSession', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['note'], properties: { note: { type: 'string', minLength: 3, maxLength: 1000 } } } } } }, responses: r200('CashReconciliationSession') } },
      '/cash-reconciliation/opening': { get: { tags: ['Cash Reconciliation'], summary: 'What the drawer of the caller should hold when they open: the count of their last close, or null when there is none to compare with', operationId: 'getCashierOpening', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The expected opening cash', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { expected: { type: ['number', 'null'] } } } } } } } } } } },
      '/cash-reconciliation/rules': {
        get: { tags: ['Cash Reconciliation'], summary: 'The cashier rules of the organization: match tolerance, hours a cashier may stay open, the cash pickup threshold and whether it is strict', operationId: 'getCashierRules', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The rules', content: { 'application/json': { schema: { type: 'object', properties: { data: cashierRulesSchema() } } } } } } },
        put: { tags: ['Cash Reconciliation'], summary: 'A supervisor sets the cash pickup threshold (0 turns the reminder off) and whether a cashier holding that much is stopped from taking more cash or only reminded', operationId: 'updateCashierRules', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', properties: { pickup_threshold: { type: 'number', minimum: 0 }, pickup_strict: { type: 'boolean' } } } } } }, responses: { 200: { description: 'The rules', content: { 'application/json': { schema: { type: 'object', properties: { data: cashierRulesSchema() } } } } } } },
      },
      '/cash-reconciliation/sessions/{id}/pickups': { post: { tags: ['Cash Reconciliation'], summary: 'A supervisor takes cash out of an open session. It waits for the owner of the session to confirm it (an admin taking from their own session is confirmed at once); not allowed on your own session otherwise (403 OWN_CASHIER)', operationId: 'createCashPickup', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['amount'], properties: { amount: { type: 'number', minimum: 0.01 }, note: { type: 'string', maxLength: 500 } } } } } }, responses: { 201: { description: 'The pickup', content: { 'application/json': { schema: { type: 'object', properties: { data: cashPickupSchema() } } } } } } } },
      '/cash-reconciliation/pickups/{id}/confirm': { post: { tags: ['Cash Reconciliation'], summary: 'The other person confirms a pending cash pickup (the owner of the session for one a supervisor recorded, the receiver for a hand-over the owner started); from then on it lowers what the drawer should hold', operationId: 'confirmCashPickup', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'The pickup', content: { 'application/json': { schema: { type: 'object', properties: { data: cashPickupSchema() } } } } } } } },
      '/cash-reconciliation/pickups/{id}/cancel': { post: { tags: ['Cash Reconciliation'], summary: 'Cancel a pending cash pickup: by the owner of the session or the person taking the cash', operationId: 'cancelCashPickup', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'The pickup', content: { 'application/json': { schema: { type: 'object', properties: { data: cashPickupSchema() } } } } } } } },
      '/cash-reconciliation/staff': { get: { tags: ['Cash Reconciliation'], summary: "One line per person who has a cashier: what the drawer holds (live when open, the last count when closed), status 'ok' or 'mismatch', and reasons (closing_difference, opening_difference, over_limit, open_too_long). Each line carries differences: what the person's closing and opening counts came out short and over by, with the net and how many counts differed, for the business month and since their first cashier. The company's admin and supervisors get everyone; anyone else only their own line (meta.scope)", operationId: 'listCashierStaff', security: [{ bearerAuth: [] }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/cash-reconciliation/staff/{userId}/limit': {
        put: { tags: ['Cash Reconciliation'], summary: "A supervisor sets one person's cash limit (0 = none for this person) and whether a cashier at the limit is stopped from taking more cash. A person with no limit of their own follows the organization's. Not one's own, except the company's admin (403 OWN_CASHIER). Needs cash_reconciliation.approve", operationId: 'setCashierUserLimit', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['pickup_threshold'], properties: { pickup_threshold: { type: 'number', minimum: 0 }, pickup_strict: { type: 'boolean' } } } } } }, responses: { 200: { description: 'The limit now', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { pickup_threshold: { type: 'number' }, pickup_strict: { type: 'boolean' }, own: { type: 'boolean', description: 'Set for this person, not taken from the organization' } } } } } } } } } },
        delete: { tags: ['Cash Reconciliation'], summary: "Put a person back on the organization's cash limit. Needs cash_reconciliation.approve", operationId: 'clearCashierUserLimit', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'The limit now', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { pickup_threshold: { type: 'number' }, pickup_strict: { type: 'boolean' }, own: { type: 'boolean', description: 'Set for this person, not taken from the organization' } } } } } } } } } },
      },
      '/cash-reconciliation/staff/{userId}/receivers': { put: { tags: ['Cash Reconciliation'], summary: "A supervisor names the people who receive one person's cash. With any named, only they (and the company's admin) take a pickup from that cashier, and its owner can hand cash over to one of them. An empty list puts the cashier back on any supervisor. Not for one's own cashier, except the company's admin (403 OWN_CASHIER). Needs cash_reconciliation.approve", operationId: 'setCashierReceivers', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['receiver_user_ids'], properties: { receiver_user_ids: { type: 'array', items: { type: 'integer', minimum: 1 } } } } } } }, responses: { 200: { description: 'The receivers now', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { user_id: { type: 'integer' }, name: { type: ['string', 'null'] } } } } } } } } } } } },
      '/cash-reconciliation/receiver-candidates': { get: { tags: ['Cash Reconciliation'], summary: 'The people who can be named as a receiver: active staff who may review cashiers, and admins. Needs cash_reconciliation.approve', operationId: 'listCashierReceiverCandidates', security: [{ bearerAuth: [] }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'array', items: { type: 'object', properties: { user_id: { type: 'integer' }, name: { type: ['string', 'null'] } } } } } } } } } } } },
      '/cash-reconciliation/receivers': { get: { tags: ['Cash Reconciliation'], summary: 'For supervisors: everyone who received cash from cashiers, with what they received, deposited and still hold, and the hand-overs waiting for them. Needs cash_reconciliation.approve', operationId: 'listCashReceivers', security: [{ bearerAuth: [] }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/cash-reconciliation/received': { get: { tags: ['Cash Reconciliation'], summary: 'What the caller received from cashiers: the hand-overs waiting for them to confirm, what they hold (confirmed pickups minus their deposits) and their latest bank deposits', operationId: 'getReceivedCash', security: [{ bearerAuth: [] }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/cash-reconciliation/deposits': { post: { tags: ['Cash Reconciliation'], summary: 'A receiver records that cash they hold went to the bank. Never more than they hold (422)', operationId: 'createCashDeposit', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['amount', 'deposited_on', 'reference'], properties: { amount: { type: 'number', minimum: 0.01 }, deposited_on: { type: 'string', format: 'date' }, reference: { type: 'string', maxLength: 200 }, note: { type: 'string', maxLength: 500 } } } } } }, responses: { 201: { description: 'What the caller holds now', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/cash-reconciliation/sessions/{id}/hand-overs': { post: { tags: ['Cash Reconciliation'], summary: 'The owner of an open session hands cash to one of the people named as their receivers. It waits for that person to confirm it; a receiver who disagrees cancels it and the owner starts another', operationId: 'startCashHandOver', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['amount', 'receiver_user_id'], properties: { amount: { type: 'number', minimum: 0.01 }, receiver_user_id: { type: 'integer', minimum: 1 }, note: { type: 'string', maxLength: 500 } } } } } }, responses: { 201: { description: 'The pickup', content: { 'application/json': { schema: { type: 'object', properties: { data: cashPickupSchema() } } } } } } } },
      '/cash-reconciliation/staff/{userId}': { get: { tags: ['Cash Reconciliation'], summary: "One person's cashiers: their line, the rules, and sessions. scope 'full' (the company's admin only) lists every session; scope 'supervisor' (a supervisor, or the person themself) only the open one and the counts that did not match and are not settled. 404 for a person the caller may not see", operationId: 'getCashierStaff', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'object' } } } } } } },
      '/cash-reconciliation/my-cashier': { get: { tags: ['Cash Reconciliation'], summary: "The caller's own open session (when opened, cash recorded so far, whether it is past the organization's cashier_max_open_hours), or null", operationId: 'getMyCashier', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The open session or null', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: ['object', 'null'], properties: { id: { type: 'integer' }, opened_at: { type: 'string', format: 'date-time' }, hours_open: { type: 'integer' }, expected_total: { type: 'number' }, max_open_hours: { type: 'integer' }, overdue: { type: 'boolean' } } } } } } } } } } },
      '/cash-reconciliation/attention': { get: { tags: ['Cash Reconciliation'], summary: 'For supervisors: sessions open longer than cashier_max_open_hours and the number of closed sessions waiting for a review', operationId: 'getCashierAttention', security: [{ bearerAuth: [] }], responses: { 200: { description: 'What needs a supervisor', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { max_open_hours: { type: 'integer' }, awaiting_review: { type: 'integer' }, overdue_open: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, agent_user_id: { type: 'integer' }, agent_name: { type: ['string', 'null'] }, opened_at: { type: 'string', format: 'date-time' }, hours_open: { type: 'integer' } } } } } } } } } } } } } },

      // ---- Communication — §1.4 ----
      '/message-outbox': { get: { tags: ['Communication'], summary: 'Outgoing messages (email, SMS, WhatsApp, push) with their delivery state; bodies are on GET /message-outbox/{id}', operationId: 'listMessageOutbox', security: [{ bearerAuth: [] }], parameters: [
        { name: 'status', in: 'query', schema: { type: 'string', enum: ['queued', 'claimed', 'sending', 'sent', 'skipped', 'failed', 'outcome_unknown', 'cancelled'] } },
        { name: 'channel', in: 'query', schema: { type: 'string', enum: ['email', 'sms', 'whatsapp', 'push'] } },
        { name: 'client_id', in: 'query', schema: { type: 'integer', minimum: 1 } },
        { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200, default: 50 } },
      ], responses: r200('OutboxMessage[]') } },
      '/message-outbox/summary': { get: { tags: ['Communication'], summary: 'Counts by status and channel: everything still open, plus the last day of finished messages', operationId: 'getMessageOutboxSummary', security: [{ bearerAuth: [] }], responses: r200('{ status, channel, count }[]') } },
      '/message-outbox/{id}': { get: { tags: ['Communication'], summary: 'One outgoing message with its body; attachments as names and sizes only', operationId: 'getMessageOutbox', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OutboxMessage') } },
      '/message-outbox/{id}/retry': { post: { tags: ['Communication'], summary: 'Queue a failed, cancelled or outcome-unknown message again (outcome_unknown needs confirm_possible_duplicate)', operationId: 'retryMessageOutbox', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { confirm_possible_duplicate: { type: 'boolean' } } }, 'Retry options', false), responses: { ...r200('OutboxMessage'), 409: errorResponse('OUTBOX_NOT_RETRYABLE, OUTBOX_POSSIBLE_DUPLICATE or OUTBOX_CHANGED') } } },
      '/message-outbox/{id}/cancel': { post: { tags: ['Communication'], summary: 'Cancel a queued, failed or outcome-unknown message', operationId: 'cancelMessageOutbox', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('OutboxMessage'), 409: errorResponse('OUTBOX_NOT_CANCELLABLE or OUTBOX_CHANGED') } } },
      ...crudPaths('communication-campaigns', 'Communication', 'CommunicationCampaign'),
      '/communication-campaigns/{id}/restore': { post: { tags: ['Communication'], summary: 'Restore a soft-deleted campaign', operationId: 'restoreCommunicationCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CommunicationCampaign') } },
      '/communication-campaigns/{id}/dispatch': { post: { tags: ['Communication'], summary: 'Dispatch a campaign — build recipient list and queue messages', operationId: 'dispatchCommunicationCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DispatchResult') } },
      '/communication-campaigns/{id}/messages': {
        get: {
          tags: ['Communication'],
          summary: 'List per-recipient messages for a campaign',
          operationId: 'listCampaignMessages',
          security: [{ bearerAuth: [] }],
          parameters: [
            idParam(),
            { name: 'status', in: 'query', schema: { type: 'string', enum: ['queued', 'sent', 'delivered', 'opened', 'bounced', 'failed'] } },
            { name: 'page',   in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit',  in: 'query', schema: { type: 'integer', default: 50 } },
          ],
          responses: r200('CampaignMessage[]'),
        },
      },
      '/clients/{clientId}/dnd': {
        get: {
          tags: ['Communication'],
          summary: 'Get DND preferences for a client',
          operationId: 'getClientDnd',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: r200('DndPreference[]'),
        },
        put: {
          tags: ['Communication'],
          summary: 'Upsert all DND channel preferences for a client',
          operationId: 'putClientDnd',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } }],
          requestBody: jsonBody('DndPreference[]'),
          responses: r200('DndPreference[]'),
        },
      },
      '/clients/{clientId}/dnd/{channel}': {
        patch: {
          tags: ['Communication'],
          summary: 'Upsert DND preference for a single channel',
          operationId: 'patchClientDndChannel',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } },
            { name: 'channel',  in: 'path', required: true, schema: { type: 'string', enum: ['email', 'sms', 'whatsapp', 'all'] } },
          ],
          requestBody: jsonBody('DndPreference'),
          responses: r200('DndPreference'),
        },
      },
      '/communication/delivery-webhook': {
        post: {
          tags: ['Communication'],
          summary: 'Delivery status callback from provider (webhook)',
          description: 'Updates a campaign message\'s delivery state and applies what the report means for the recipient: a hard bounce (status bounced, or a Twilio ErrorCode 21211/21614/30005/30006) stops sends to that address until it changes; complained withdraws marketing consent; unsubscribed (or Twilio ErrorCode 21610, STOP) opts the client out of the channel.',
          operationId: 'communicationDeliveryWebhook',
          requestBody: jsonBody('DeliveryStatus'),
          responses: r200('updated or skipped'),
        },
      },

      // ---- Refund Requests — §2.5.1 ----
      ...crudPaths('refund-requests', 'Refund Requests', 'RefundRequest'),
      '/refund-requests/{id}/review': { post: { tags: ['Refund Requests'], summary: 'Approve or reject a refund request', operationId: 'reviewRefundRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('refundRequests_reviewRefundRequestSchema'), responses: r200('RefundRequest') } },
      '/refund-requests/{id}/process': { post: { tags: ['Refund Requests'], summary: 'Process an approved refund request (issue credit, credit_note, or mark gateway refund)', operationId: 'processRefundRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('refundRequests_processRefundRequestSchema'), responses: r200('RefundRequest') } },

      // ---- Billing Disputes — §2.5.2 ----
      ...crudPaths('billing-disputes', 'Billing Disputes', 'BillingDispute'),
      '/billing-disputes/{id}/transition': { post: { tags: ['Billing Disputes'], summary: 'Transition dispute status (open → investigating → resolved)', operationId: 'transitionBillingDispute', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('billingDisputes_transitionBillingDisputeSchema'), responses: r200('BillingDispute') } },
      '/billing-disputes/{id}/evidence': {
        get: { tags: ['Billing Disputes'], summary: 'List evidence files for a dispute', operationId: 'listDisputeEvidence', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DisputeEvidence[]') },
        post: { tags: ['Billing Disputes'], summary: 'Upload evidence file (multipart/form-data)', operationId: 'uploadDisputeEvidence', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' }, note: { type: 'string' } } } } } }, responses: r201('DisputeEvidence') } },
      '/billing-disputes/{id}/evidence/{evidenceId}/download': { get: { tags: ['Billing Disputes'], summary: 'Download evidence file', operationId: 'downloadDisputeEvidence', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'evidenceId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200File('application/octet-stream') } },

      // ---- Chargebacks — §2.5.3 ----
      ...crudPaths('chargebacks', 'Chargebacks', 'Chargeback'),

      // ---- Billing Adjustments — §2.5.4 ----
      '/billing-adjustments': {
        get: { tags: ['Billing Adjustments'], summary: 'List billing adjustments with filters', operationId: 'listBillingAdjustments', security: [{ bearerAuth: [] }], parameters: [{ name: 'client_id', in: 'query', schema: { type: 'integer' } }, { name: 'entity_type', in: 'query', schema: { type: 'string', enum: ['invoice', 'payment', 'credit_note', 'balance'] } }, { name: 'date_from', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'date_to', in: 'query', schema: { type: 'string', format: 'date' } }], responses: r200('BillingAdjustment[]') },
        post: { tags: ['Billing Adjustments'], summary: 'Make a billing adjustment: a credit issues a credit note (and its CFDI de egreso when the invoice is stamped), a charge issues an invoice', operationId: 'createBillingAdjustment', security: [{ bearerAuth: [] }], requestBody: jsonBody('billingAdjustments_createBillingAdjustmentSchema'), responses: r201('BillingAdjustment') },
      },
      '/billing-adjustments/preview': {
        get: { tags: ['Billing Adjustments'], summary: "What the adjustment form shows before saving: the client's balance, the chosen invoice's open and creditable amounts, and the outage credit percentage", operationId: 'previewBillingAdjustment', security: [{ bearerAuth: [] }], parameters: [{ name: 'client_id', in: 'query', required: true, schema: { type: 'integer' } }, { name: 'invoice_id', in: 'query', schema: { type: 'integer' } }], responses: r200('BillingAdjustmentPreview') },
      },
      '/billing-adjustments/{id}': {
        get: { tags: ['Billing Adjustments'], summary: 'Get a billing adjustment', operationId: 'getBillingAdjustment', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BillingAdjustment') },
      },

      '/ai/metrics': {
        get: {
          tags: ['AI Assistant'],
          summary: 'Aggregate AI usage metrics for the current org',
          operationId: 'getAiMetrics',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'month', in: 'query', schema: { type: 'string', pattern: '^\\d{4}-\\d{2}$' }, description: 'YYYY-MM (defaults to current UTC month)' },
          ],
          responses: r200('AiMetrics'),
        },
      },

      // ---- PPPoE Service Profiles — §4B ----
      ...crudPaths('pppoe-service-profiles', 'PPPoE Service Profiles', 'PppoeServiceProfile'),
      '/pppoe-service-profiles/{id}/restore': { post: { tags: ['PPPoE Service Profiles'], summary: 'Restore a soft-deleted PPPoE service profile', operationId: 'restorePppoeServiceProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('PppoeServiceProfile') } },

      // ---- PPPoE Diagnostics + Event Ingest — §4B ----
      '/pppoe/diagnostics/auth-failures': {
        get: {
          tags: ['PPPoE'],
          summary: 'Classify auth failures from radpostauth',
          operationId: 'getPppoeAuthFailures',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'Start datetime filter' },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'End datetime filter' },
            { name: 'username', in: 'query', schema: { type: 'string' }, description: 'Filter by username' },
          ],
          responses: pppoeAuthFailuresResponse(),
        },
      },
      '/pppoe/diagnostics/readiness': {
        get: {
          tags: ['PPPoE'],
          summary: 'Report whether each PPPoE diagnostics telemetry source is configured and receiving data',
          operationId: 'getPppoeDiagnosticsReadiness',
          security: [{ bearerAuth: [] }],
          responses: pppoeReadinessResponse(),
        },
      },
      '/pppoe/diagnostics/mtu-issues': {
        get: {
          tags: ['PPPoE'],
          summary: 'Detect MTU misconfiguration advisories',
          operationId: 'getPppoeMtuIssues',
          security: [{ bearerAuth: [] }],
          responses: pppoeMtuAdvisoriesResponse(),
        },
      },
      '/pppoe/events': {
        get: {
          tags: ['PPPoE'],
          summary: 'List PPPoE event log entries',
          operationId: 'listPppoeEvents',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } },
            { name: 'username', in: 'query', schema: { type: 'string' } },
            { name: 'mac', in: 'query', schema: { type: 'string' } },
            { name: 'stage', in: 'query', schema: { type: 'string', enum: ['PADI','PADO','PADR','PADS','PADT','LCP','IPCP','IPV6CP','AUTH','OTHER'] } },
            { name: 'severity', in: 'query', schema: { type: 'string', enum: ['info','warning','error'] } },
            { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
          ],
          responses: pppoeEventsResponse(),
        },
      },
      '/pppoe/events/tenant': {
        post: {
          tags: ['PPPoE'],
          summary: 'Organization-bound PPPoE event ingest',
          description: 'Requires an organization API token whose only scope is pppoe_events:ingest, held by a user with pppoe_events.ingest. nas_id must be an active NAS of the token organization.',
          operationId: 'ingestTenantPppoeEvent',
          security: [{ apiKeyAuth: [] }],
          requestBody: pppoeEventIngestBody(),
          responses: {
            ...pppoeEventIngestResponse(),
            401: { description: 'Missing or invalid API token' },
            403: { description: 'Not an API token, token has scopes other than pppoe_events:ingest, or the user lacks pppoe_events.ingest' },
            422: { description: 'Invalid payload or nas_id is not an active NAS of the token organization' },
            429: { description: 'Per-token or collector ingest rate exceeded' },
          },
        },
      },

      // ---- DHCP Servers — §5.1 ----
      ...crudPaths('dhcp-servers', 'DHCP Servers', 'DhcpServer'),
      '/dhcp-servers/{id}/reservations': {
        get: { tags: ['DHCP Servers'], summary: 'List static reservations for a DHCP server', operationId: 'listDhcpReservations', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DhcpReservation[]') },
        post: { tags: ['DHCP Servers'], summary: 'Record a static DHCP reservation (not pushed to the server)', operationId: 'createDhcpReservation', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('dhcpServers_createDhcpReservation'), responses: r201('DhcpReservation') },
      },
      '/dhcp-servers/reservations/{rid}': {
        put: { tags: ['DHCP Servers'], summary: 'Update a static DHCP reservation', operationId: 'updateDhcpReservation', security: [{ bearerAuth: [] }], parameters: [{ name: 'rid', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('dhcpServers_updateDhcpReservation'), responses: r200('DhcpReservation') },
        delete: { tags: ['DHCP Servers'], summary: 'Delete a static DHCP reservation', operationId: 'deleteDhcpReservation', security: [{ bearerAuth: [] }], parameters: [{ name: 'rid', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },

      // ---- NAT Management — §5.1 ----
      ...crudPaths('nat-pools', 'NAT Management', 'NatPool'),
      '/nat-pools/{id}/port-blocks': { get: { tags: ['NAT Management'], summary: 'Sizes of the pool\'s fixed port block plan', operationId: 'getNatPoolPortBlocks', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'The plan', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', properties: { internal_subnet: { type: 'string' }, private_addresses: { type: 'integer' }, public_addresses: { type: 'integer' }, port_range_start: { type: 'integer' }, port_range_end: { type: 'integer' }, ports_per_subscriber: { type: 'integer' }, subscribers_per_public_address: { type: 'integer' }, capacity: { type: 'integer' }, fits: { type: 'boolean' }, public_addresses_needed: { type: 'integer' } } } } } } } }, 404: errorResponse('Pool not found'), 422: errorResponse('A pool setting is missing or wrong') } } },
      '/nat-pools/{id}/port-blocks/lookup': { get: { tags: ['NAT Management'], summary: 'The port block of a private address, or the private address that owns a public address and port', operationId: 'lookupNatPoolPortBlock', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'private_ip', in: 'query', schema: { type: 'string' } }, { name: 'public_ip', in: 'query', schema: { type: 'string' } }, { name: 'port', in: 'query', schema: { type: 'integer' } }], responses: { 200: { description: 'The block, or null when nobody owns it', content: { 'application/json': { schema: { type: 'object', properties: { data: { type: 'object', nullable: true, properties: { private_ip: { type: 'string' }, public_ip: { type: 'string' }, port_start: { type: 'integer' }, port_end: { type: 'integer' } } } } } } } }, 404: errorResponse('Pool not found'), 422: errorResponse('An address, port or pool setting is missing or wrong') } } },
      '/nat-pools/{id}/port-blocks/routeros': { get: { tags: ['NAT Management'], summary: 'RouterOS 7 commands that put the fixed port block plan on the router', operationId: 'getNatPoolPortBlockScript', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'wan', in: 'query', description: 'Interface list facing the internet (default WAN)', schema: { type: 'string' } }], responses: { 200: { description: 'The script', content: { 'text/plain': { schema: { type: 'string' } } } }, 404: errorResponse('Pool not found'), 422: errorResponse('The plan does not fit, or a pool setting is missing or wrong') } } },

      // ---- PTR Records — §5.1 ----
      ...crudPaths('ptr-records', 'PTR Records', 'PtrRecord'),

      // ---- IPv6 Management — §5.2 ----
      '/ipv6/ra-guard': {
        get: { tags: ['IPv6 Management'], summary: 'List RA Guard policies', operationId: 'listRaGuardPolicies', security: [{ bearerAuth: [] }], parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['active', 'inactive'] } }, { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } }, { name: 'limit', in: 'query', schema: { type: 'integer', default: 25 } }], responses: r200('RaGuardPolicy[]') },
        post: { tags: ['IPv6 Management'], summary: 'Create an RA Guard policy', operationId: 'createRaGuardPolicy', security: [{ bearerAuth: [] }], requestBody: jsonBody('raGuardPolicies_createRaGuardPolicy'), responses: r201('RaGuardPolicy') },
      },
      '/ipv6/ra-guard/{id}': {
        get: { tags: ['IPv6 Management'], summary: 'Get an RA Guard policy', operationId: 'getRaGuardPolicy', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RaGuardPolicy') },
        put: { tags: ['IPv6 Management'], summary: 'Update an RA Guard policy', operationId: 'updateRaGuardPolicy', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('raGuardPolicies_updateRaGuardPolicy'), responses: r200('RaGuardPolicy') },
        delete: { tags: ['IPv6 Management'], summary: 'Delete an RA Guard policy', operationId: 'deleteRaGuardPolicy', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/ipv6/subnet-plan': {
        get: { tags: ['IPv6 Management'], summary: 'Plan subnets from a network CIDR', operationId: 'planSubnets', security: [{ bearerAuth: [] }], parameters: [{ name: 'network', in: 'query', required: true, schema: { type: 'string' }, description: 'Network CIDR e.g. 2001:db8::/32' }, { name: 'prefix_len', in: 'query', required: true, schema: { type: 'integer' }, description: 'Parent prefix length' }, { name: 'sub_prefix_len', in: 'query', required: true, schema: { type: 'integer' }, description: 'Subnet prefix length' }], responses: r200('string[]') },
      },
      '/ipv6/pool-conflicts': {
        get: { tags: ['IPv6 Management'], summary: 'Detect overlapping IP pools', operationId: 'detectPoolConflicts', security: [{ bearerAuth: [] }], responses: r200('PoolConflict[]') },
      },

      // ---- Transition Mechanisms — §5.4 ----
      '/transition-mechanisms/6rd': {
        get: { tags: ['Transition Mechanisms'], summary: 'List 6rd configurations', operationId: 'list6rdConfigs', security: [{ bearerAuth: [] }], responses: r200('Tunnel6rdConfig[]') },
        post: { tags: ['Transition Mechanisms'], summary: 'Create a 6rd configuration', operationId: 'create6rdConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('transitionMechanisms_createTunnel6rdConfig'), responses: r201('Tunnel6rdConfig') },
      },
      '/transition-mechanisms/6rd/{id}': {
        get: { tags: ['Transition Mechanisms'], summary: 'Get a 6rd configuration', operationId: 'get6rdConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Tunnel6rdConfig') },
        put: { tags: ['Transition Mechanisms'], summary: 'Update a 6rd configuration', operationId: 'update6rdConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('transitionMechanisms_updateTunnel6rdConfig'), responses: r200('Tunnel6rdConfig') },
        delete: { tags: ['Transition Mechanisms'], summary: 'Delete a 6rd configuration', operationId: 'delete6rdConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/transition-mechanisms/ds-lite': {
        get: { tags: ['Transition Mechanisms'], summary: 'List DS-Lite configurations', operationId: 'listDsLiteConfigs', security: [{ bearerAuth: [] }], responses: r200('DsLiteConfig[]') },
        post: { tags: ['Transition Mechanisms'], summary: 'Create a DS-Lite configuration', operationId: 'createDsLiteConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('transitionMechanisms_createDsLiteConfig'), responses: r201('DsLiteConfig') },
      },
      '/transition-mechanisms/ds-lite/{id}': {
        get: { tags: ['Transition Mechanisms'], summary: 'Get a DS-Lite configuration', operationId: 'getDsLiteConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DsLiteConfig') },
        put: { tags: ['Transition Mechanisms'], summary: 'Update a DS-Lite configuration', operationId: 'updateDsLiteConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('transitionMechanisms_updateDsLiteConfig'), responses: r200('DsLiteConfig') },
        delete: { tags: ['Transition Mechanisms'], summary: 'Delete a DS-Lite configuration', operationId: 'deleteDsLiteConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/transition-mechanisms/map-rules': {
        get: { tags: ['Transition Mechanisms'], summary: 'List MAP rules', operationId: 'listMapRules', security: [{ bearerAuth: [] }], responses: r200('MapRule[]') },
        post: { tags: ['Transition Mechanisms'], summary: 'Create a MAP rule', operationId: 'createMapRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('transitionMechanisms_createMapRule'), responses: r201('MapRule') },
      },
      '/transition-mechanisms/map-rules/{id}': {
        get: { tags: ['Transition Mechanisms'], summary: 'Get a MAP rule', operationId: 'getMapRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('MapRule') },
        put: { tags: ['Transition Mechanisms'], summary: 'Update a MAP rule', operationId: 'updateMapRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('transitionMechanisms_updateMapRule'), responses: r200('MapRule') },
        delete: { tags: ['Transition Mechanisms'], summary: 'Delete a MAP rule', operationId: 'deleteMapRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/transition-mechanisms/464xlat': {
        get: { tags: ['Transition Mechanisms'], summary: 'List 464XLAT configurations', operationId: 'list464XlatConfigs', security: [{ bearerAuth: [] }], responses: r200('Xlat464Config[]') },
        post: { tags: ['Transition Mechanisms'], summary: 'Create a 464XLAT configuration', operationId: 'create464XlatConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('transitionMechanisms_createXlat464Config'), responses: r201('Xlat464Config') },
      },
      '/transition-mechanisms/464xlat/{id}': {
        get: { tags: ['Transition Mechanisms'], summary: 'Get a 464XLAT configuration', operationId: 'get464XlatConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Xlat464Config') },
        put: { tags: ['Transition Mechanisms'], summary: 'Update a 464XLAT configuration', operationId: 'update464XlatConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('transitionMechanisms_updateXlat464Config'), responses: r200('Xlat464Config') },
        delete: { tags: ['Transition Mechanisms'], summary: 'Delete a 464XLAT configuration', operationId: 'delete464XlatConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- Device Groups §6.1 ----
      ...crudPaths('device-groups', 'Device Groups', 'DeviceGroup'),
      '/device-groups/{id}/restore': { post: { tags: ['Device Groups'], summary: 'Restore a soft-deleted device group', operationId: 'restoreDeviceGroup', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DeviceGroup') } },
      '/device-groups/{id}/members': {
        get: { tags: ['Device Groups'], summary: 'List devices in a group', operationId: 'listDeviceGroupMembers', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Device[]') },
        post: { tags: ['Device Groups'], summary: 'Add devices to a group', operationId: 'addDeviceGroupMembers', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('deviceGroups_addGroupMembers'), responses: r200('Added count') },
      },
      '/device-groups/{id}/members/{deviceId}': {
        delete: { tags: ['Device Groups'], summary: 'Remove a device from a group', operationId: 'removeDeviceGroupMember', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'deviceId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },

      // ---- Discovery Scans §6.1 ----
      ...crudPaths('discovery-scans', 'Discovery Scans', 'DiscoveryScan'),
      '/discovery-scans/{id}/cancel': { post: { tags: ['Discovery Scans'], summary: 'Cancel a pending or running scan (results found so far stay)', operationId: 'cancelDiscoveryScan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('DiscoveryScan'), 404: errorResponse('Scan not found'), 409: errorResponse('Scan already finished') } } },
      '/discovery-scans/{id}/restore': { post: { tags: ['Discovery Scans'], summary: 'Restore a soft-deleted scan', operationId: 'restoreDiscoveryScan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DiscoveryScan') } },
      '/discovery-scans/{id}/results': {
        get: { tags: ['Discovery Scans'], summary: 'List discovery results for a scan', operationId: 'listDiscoveryResults', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DiscoveryResult[]') },
      },
      '/discovery-scans/{id}/results/{resultId}/onboard': {
        post: { tags: ['Discovery Scans'], summary: 'Onboard a discovered device', operationId: 'onboardDiscoveryResult', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'resultId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('Device override fields'), responses: r201('Device') },
      },
      '/discovery-scans/{id}/results/{resultId}/ignore': {
        post: { tags: ['Discovery Scans'], summary: 'Ignore a discovery result', operationId: 'ignoreDiscoveryResult', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'resultId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('Message') },
      },

      // ---- Trap Forwarding Rules §6.1 ----
      '/trap-forwarding-rules': {
        get: { tags: ['Trap Forwarding Rules'], summary: 'List privacy-safe trap forwarding rules', operationId: 'listTrapForwardingRules', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: paginatedResponse('TrapForwardingRuleSafe') },
        post: { tags: ['Trap Forwarding Rules'], summary: 'Create a trap forwarding rule', operationId: 'createTrapForwardingRule', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ $ref: '#/components/schemas/trapForwardingRules_createTrapForwardingRule' }, 'Create trap forwarding rule'), responses: dataResponses('TrapForwardingRuleSafe', 201) },
      },
      '/trap-forwarding-rules/{id}': {
        get: { tags: ['Trap Forwarding Rules'], summary: 'Get a privacy-safe trap forwarding rule', operationId: 'getTrapForwardingRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('TrapForwardingRuleSafe') },
        put: { tags: ['Trap Forwarding Rules'], summary: 'Update a trap forwarding rule', operationId: 'updateTrapForwardingRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ $ref: '#/components/schemas/trapForwardingRules_updateTrapForwardingRule' }, 'Update trap forwarding rule'), responses: dataResponses('TrapForwardingRuleSafe') },
        delete: { tags: ['Trap Forwarding Rules'], summary: 'Delete a trap forwarding rule', operationId: 'deleteTrapForwardingRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/trap-forwarding-rules/readiness': {
        get: { tags: ['Trap Forwarding Rules'], summary: 'Get safe trap-forwarding feature readiness for the current install', operationId: 'getTrapForwardingReadiness', security: [{ bearerAuth: [] }], responses: dataResponses('TrapForwardingReadiness') },
      },
      '/trap-forwarding-rules/destinations': {
        get: { tags: ['Trap Forwarding Rules'], summary: 'List safe active registered-webhook choices for the current organization', operationId: 'listTrapForwardingDestinations', security: [{ bearerAuth: [] }], responses: arrayDataResponses('TrapForwardingDestination') },
      },
      '/trap-forwarding-rules/{id}/configuration': {
        get: { tags: ['Trap Forwarding Rules'], summary: 'Get full editable destination fields (requires trap_forwarding.update; never cached)', operationId: 'getTrapForwardingConfiguration', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('TrapForwardingEditableConfiguration') },
      },
      '/trap-forwarding-rules/{id}/deliveries': {
        get: { tags: ['Trap Forwarding Rules'], summary: 'List safe recent delivery outcomes for a rule (payload and destination snapshots excluded)', operationId: 'listTrapForwardingDeliveries', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: paginatedResponse('TrapForwardingDelivery') },
      },
      '/trap-forwarding-rules/{id}/test': {
        post: { tags: ['Trap Forwarding Rules'], summary: 'Queue a clearly marked test delivery without creating an SNMP trap', operationId: 'testTrapForwardingRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('TrapForwardingTestDelivery', 202) },
      },
      '/trap-forwarding-rules/{id}/restore': { post: { tags: ['Trap Forwarding Rules'], summary: 'Restore a soft-deleted trap forwarding rule', operationId: 'restoreTrapForwardingRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('TrapForwardingRuleSafe') } },

      // ---- SNMP Traps ----
      '/snmp-traps': {
        get: {
          tags: ['SNMP Traps'],
          summary: 'List tenant-scoped trap metadata (community and varbind values excluded)',
          operationId: 'listSnmpTraps',
          security: [{ bearerAuth: [] }],
          parameters: [
            pageParam(), limitParam(),
            { name: 'device_id', in: 'query', schema: { type: 'integer', minimum: 1 } },
            { name: 'trap_type', in: 'query', schema: { type: 'string', maxLength: 64 } },
            { name: 'from', in: 'query', schema: { type: 'string', format: 'date-time' } },
            { name: 'to', in: 'query', schema: { type: 'string', format: 'date-time' } },
          ],
          responses: paginatedResponse('SnmpTrapMetadata'),
        },
      },
      '/snmp-traps/{id}': {
        get: {
          tags: ['SNMP Traps'],
          summary: 'Get raw varbind detail (requires devices.view and snmp_traps.payload.view; community is never returned)',
          operationId: 'getSnmpTrapPayload',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: dataResponses('SnmpTrapDetail'),
        },
      },
      '/snmp-traps/{id}/acknowledge': {
        post: { tags: ['SNMP Traps'], summary: 'Acknowledge a trap', operationId: 'acknowledgeSnmpTrap', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: dataResponses('SnmpTrapAcknowledgement') },
      },
      '/snmp-traps/{id}/clear': {
        post: { tags: ['SNMP Traps'], summary: 'Dismiss a trap', operationId: 'clearSnmpTrap', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- SNMP Metrics §6.2/6.3 ----
      '/snmp-metrics': {
        get: { tags: ['SNMP Metrics'], summary: 'Time-series metrics for a device', operationId: 'getSnmpMetrics', security: [{ bearerAuth: [] }], parameters: [{ name: 'device_id', in: 'query', required: true, schema: { type: 'integer' } }, { name: 'resolution', in: 'query', schema: { type: 'string', enum: ['raw', '1hr', '1day'], default: '1hr' } }, { name: 'hours', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 8760 } }, { name: 'interface_id', in: 'query', schema: { type: 'string' } }], responses: snmpMetricsResponses() },
      },
      '/snmp-metrics/devices': {
        get: { tags: ['SNMP Metrics'], summary: 'List SNMP-enabled devices', operationId: 'listSnmpDevices', security: [{ bearerAuth: [] }], responses: r200('Device[]') },
      },
      '/snmp-metrics/fleet': {
        get: { tags: ['SNMP Metrics'], summary: 'Fleet-wide at-a-glance SNMP health for every SNMP-enabled device', operationId: 'getSnmpFleetGlance', security: [{ bearerAuth: [] }], responses: r200('SnmpFleetGlanceResponse') },
      },
      '/snmp-metrics/top-talkers': {
        get: { tags: ['SNMP Metrics'], summary: 'Top interfaces by total bytes', operationId: 'getTopTalkers', security: [{ bearerAuth: [] }], parameters: [{ name: 'hours', in: 'query', schema: { type: 'integer', default: 24 } }, { name: 'limit', in: 'query', schema: { type: 'integer', default: 10, maximum: 100 } }], responses: r200('TopTalkersResponse') },
      },
      '/snmp-metrics/interfaces/{deviceId}': {
        get: { tags: ['SNMP Metrics'], summary: 'Per-interface utilization stats for a device', operationId: 'getInterfaceStats', security: [{ bearerAuth: [] }], parameters: [{ name: 'deviceId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('InterfaceStatsResponse') },
      },
      '/snmp-metrics/errors': {
        get: { tags: ['SNMP Metrics'], summary: 'Error and discard counters per interface', operationId: 'getInterfaceErrors', security: [{ bearerAuth: [] }], parameters: [{ name: 'device_id', in: 'query', required: true, schema: { type: 'integer' } }, { name: 'hours', in: 'query', schema: { type: 'integer', default: 24 } }], responses: r200('InterfaceErrorsResponse') },
      },

      // ---- Poller Nodes §6.4 ----
      ...crudPaths('poller-nodes', 'Poller Nodes', 'PollerNode'),
      '/poller-nodes/{id}/performance': {
        get: { tags: ['Poller Nodes'], summary: 'Performance history for a poller node', operationId: 'getPollerNodePerformance', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'hours', in: 'query', schema: { type: 'integer', default: 24 } }], responses: r200('PollerPerformanceHistory') },
      },

      // ---- Device Polling Configs §6.4 ----
      ...crudPaths('device-polling-configs', 'Device Polling Configs', 'DevicePollingConfig'),

      // ---- Poller Performance §6.4 ----
      '/poller-performance': {
        get: { tags: ['Poller Performance'], summary: 'List poller performance snapshots', operationId: 'listPollerPerformanceSnapshots', security: [{ bearerAuth: [] }], parameters: [{ name: 'hours', in: 'query', schema: { type: 'integer', default: 24 } }, { name: 'node_id', in: 'query', schema: { type: 'integer' } }, { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } }, { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } }], responses: r200('PollerPerformanceSnapshot[]') },
      },
      '/poller-performance/dashboard': {
        get: { tags: ['Poller Performance'], summary: 'Aggregated poller performance dashboard', operationId: 'getPollerPerformanceDashboard', security: [{ bearerAuth: [] }], parameters: [{ name: 'hours', in: 'query', schema: { type: 'integer', default: 24 } }], responses: r200('PollerPerformanceDashboard') },
      },

      // ---- Device Config Backup Extensions §6.6 ----
      '/device-config-backups/diff/{id}': { get: { tags: ['Device Config Backups'], summary: 'Get diff from previous version', operationId: 'getConfigBackupDiff', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ConfigDiff') } },
      '/device-config-backups/compliance-run': { post: { tags: ['Device Config Backups'], summary: 'Run compliance audit on a backup', operationId: 'runBackupComplianceAudit', security: [{ bearerAuth: [] }], requestBody: jsonBody('ComplianceRunRequest'), responses: r200('ComplianceRunResult') } },
      '/device-config-backups/pull': { post: { tags: ['Device Config Backups'], summary: 'Pull an on-demand RouterOS config backup through the device\'s FireRelay agent', description: 'Body: { device_id, user?, password?, port?, compact?, notes? }. The device must belong to the caller\'s organization (404 otherwise), checked before any RouterOS session is opened. Credentials come from the body (user defaults to admin), then from a stored login in the same organization: a MikroTik driver config bound to the device, the NAS API login at the device\'s address, or the organization\'s default MikroTik driver config (422 when none exists).', operationId: 'pullDeviceConfigBackup', security: [{ bearerAuth: [] }], requestBody: jsonBody('ConfigBackupPullRequest'), responses: { ...r201('Backup stored'), ...r200('Config unchanged; backup skipped'), 404: errorResponse('Device not found in this organization'), 422: errorResponse('Missing device_id, credentials, FireRelay agent, or ip_address') } } },
      '/device-config-backups/compliance-results': { get: { tags: ['Device Config Backups'], summary: 'List compliance audit results', operationId: 'listBackupComplianceResults', security: [{ bearerAuth: [] }], responses: r200('ComplianceResult[]') } },

      // ---- Config Templates §6.6 ----
      ...crudPaths('config-templates', 'Config Templates', 'ConfigTemplate', {}, { omit: ['get'] }),
      '/config-templates/{id}/deploy': { post: { tags: ['Config Templates'], summary: 'Deploy config template to a device', operationId: 'deployConfigTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('DeployRequest'), description: 'Template and device must belong to the caller\'s organization. No automatic push to the device exists yet: the template is rendered, a deployment record is written with status "pending", and the response carries push_performed=false, result_output and rendered_config for manual application. Never reports success.', responses: { ...r200('ConfigDeploymentRecord (status pending, push_performed false, rendered_config)'), 404: errorResponse('Template or device not found in this organization'), 422: errorResponse('variables is not a JSON object') } } },

      // ---- Config Backup Schedules §6.6 ----
      ...crudPaths('config-backup-schedules', 'Config Backup Schedules', 'ConfigBackupSchedule', {}, { omit: ['get'] }),

      // ---- Config Compliance Rules §6.6 ----
      ...crudPaths('config-compliance-rules', 'Config Compliance Rules', 'ConfigComplianceRule', {}, { omit: ['get'] }),
      '/config-compliance-rules/results': { get: { tags: ['Config Compliance Rules'], summary: 'List compliance audit results', operationId: 'listComplianceRulesResults', security: [{ bearerAuth: [] }], responses: r200('ComplianceResult[]') } },
      '/config-compliance-rules/run': { post: { tags: ['Config Compliance Rules'], summary: 'Run compliance audit on a backup', operationId: 'runComplianceAudit', security: [{ bearerAuth: [] }], requestBody: jsonBody('ComplianceRunRequest'), responses: r200('ComplianceRunResult') } },

      // ---- OLT Management §7.1 ----
      '/olt-management/monitoring': {
        get: { tags: ['OLT Management'], summary: 'Whether the scheduled SNMP read of every OLT (task ftth_onu_optical_poll) is on for this install', operationId: 'getOltMonitoring', security: [{ bearerAuth: [] }], responses: r200('available, enabled, cron_expression, last_run_at, last_status, can_change') },
        put: { tags: ['OLT Management'], summary: 'Switch the scheduled SNMP read of every OLT on or off. Install operator only', operationId: 'setOltMonitoring', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } } }, 'enabled'), responses: r200('The new state') },
      },
      '/olt-management/{id}/provisioning': { put: { tags: ['OLT Management'], summary: 'Save what a new ONU on this OLT is provisioned with: line and service profile ids, service and user VLAN, GEM port, optional ONU Ethernet port for the native VLAN, first traffic-table index VigaBSS may create', operationId: 'saveOltProvisioning', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { line_profile_id: { type: ['integer', 'null'] }, srv_profile_id: { type: ['integer', 'null'] }, service_vlan: { type: ['integer', 'null'] }, user_vlan: { type: ['integer', 'null'] }, gem_port: { type: ['integer', 'null'] }, native_vlan_eth_port: { type: ['integer', 'null'] }, traffic_table_base: { type: 'integer' } } }, 'Provisioning settings'), responses: r200('OLT connection') } },
      '/olt-management/{id}/managed-onus': {
        get: { tags: ['OLT Management'], summary: 'ONUs VigaBSS authorised on this OLT, with contract, service-port and speeds', operationId: 'listOltManagedOnus', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Managed ONUs') },
        post: { tags: ['OLT Management'], summary: 'Authorise a waiting ONU and give it service. Without apply: true the exact commands are returned and nothing is sent. Speeds come from up_kbps/down_kbps or from the plan of contract_id', operationId: 'authoriseOltOnu', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', required: ['port', 'serial_number'], properties: { port: { type: 'string' }, serial_number: { type: 'string' }, contract_id: { type: 'integer' }, up_kbps: { type: 'integer' }, down_kbps: { type: 'integer' }, description: { type: 'string' }, apply: { type: 'boolean' } } }, 'ONU to authorise'), responses: { ...r200('Preview: applied false, commands[]'), 201: { description: 'Applied' }, 502: errorResponse('The OLT refused a command; the transcript is returned') } },
      },
      '/olt-management/{id}/managed-onus/{onuId}/speed': { post: { tags: ['OLT Management'], summary: 'Change an ONU\'s speeds (replaces its service-port). Preview unless apply: true', operationId: 'setOltOnuSpeed', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'onuId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: typedJsonBody({ type: 'object', properties: { up_kbps: { type: 'integer' }, down_kbps: { type: 'integer' }, apply: { type: 'boolean' } } }, 'Speeds'), responses: r200('Preview or result') } },
      '/olt-management/{id}/managed-onus/{onuId}/active': { post: { tags: ['OLT Management'], summary: 'Switch an ONU off or back on at the OLT. Preview unless apply: true', operationId: 'setOltOnuActive', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'onuId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: typedJsonBody({ type: 'object', required: ['active'], properties: { active: { type: 'boolean' }, apply: { type: 'boolean' } } }, 'State'), responses: r200('Preview or result') } },
      '/olt-management/{id}/managed-onus/{onuId}/remove': { post: { tags: ['OLT Management'], summary: 'Remove an ONU from the OLT (its service-ports, then the ONU). Preview unless apply: true', operationId: 'removeOltOnu', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'onuId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: typedJsonBody({ type: 'object', properties: { apply: { type: 'boolean', description: 'true sends the commands; otherwise they are only returned' } } }, 'apply', false), responses: r200('Preview or result') } },
      '/olt-management/{id}/operations': { get: { tags: ['OLT Management'], summary: 'Changes VigaBSS sent to this OLT, newest first, each with the commands and the OLT\'s answers', operationId: 'listOltOperations', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Operations') } },
      '/olt-management/{id}/fibre-status': { get: { tags: ['OLT Management'], summary: 'Every PON port of this OLT judged from the stored ONU readings: verdict, ONUs without signal, nearest affected distance, time of the last read. Reads nothing from the device', operationId: 'getOltFibreStatus', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Array of port verdicts') } },
      '/olt-management/{id}/connection': {
        get: { tags: ['OLT Management'], summary: 'The saved SSH login of this OLT (never the password): driver, host, port, username, has_password, pinned host key, last check', operationId: 'getOltConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OLT connection') },
        put: { tags: ['OLT Management'], summary: 'Create or change the SSH login of this OLT. A blank password keeps the saved one; changing the address forgets the pinned host key', operationId: 'saveOltConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { driver: { type: 'string', enum: ['huawei_ma5800'] }, host: { type: 'string' }, port: { type: 'integer', minimum: 1, maximum: 65535 }, username: { type: 'string' }, password: { type: 'string', writeOnly: true }, legacy_algorithms: { type: 'boolean' } } }, 'OLT login'), responses: r200('OLT connection') },
        delete: { tags: ['OLT Management'], summary: 'Remove the saved SSH login of this OLT', operationId: 'deleteOltConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 204: { description: 'Removed' } } },
      },
      '/olt-management/{id}/connection/host-key': { delete: { tags: ['OLT Management'], summary: 'Forget the pinned SSH host key (the OLT was replaced or reset); the next connection pins the key it sees', operationId: 'forgetOltHostKey', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OLT connection') } },
      '/olt-management/{id}/connection/test': { post: { tags: ['OLT Management'], summary: 'Log in to the OLT and read its software version and boards. Sends display commands only', operationId: 'testOltConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('system, boards, boards_raw, connection') } },
      '/olt-management/{id}/live/unregistered-onus': { get: { tags: ['OLT Management'], summary: 'ONUs connected to the OLT but not yet authorised (display ont autofind all), read live', operationId: 'listOltUnregisteredOnus', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('onus[], raw') } },
      '/olt-management/{id}/live/onus': { get: { tags: ['OLT Management'], summary: 'Authorised ONUs on one PON port with state and optical power (display ont info summary), read live. The read is remembered, and `fault` judges the fibre: which ONUs lost signal, and the distance of the nearest of them when it was last online (the break is no farther than that)', operationId: 'listOltPortOnus', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'port', in: 'query', required: true, schema: { type: 'string', pattern: '^\\d{1,2}/\\d{1,2}/\\d{1,3}$' }, description: 'frame/slot/port, for example 0/1/0' }], responses: r200('port, onus[] (with last_distance_m), reported_total, reported_online, fault, raw') } },
      '/olt-management/{id}/ports': {
        get: { tags: ['OLT Management'], summary: 'List PON/uplink ports for an OLT', operationId: 'listOltPorts', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OltPort[]') },
        post: { tags: ['OLT Management'], summary: 'Create a port record for an OLT', operationId: 'createOltPort', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('oltPorts_createOltPort'), responses: r201('OltPort') },
      },
      '/olt-management/{id}/chassis': {
        get: { tags: ['OLT Management'], summary: 'Get latest SNMP chassis metrics for an OLT (CPU, memory, temperature)', operationId: 'getOltChassisSummary', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OltChassisSummary') },
      },
      '/olt-management/{id}/onus': {
        get: { tags: ['OLT Management'], summary: 'List ONUs registered on an OLT (with status and profile)', operationId: 'listOltOnus', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'state', in: 'query', schema: { type: 'string' } }, { name: 'port_id', in: 'query', schema: { type: 'integer' } }], responses: r200('OnuSummary[]') },
      },
      '/olt-management/{id}/vendor-caps': {
        get: { tags: ['OLT Management'], summary: 'Get vendor capability record for an OLT device', operationId: 'getOltVendorCaps', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OltVendorCapability') },
      },
      '/olt-management/ports': {
        get: { tags: ['OLT Management'], summary: 'List all OLT ports for the org', operationId: 'listAllOltPorts', security: [{ bearerAuth: [] }], responses: r200('OltPort[]') },
      },
      '/olt-management/ports/{portId}': {
        get: { tags: ['OLT Management'], summary: 'Get an OLT port', operationId: 'getOltPort', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('OltPort') },
        put: { tags: ['OLT Management'], summary: 'Update an OLT port', operationId: 'updateOltPort', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('oltPorts_updateOltPort'), responses: r200('OltPort') },
        patch: { tags: ['OLT Management'], summary: 'Partially update an OLT port', operationId: 'patchOltPort', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('oltPorts_patchOltPort'), responses: r200('OltPort') },
        delete: { tags: ['OLT Management'], summary: 'Soft-delete an OLT port', operationId: 'deleteOltPort', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/olt-management/splitters': {
        get: { tags: ['OLT Management'], summary: 'List splitter inventory for the org', operationId: 'listOltSplitters', security: [{ bearerAuth: [] }], responses: r200('OltSplitter[]') },
        post: { tags: ['OLT Management'], summary: 'Create a splitter record', operationId: 'createOltSplitter', security: [{ bearerAuth: [] }], requestBody: jsonBody('oltSplitters_createOltSplitter'), responses: r201('OltSplitter') },
      },
      '/olt-management/splitters/{splitterId}': {
        get: { tags: ['OLT Management'], summary: 'Get a splitter', operationId: 'getOltSplitter', security: [{ bearerAuth: [] }], parameters: [{ name: 'splitterId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('OltSplitter') },
        put: { tags: ['OLT Management'], summary: 'Update a splitter', operationId: 'updateOltSplitter', security: [{ bearerAuth: [] }], parameters: [{ name: 'splitterId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('oltSplitters_updateOltSplitter'), responses: r200('OltSplitter') },
        patch: { tags: ['OLT Management'], summary: 'Partially update a splitter', operationId: 'patchOltSplitter', security: [{ bearerAuth: [] }], parameters: [{ name: 'splitterId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('oltSplitters_patchOltSplitter'), responses: r200('OltSplitter') },
        delete: { tags: ['OLT Management'], summary: 'Soft-delete a splitter', operationId: 'deleteOltSplitter', security: [{ bearerAuth: [] }], parameters: [{ name: 'splitterId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },

      // ---- ONU Management §7.2 ----
      '/onu-management/profiles': {
        get: { tags: ['ONU Management'], summary: 'List ONU service profile templates', operationId: 'listOnuProfiles', security: [{ bearerAuth: [] }], responses: r200('OnuProfile[]') },
        post: { tags: ['ONU Management'], summary: 'Create an ONU service profile', operationId: 'createOnuProfile', security: [{ bearerAuth: [] }], requestBody: jsonBody('onuProfiles_createOnuProfile'), responses: r201('OnuProfile') },
      },
      '/onu-management/profiles/{id}': {
        get: { tags: ['ONU Management'], summary: 'Get an ONU service profile', operationId: 'getOnuProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OnuProfile') },
        put: { tags: ['ONU Management'], summary: 'Update an ONU service profile', operationId: 'updateOnuProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuProfiles_updateOnuProfile'), responses: r200('OnuProfile') },
        patch: { tags: ['ONU Management'], summary: 'Partially update an ONU service profile', operationId: 'patchOnuProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuProfiles_patchOnuProfile'), responses: r200('OnuProfile') },
        delete: { tags: ['ONU Management'], summary: 'Delete an ONU service profile', operationId: 'deleteOnuProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/onu-management/details': {
        get: { tags: ['ONU Management'], summary: 'List ONU provisioning detail records', operationId: 'listOnuDetails', security: [{ bearerAuth: [] }], responses: r200('OnuDetail[]') },
        post: { tags: ['ONU Management'], summary: 'Create an ONU detail record', operationId: 'createOnuDetail', security: [{ bearerAuth: [] }], requestBody: jsonBody('onuDetails_createOnuDetail'), responses: r201('OnuDetail') },
      },
      '/onu-management/details/{id}': {
        get: { tags: ['ONU Management'], summary: 'Get an ONU detail record', operationId: 'getOnuDetail', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OnuDetail') },
        put: { tags: ['ONU Management'], summary: 'Update an ONU detail record', operationId: 'updateOnuDetail', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuDetails_updateOnuDetail'), responses: r200('OnuDetail') },
        patch: { tags: ['ONU Management'], summary: 'Partially update an ONU detail record', operationId: 'patchOnuDetail', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuDetails_patchOnuDetail'), responses: r200('OnuDetail') },
        delete: { tags: ['ONU Management'], summary: 'Delete an ONU detail record', operationId: 'deleteOnuDetail', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/onu-management/details/{id}/optical-metrics': {
        get: { tags: ['ONU Management'], summary: 'Get optical diagnostic history for an ONU (Tx/Rx power, temperature, voltage, bias current)', operationId: 'getOnuOpticalMetrics', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'limit', in: 'query', schema: { type: 'integer', default: 100 } }], responses: r200('OnuOpticalMetric[]') },
      },
      '/onu-management/details/{id}/provision': {
        post: { tags: ['ONU Management'], summary: 'Save ONU provisioning details (pushing them to the OLT is not implemented; no job is queued)', operationId: 'provisionOnu', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('ProvisionOnuRequest'), responses: { 200: { description: 'Details saved; dispatched is false', content: { 'application/json': { schema: { type: 'object' } } } } } },
      },
      '/onu-management/details/{id}/reboot': {
        post: { tags: ['ONU Management'], summary: 'Remote ONU reboot (not implemented: refused with 501, nothing is queued)', operationId: 'rebootOnu', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 501: { description: 'ONU_ACTION_NOT_IMPLEMENTED' } } },
      },
      '/onu-management/whitelist': {
        get: { tags: ['ONU Management'], summary: 'List ONU MAC/SN allow-block list entries', operationId: 'listOnuWhitelist', security: [{ bearerAuth: [] }], responses: r200('OnuWhitelistEntry[]') },
        post: { tags: ['ONU Management'], summary: 'Add an entry to the ONU allow-block list', operationId: 'createOnuWhitelistEntry', security: [{ bearerAuth: [] }], requestBody: jsonBody('onuWhitelist_createOnuWhitelistEntry'), responses: r201('OnuWhitelistEntry') },
      },
      '/onu-management/whitelist/{id}': {
        get: { tags: ['ONU Management'], summary: 'Get a whitelist entry', operationId: 'getOnuWhitelistEntry', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OnuWhitelistEntry') },
        put: { tags: ['ONU Management'], summary: 'Update a whitelist entry', operationId: 'updateOnuWhitelistEntry', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuWhitelist_updateOnuWhitelistEntry'), responses: r200('OnuWhitelistEntry') },
        delete: { tags: ['ONU Management'], summary: 'Remove a whitelist entry', operationId: 'deleteOnuWhitelistEntry', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/onu-management/omci-configs': {
        get: { tags: ['ONU Management'], summary: 'List OMCI/TR-069 config records', operationId: 'listOnuOmciConfigs', security: [{ bearerAuth: [] }], responses: r200('OnuOmciConfig[]') },
        post: { tags: ['ONU Management'], summary: 'Create an OMCI/TR-069 config record (Wi-Fi SSID/password, WAN mode)', operationId: 'createOnuOmciConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('onuOmciConfigs_createOnuOmciConfig'), responses: r201('OnuOmciConfig') },
      },
      '/onu-management/omci-configs/{id}': {
        get: { tags: ['ONU Management'], summary: 'Get an OMCI/TR-069 config record', operationId: 'getOnuOmciConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OnuOmciConfig') },
        put: { tags: ['ONU Management'], summary: 'Update an OMCI/TR-069 config record', operationId: 'updateOnuOmciConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuOmciConfigs_updateOnuOmciConfig'), responses: r200('OnuOmciConfig') },
        delete: { tags: ['ONU Management'], summary: 'Delete an OMCI/TR-069 config record', operationId: 'deleteOnuOmciConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/onu-management/firmware-jobs': {
        get: { tags: ['ONU Management'], summary: 'List ONU firmware upgrade and reboot jobs', operationId: 'listOnuFirmwareJobs', security: [{ bearerAuth: [] }], responses: r200('OnuFirmwareJob[]') },
        post: { tags: ['ONU Management'], summary: 'Schedule a firmware upgrade job (not implemented: 501)', description: 'No OLT driver can push firmware to an ONU, so the request is refused with 501 ONU_ACTION_NOT_IMPLEMENTED and nothing is stored.', operationId: 'createOnuFirmwareJob', security: [{ bearerAuth: [] }], requestBody: jsonBody('onuFirmwareJobs_createOnuFirmwareJob'), responses: { 501: errorResponse('No OLT driver; nothing was queued') } },
      },
      '/onu-management/firmware-jobs/{id}': {
        get: { tags: ['ONU Management'], summary: 'Get a firmware/reboot job', operationId: 'getOnuFirmwareJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OnuFirmwareJob') },
        put: { tags: ['ONU Management'], summary: 'Update a firmware/reboot job (reschedule or add notes)', operationId: 'updateOnuFirmwareJob', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('onuFirmwareJobs_updateOnuFirmwareJob'), responses: r200('OnuFirmwareJob') },
        delete: { tags: ['ONU Management'], summary: 'Delete a firmware/reboot job', operationId: 'deleteOnuFirmwareJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/onu-management/firmware-jobs/{id}/cancel': {
        post: { tags: ['ONU Management'], summary: 'Cancel a pending/queued firmware or reboot job', operationId: 'cancelOnuFirmwareJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OnuFirmwareJob') },
      },

      // ---- PON Port Management §7.3 ----
      '/olt-management/ports/{portId}/utilization': {
        get: { tags: ['PON Port Management'], summary: 'PON port utilization dashboard (ONU counts, optical power spread, bandwidth)', operationId: 'getPonPortUtilization', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('PonPortUtilization') },
      },
      '/olt-management/ports/{portId}/onus': {
        get: { tags: ['PON Port Management'], summary: 'List ONUs on a PON port (filter by state: online/offline/los/…)', operationId: 'listOnusForPort', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'state', in: 'query', schema: { type: 'string' } }], responses: r200('OnuSummary[]') },
      },
      '/olt-management/power-budget': {
        post: { tags: ['PON Port Management'], summary: 'Calculate optical power budget (splitter loss + fiber distance + margin)', operationId: 'calculatePowerBudget', security: [{ bearerAuth: [] }], requestBody: jsonBody('PowerBudgetRequest'), responses: r200('PowerBudgetResult') },
      },
      '/olt-management/ports/{portId}/shutdown': {
        post: { tags: ['PON Port Management'], summary: 'Set or clear maintenance mode on a PON port', operationId: 'setPonPortShutdown', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('PortShutdownRequest'), responses: r200('OltPort') },
      },
      '/olt-management/ports/{portId}/xgspon-mode': {
        post: { tags: ['PON Port Management'], summary: 'Configure XGS-PON sub-mode on a dual-mode PON port', operationId: 'configurePonPortXgsPonMode', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('XgsPonModeRequest'), responses: r200('OltPort') },
      },
      '/olt-management/onu-migrations': {
        get: { tags: ['PON Port Management'], summary: 'List ONU port migration jobs', operationId: 'listOnuMigrationJobs', security: [{ bearerAuth: [] }], responses: r200('OnuMigrationJob[]') },
        post: { tags: ['PON Port Management'], summary: 'Create an ONU port migration job (not implemented: 501)', description: 'No OLT driver can move an ONU between PON ports, so the request is refused with 501 ONU_ACTION_NOT_IMPLEMENTED and nothing is stored.', operationId: 'createOnuMigrationJob', security: [{ bearerAuth: [] }], requestBody: jsonBody('onuMigrationJobs_createOnuMigrationJob'), responses: { 501: errorResponse('No OLT driver; nothing was queued') } },
      },
      '/olt-management/onu-migrations/{jobId}': {
        get: { tags: ['PON Port Management'], summary: 'Get an ONU migration job', operationId: 'getOnuMigrationJob', security: [{ bearerAuth: [] }], parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('OnuMigrationJob') },
        patch: { tags: ['PON Port Management'], summary: 'Update an ONU migration job (cancel, reschedule)', operationId: 'patchOnuMigrationJob', security: [{ bearerAuth: [] }], parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('onuMigrationJobs_patchOnuMigrationJob'), responses: r200('OnuMigrationJob') },
        delete: { tags: ['PON Port Management'], summary: 'Soft-delete an ONU migration job', operationId: 'deleteOnuMigrationJob', security: [{ bearerAuth: [] }], parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/olt-management/onu-migrations/{jobId}/cancel': {
        post: { tags: ['PON Port Management'], summary: 'Cancel a pending ONU migration job', operationId: 'cancelOnuMigrationJob', security: [{ bearerAuth: [] }], parameters: [{ name: 'jobId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('OnuMigrationJob') },
      },

      // ---- Fiber Plant Management §7.4 ----
      '/fiber-plant/fiber-routes': {
        get: { tags: ['Fiber Plant Management'], summary: 'List fiber route segments', operationId: 'listFiberRoutes', security: [{ bearerAuth: [] }], responses: r200('FiberRoute[]') },
        post: { tags: ['Fiber Plant Management'], summary: 'Create a fiber route segment', operationId: 'createFiberRoute', security: [{ bearerAuth: [] }], requestBody: jsonBody('fiberRoutes_createFiberRoute'), responses: r201('FiberRoute') },
      },
      '/fiber-plant/fiber-routes/{id}': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get a fiber route segment', operationId: 'getFiberRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('FiberRoute') },
        put: { tags: ['Fiber Plant Management'], summary: 'Update a fiber route segment', operationId: 'updateFiberRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('fiberRoutes_updateFiberRoute'), responses: r200('FiberRoute') },
        patch: { tags: ['Fiber Plant Management'], summary: 'Partially update a fiber route segment', operationId: 'patchFiberRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('fiberRoutes_patchFiberRoute'), responses: r200('FiberRoute') },
        delete: { tags: ['Fiber Plant Management'], summary: 'Soft-delete a fiber route segment', operationId: 'deleteFiberRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/fiber-plant/fiber-routes/port/{portId}/path': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get the full fiber path for a PON port (trunk → distribution → drop)', operationId: 'getFiberPathForPort', security: [{ bearerAuth: [] }], parameters: [{ name: 'portId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('FiberRoute[]') },
      },
      '/fiber-plant/fiber-routes/onu/{onuDetailId}/path': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get the fiber path leading to a specific ONU', operationId: 'getFiberPathForOnu', security: [{ bearerAuth: [] }], parameters: [{ name: 'onuDetailId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('FiberRoute[]') },
      },
      '/fiber-plant/odf/frames': {
        get: { tags: ['Fiber Plant Management'], summary: 'List ODF frame inventory', operationId: 'listOdfFrames', security: [{ bearerAuth: [] }], responses: r200('OdfFrame[]') },
        post: { tags: ['Fiber Plant Management'], summary: 'Create an ODF frame record', operationId: 'createOdfFrame', security: [{ bearerAuth: [] }], requestBody: jsonBody('odfFrames_createOdfFrame'), responses: r201('OdfFrame') },
      },
      '/fiber-plant/odf/frames/{id}': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get an ODF frame with its port list', operationId: 'getOdfFrame', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OdfFrameWithPorts') },
        put: { tags: ['Fiber Plant Management'], summary: 'Update an ODF frame', operationId: 'updateOdfFrame', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('odfFrames_updateOdfFrame'), responses: r200('OdfFrame') },
        patch: { tags: ['Fiber Plant Management'], summary: 'Partially update an ODF frame', operationId: 'patchOdfFrame', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('odfFrames_patchOdfFrame'), responses: r200('OdfFrame') },
        delete: { tags: ['Fiber Plant Management'], summary: 'Soft-delete an ODF frame', operationId: 'deleteOdfFrame', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/fiber-plant/odf/ports': {
        get: { tags: ['Fiber Plant Management'], summary: 'List ODF fiber ports', operationId: 'listOdfPorts', security: [{ bearerAuth: [] }], responses: r200('OdfPort[]') },
        post: { tags: ['Fiber Plant Management'], summary: 'Create an ODF port record', operationId: 'createOdfPort', security: [{ bearerAuth: [] }], requestBody: jsonBody('odfFrames_createOdfPort'), responses: r201('OdfPort') },
      },
      '/fiber-plant/odf/ports/{id}': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get an ODF port', operationId: 'getOdfPort', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OdfPort') },
        patch: { tags: ['Fiber Plant Management'], summary: 'Update ODF port status/label', operationId: 'patchOdfPort', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('odfFrames_patchOdfPort'), responses: r200('OdfPort') },
        delete: { tags: ['Fiber Plant Management'], summary: 'Soft-delete an ODF port', operationId: 'deleteOdfPort', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/fiber-plant/odf/cross-connects': {
        get: { tags: ['Fiber Plant Management'], summary: 'List ODF patch-cord cross-connects', operationId: 'listOdfCrossConnects', security: [{ bearerAuth: [] }], responses: r200('OdfCrossConnect[]') },
        post: { tags: ['Fiber Plant Management'], summary: 'Create a cross-connect record', operationId: 'createOdfCrossConnect', security: [{ bearerAuth: [] }], requestBody: jsonBody('odfFrames_createOdfCrossConnect'), responses: r201('OdfCrossConnect') },
      },
      '/fiber-plant/odf/cross-connects/{id}': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get a cross-connect record', operationId: 'getOdfCrossConnect', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OdfCrossConnect') },
        patch: { tags: ['Fiber Plant Management'], summary: 'Update a cross-connect record', operationId: 'patchOdfCrossConnect', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('odfFrames_patchOdfCrossConnect'), responses: r200('OdfCrossConnect') },
        delete: { tags: ['Fiber Plant Management'], summary: 'Soft-delete a cross-connect record', operationId: 'deleteOdfCrossConnect', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/fiber-plant/otdr/tests': {
        get: { tags: ['Fiber Plant Management'], summary: 'List OTDR test results', operationId: 'listOtdrTests', security: [{ bearerAuth: [] }], responses: r200('OtdrTestResult[]') },
        post: { tags: ['Fiber Plant Management'], summary: 'Create/import an OTDR test result (live I/O stubbed; job_status tracks acquisition)', operationId: 'createOtdrTest', security: [{ bearerAuth: [] }], requestBody: jsonBody('otdrTests_createOtdrTest'), responses: r201('OtdrTestResult') },
      },
      '/fiber-plant/otdr/tests/{id}': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get an OTDR test result', operationId: 'getOtdrTest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OtdrTestResult') },
        patch: { tags: ['Fiber Plant Management'], summary: 'Update an OTDR test record (job status, fault info)', operationId: 'patchOtdrTest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('otdrTests_patchOtdrTest'), responses: r200('OtdrTestResult') },
        delete: { tags: ['Fiber Plant Management'], summary: 'Soft-delete an OTDR test record', operationId: 'deleteOtdrTest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/fiber-plant/sfp': {
        get: { tags: ['Fiber Plant Management'], summary: 'List SFP module lifecycle inventory', operationId: 'listSfpInventory', security: [{ bearerAuth: [] }], responses: r200('SfpInventory[]') },
        post: { tags: ['Fiber Plant Management'], summary: 'Add an SFP module record', operationId: 'createSfpInventory', security: [{ bearerAuth: [] }], requestBody: jsonBody('sfpInventory_createSfpInventory'), responses: r201('SfpInventory') },
      },
      '/fiber-plant/sfp/{id}': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get an SFP inventory record', operationId: 'getSfpInventory', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SfpInventory') },
        put: { tags: ['Fiber Plant Management'], summary: 'Update an SFP inventory record', operationId: 'updateSfpInventory', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('sfpInventory_updateSfpInventory'), responses: r200('SfpInventory') },
        patch: { tags: ['Fiber Plant Management'], summary: 'Partial update SFP lifecycle status/port assignment', operationId: 'patchSfpInventory', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('sfpInventory_patchSfpInventory'), responses: r200('SfpInventory') },
        delete: { tags: ['Fiber Plant Management'], summary: 'Soft-delete an SFP inventory record', operationId: 'deleteSfpInventory', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/fiber-plant/sfp/{id}/diagnostics': {
        get: { tags: ['Fiber Plant Management'], summary: 'Get SFP SNMP DDM diagnostics (Tx/Rx power, temperature) for an installed SFP', operationId: 'getSfpDiagnostics', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SfpDiagnostics') },
      },

      // ---- CPE Management §8.1 ----
      '/cpe-management/devices': {
        get: {
          tags: ['CPE Management'], summary: 'List CPE devices', operationId: 'listCpeDevices', security: [{ bearerAuth: [] }],
          parameters: [
            pageParam(),
            { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 200, default: 25 } },
            ...['status', 'manufacturer', 'model_name', 'lifecycle_state', 'serial_number'].map(name => ({ name, in: 'query', required: false, schema: { type: 'string' } })),
            ...['inventory_item_id', 'subscriber_id', 'contract_id', 'device_id'].map(name => ({ name, in: 'query', required: false, schema: { type: 'integer' } })),
          ],
          responses: r200('CpeDevice[]'),
        },
        post: { tags: ['CPE Management'], summary: 'Register a CPE device', operationId: 'createCpeDevice', security: [{ bearerAuth: [] }], requestBody: jsonBody('cpeDevices_createCpeDevice'), responses: r201('CpeDevice') },
      },
      '/cpe-management/devices/{id}': {
        get: { tags: ['CPE Management'], summary: 'Get a CPE device with latest parameters', operationId: 'getCpeDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeDevice') },
        put: { tags: ['CPE Management'], summary: 'Update a CPE device', operationId: 'updateCpeDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeDevices_updateCpeDevice'), responses: r200('CpeDevice') },
        delete: { tags: ['CPE Management'], summary: 'Soft-delete a CPE device', operationId: 'deleteCpeDevice', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/cpe-management/devices/{id}/parameters': {
        get: { tags: ['CPE Management'], summary: 'List stored TR-069 parameters for a device', operationId: 'listCpeParameters', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeParameter[]') },
      },
      '/cpe-management/devices/{id}/tasks': {
        get: { tags: ['CPE Management'], summary: 'List pending/completed tasks for a device', operationId: 'listCpeTasks', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeTask[]') },
        post: { tags: ['CPE Management'], summary: 'Queue a task for a device (e.g. GetParameterValues, Reboot)', operationId: 'createCpeTask', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeTasks_createCpeTask'), responses: r201('CpeTask') },
      },
      '/cpe-management/devices/{id}/router': {
        get: { tags: ['CPE Management'], summary: 'What a customer\'s router last reported: online, version, Wi-Fi networks, matching firmware and recent changes', operationId: 'getRouterStatus', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RouterStatus') },
      },
      '/cpe-management/devices/{id}/router/wifi': {
        put: { tags: ['CPE Management'], summary: 'Change the name or password of a router\'s Wi-Fi networks (applied at its next check-in)', operationId: 'changeRouterWifi', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('routerControls_changeRouterWifi'), responses: { ...r202('CpeTask'), 409: errorResponse('The router never checked in, or the router service is not answering') } },
      },
      '/cpe-management/devices/{id}/router/reboot': {
        post: { tags: ['CPE Management'], summary: 'Restart a router', operationId: 'rebootRouter', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r202('CpeTask'), 409: errorResponse('The router never checked in') } },
      },
      '/cpe-management/devices/{id}/router/firmware': {
        post: { tags: ['CPE Management'], summary: 'Install a firmware version on one router', operationId: 'updateRouterFirmware', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('routerControls_updateRouterFirmware'), responses: { ...r202('CpeTask'), 409: errorResponse('Firmware for another model, or an update already under way') } },
      },
      '/cpe-management/router-connection': {
        get: { tags: ['CPE Management'], summary: 'The address and user name routers check in with, and whether the router service runs', operationId: 'getRouterConnection', security: [{ bearerAuth: [] }], responses: r200('RouterConnection') },
      },
      '/cpe-management/router-connection/password': {
        post: { tags: ['CPE Management'], summary: 'Show the password routers check in with (recorded in the audit log)', operationId: 'revealRouterPassword', security: [{ bearerAuth: [] }], responses: r200('RouterConnectionPassword') },
      },
      '/cpe-management/router-connection/new-password': {
        post: { tags: ['CPE Management'], summary: 'Replace the password routers check in with', operationId: 'changeRouterPassword', security: [{ bearerAuth: [] }], responses: r200('RouterConnectionPassword') },
      },
      '/cpe-management/devices/batch-parameter-push': {
        post: { tags: ['CPE Management'], summary: 'Push SetParameterValues tasks to multiple devices', operationId: 'batchParameterPush', security: [{ bearerAuth: [] }], requestBody: jsonBody('cpeBatchPush'), responses: r200('BatchPushResult') },
      },
      '/cpe-management/firmware-versions': {
        get: { tags: ['CPE Management'], summary: 'List firmware versions', operationId: 'listCpeFirmwareVersions', security: [{ bearerAuth: [] }], responses: r200('CpeFirmwareVersion[]') },
        post: { tags: ['CPE Management'], summary: 'Create a firmware version record', operationId: 'createCpeFirmwareVersion', security: [{ bearerAuth: [] }], requestBody: jsonBody('cpeFirmwareVersions_createCpeFirmwareVersion'), responses: r201('CpeFirmwareVersion') },
      },
      '/cpe-management/firmware-versions/{id}': {
        put: { tags: ['CPE Management'], summary: 'Update a firmware version', operationId: 'updateCpeFirmwareVersion', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeFirmwareVersions_updateCpeFirmwareVersion'), responses: r200('CpeFirmwareVersion') },
        delete: { tags: ['CPE Management'], summary: 'Delete a firmware version', operationId: 'deleteCpeFirmwareVersion', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/cpe-management/firmware-campaigns': {
        get: { tags: ['CPE Management'], summary: 'List firmware upgrade campaigns', operationId: 'listCpeFirmwareCampaigns', security: [{ bearerAuth: [] }], responses: r200('CpeFirmwareCampaign[]') },
        post: { tags: ['CPE Management'], summary: 'Create a firmware upgrade campaign', operationId: 'createCpeFirmwareCampaign', security: [{ bearerAuth: [] }], requestBody: jsonBody('cpeFirmwareCampaigns_createCpeFirmwareCampaign'), responses: r201('CpeFirmwareCampaign') },
      },
      '/cpe-management/firmware-campaigns/{id}': {
        put: { tags: ['CPE Management'], summary: 'Update a firmware campaign', operationId: 'updateCpeFirmwareCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeFirmwareCampaigns_updateCpeFirmwareCampaign'), responses: r200('CpeFirmwareCampaign') },
        delete: { tags: ['CPE Management'], summary: 'Delete a firmware campaign', operationId: 'deleteCpeFirmwareCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/cpe-management/firmware-campaigns/{id}/launch': {
        post: { tags: ['CPE Management'], summary: 'Launch a firmware campaign (queues a TR-069 Download per targeted CPE)', description: 'Targets are target_device_ids, or every CPE of the organization matching the campaign (or firmware version) manufacturer, model and profile. Each Download is sent at that CPE\'s next Inform; completed_devices and failed_devices follow the tasks, and the campaign is done when none is left. 409 unless the campaign is scheduled; 501 for a future scheduled_at.', operationId: 'launchCpeFirmwareCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r202('CpeFirmwareCampaign (running)'), 409: errorResponse('Campaign is not scheduled'), 422: errorResponse('No CPE matches, or too many'), 501: errorResponse('Future scheduled_at') } },
      },
      '/cpe-management/firmware-campaigns/{id}/cancel': {
        post: { tags: ['CPE Management'], summary: 'Cancel a firmware campaign (drops Downloads no CPE has taken)', operationId: 'cancelCpeFirmwareCampaign', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('CpeFirmwareCampaign'), 409: errorResponse('Campaign already finished') } },
      },

      // ---- §8.3 Diagnostics ----
      '/cpe-management/devices/{id}/diagnostics': {
        get: { tags: ['CPE Management'], summary: 'List diagnostic results for a CPE device', operationId: 'listCpeDiagnostics', security: [{ bearerAuth: [] }], parameters: [idParam(), pageParam(), limitParam()], responses: r200('CpeDiagnostic[]') },
        post: { tags: ['CPE Management'], summary: 'Queue a TR-069 diagnostic (ping, traceroute, wifi_snapshot, ethernet_status, wan_diagnostics)', operationId: 'createCpeDiagnostic', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeDiagnostics_create'), responses: r201('CpeDiagnostic') },
      },
      '/cpe-management/devices/{id}/diagnostics/{diagId}': {
        delete: { tags: ['CPE Management'], summary: 'Delete a CPE diagnostic record', operationId: 'deleteCpeDiagnostic', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'diagId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/cpe-management/devices/{id}/session-logs': {
        get: { tags: ['CPE Management'], summary: 'List CWMP session logs for a CPE device', operationId: 'listCpeDeviceSessionLogs', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'event_type', in: 'query', required: false, schema: { type: 'string' } }, pageParam(), limitParam()], responses: r200('CpeSessionLog[]') },
        delete: { tags: ['CPE Management'], summary: 'Delete all session logs for a CPE device', operationId: 'deleteCpeDeviceSessionLogs', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DeletedCount') },
      },
      '/cpe-management/session-logs': {
        get: { tags: ['CPE Management'], summary: 'List CWMP session logs org-wide', operationId: 'listCpeSessionLogs', security: [{ bearerAuth: [] }], parameters: [{ name: 'event_type', in: 'query', required: false, schema: { type: 'string' } }, pageParam(), limitParam()], responses: r200('CpeSessionLog[]') },
      },

      // ---- §8.4 Inventory ----
      '/cpe-management/devices/{id}/lifecycle': {
        get: { tags: ['CPE Management'], summary: 'Get lifecycle state history for a CPE device', operationId: 'getCpeLifecycleHistory', security: [{ bearerAuth: [] }], parameters: [idParam(), pageParam(), limitParam()], responses: r200('CpeLifecycleHistory[]') },
      },
      '/cpe-management/devices/{id}/lifecycle/transition': {
        post: { tags: ['CPE Management'], summary: 'Transition a CPE device lifecycle state', operationId: 'transitionCpeLifecycleState', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeLifecycle_transition'), responses: r200('CpeDevice') },
      },
      '/cpe-management/devices/{id}/subscriber-link': {
        post: { tags: ['CPE Management'], summary: 'Link or unlink a subscriber to a CPE device', operationId: 'linkCpeSubscriber', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeSubscriberLink'), responses: r200('CpeDevice') },
      },
      '/cpe-management/devices/swap': {
        post: { tags: ['CPE Management'], summary: 'Swap an active CPE with a new in-stock device', operationId: 'swapCpeDevice', security: [{ bearerAuth: [] }], requestBody: jsonBody('cpeSwap'), responses: r200('CpeSwapResult') },
      },
      '/cpe-management/devices/{id}/depreciation': {
        get: { tags: ['CPE Management'], summary: 'Get computed depreciation/book value for a CPE device', operationId: 'getCpeDepreciation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeDepreciation') },
      },

      // ---- Inventory Phase 3 (migration 391) — serialized equipment ----
      '/cpe-management/devices/register': {
        post: { tags: ['CPE Management'], summary: 'Manually register a serialized unit (legacy devices / catch-up for stock that predates serial_required)', operationId: 'registerCpeSerial', security: [{ bearerAuth: [] }], requestBody: jsonBody('inventorySerials_registerSerial'), responses: r201('CpeDevice') },
      },
      '/cpe-management/devices/install': {
        post: { tags: ['CPE Management'], summary: 'Install a serialized unit on a contract — picks an in-stock serial or registers a new one, decrements stock (rent: ledger only; sold: real invoice line)', operationId: 'installCpeEquipment', security: [{ bearerAuth: [] }], requestBody: jsonBody('inventorySerials_installEquipment'), responses: r201('CpeInstallResult') },
      },
      '/cpe-management/devices/{id}/uninstall': {
        post: { tags: ['CPE Management'], summary: 'Undo a mistaken install on a still-live contract — unassigns the unit, restores stock/ledger for a tracked unit, and voids the (unpaid) sale invoice for a sold unit', operationId: 'uninstallCpeEquipment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('inventorySerials_uninstallEquipment'), responses: r200('CpeUninstallResult') },
      },

      // ---- CPE Profiles §8.2 ----
      '/cpe-profiles': {
        get: { tags: ['CPE Profiles'], summary: 'List CPE provisioning profiles', operationId: 'listCpeProfiles', security: [{ bearerAuth: [] }], responses: r200('CpeProfile[]') },
        post: { tags: ['CPE Profiles'], summary: 'Create a CPE profile', operationId: 'createCpeProfile', security: [{ bearerAuth: [] }], requestBody: jsonBody('cpeProfiles_createCpeProfile'), responses: r201('CpeProfile') },
      },
      '/cpe-profiles/{id}': {
        get: { tags: ['CPE Profiles'], summary: 'Get a CPE profile', operationId: 'getCpeProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeProfile') },
        put: { tags: ['CPE Profiles'], summary: 'Update a CPE profile', operationId: 'updateCpeProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeProfiles_updateCpeProfile'), responses: r200('CpeProfile') },
        delete: { tags: ['CPE Profiles'], summary: 'Soft-delete a CPE profile', operationId: 'deleteCpeProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/cpe-profiles/{id}/resolve': {
        post: { tags: ['CPE Profiles'], summary: 'Resolve the merged parameter set for a profile (inheritance chain + context mappings)', operationId: 'resolveCpeProfile', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeProfiles_resolveCpeProfile'), responses: r200('ResolvedProfile') },
      },
      '/cpe-profiles/{id}/mappings': {
        get: { tags: ['CPE Profiles'], summary: 'List parameter mappings for a profile', operationId: 'listCpeProfileMappings', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeParameterMapping[]') },
        post: { tags: ['CPE Profiles'], summary: 'Add a parameter mapping to a profile', operationId: 'createCpeProfileMapping', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('cpeParameterMappings_createCpeParameterMapping'), responses: r201('CpeParameterMapping') },
      },
      '/cpe-profiles/{id}/mappings/{mappingId}': {
        put: { tags: ['CPE Profiles'], summary: 'Update a parameter mapping', operationId: 'updateCpeProfileMapping', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'mappingId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('cpeParameterMappings_updateCpeParameterMapping'), responses: r200('CpeParameterMapping') },
        delete: { tags: ['CPE Profiles'], summary: 'Delete a parameter mapping', operationId: 'deleteCpeProfileMapping', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'mappingId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },

      // ---- Wireless AP Sectors §9.1 ----
      '/wireless/ap-sectors': {
        get: { tags: ['Wireless AP Sectors'], summary: 'List AP sector configurations', operationId: 'listApSectorConfigs', security: [{ bearerAuth: [] }], responses: r200('ApSectorConfig[]') },
        post: { tags: ['Wireless AP Sectors'], summary: 'Create AP sector configuration', operationId: 'createApSectorConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('wirelessSectors_createApSectorConfig'), responses: r201('ApSectorConfig') },
      },
      '/wireless/ap-sectors/{id}': {
        get: { tags: ['Wireless AP Sectors'], summary: 'Get AP sector configuration', operationId: 'getApSectorConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApSectorConfig') },
        put: { tags: ['Wireless AP Sectors'], summary: 'Update AP sector configuration', operationId: 'updateApSectorConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('wirelessSectors_updateApSectorConfig'), responses: r200('ApSectorConfig') },
        delete: { tags: ['Wireless AP Sectors'], summary: 'Soft-delete AP sector configuration', operationId: 'deleteApSectorConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/wireless/ap-sectors/{id}/restore': {
        post: { tags: ['Wireless AP Sectors'], summary: 'Restore soft-deleted AP sector config', operationId: 'restoreApSectorConfig', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApSectorConfig') },
      },

      // ---- Wireless Channel Plans §9.1 ----
      '/wireless/channel-plans': {
        get: { tags: ['Wireless Channel Plans'], summary: 'List AP channel plans', operationId: 'listApChannelPlans', security: [{ bearerAuth: [] }], responses: r200('ApChannelPlan[]') },
        post: { tags: ['Wireless Channel Plans'], summary: 'Create AP channel plan', operationId: 'createApChannelPlan', security: [{ bearerAuth: [] }], requestBody: jsonBody('wirelessSectors_createApChannelPlan'), responses: r201('ApChannelPlan') },
      },
      '/wireless/channel-plans/{id}': {
        get: { tags: ['Wireless Channel Plans'], summary: 'Get AP channel plan', operationId: 'getApChannelPlan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApChannelPlan') },
        put: { tags: ['Wireless Channel Plans'], summary: 'Update AP channel plan', operationId: 'updateApChannelPlan', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('wirelessSectors_updateApChannelPlan'), responses: r200('ApChannelPlan') },
        delete: { tags: ['Wireless Channel Plans'], summary: 'Soft-delete AP channel plan', operationId: 'deleteApChannelPlan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/wireless/channel-plans/{id}/restore': {
        post: { tags: ['Wireless Channel Plans'], summary: 'Restore soft-deleted AP channel plan', operationId: 'restoreApChannelPlan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApChannelPlan') },
      },
      '/wireless/channel-plans/conflicts/{siteId}': {
        get: { tags: ['Wireless Channel Plans'], summary: 'Detect frequency conflicts within a site', operationId: 'detectChannelConflicts', security: [{ bearerAuth: [] }], parameters: [{ name: 'siteId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('ChannelConflict[]') },
      },

      // ---- Wireless Client Sessions §9.1 ----
      '/wireless/clients': {
        get: { tags: ['Wireless Clients'], summary: 'List wireless client session snapshots', operationId: 'listWirelessClientSessions', security: [{ bearerAuth: [] }], responses: r200('WirelessClientSession[]') },
      },
      '/wireless/clients/batch': {
        post: { tags: ['Wireless Clients'], summary: 'Ingest batch of client session snapshots from AP poll', operationId: 'batchIngestWirelessSessions', security: [{ bearerAuth: [] }], requestBody: jsonBody('sessions[]'), responses: r201('{ recorded: number }') },
      },

      // ---- Wireless Channel Interference §9.1 ----
      '/wireless/channel-interference': {
        get: { tags: ['Wireless Channel Interference'], summary: 'List channel interference records', operationId: 'listChannelInterference', security: [{ bearerAuth: [] }], responses: r200('ChannelInterference[]') },
        post: { tags: ['Wireless Channel Interference'], summary: 'Record channel interference detection', operationId: 'createChannelInterference', security: [{ bearerAuth: [] }], requestBody: jsonBody('wirelessSectors_createChannelInterference'), responses: r201('ChannelInterference') },
      },
      '/wireless/channel-interference/{id}': {
        put: { tags: ['Wireless Channel Interference'], summary: 'Update channel interference record', operationId: 'updateChannelInterference', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('wirelessSectors_updateChannelInterference'), responses: r200('ChannelInterference') },
        delete: { tags: ['Wireless Channel Interference'], summary: 'Soft-delete channel interference record', operationId: 'deleteChannelInterference', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- AP Command Jobs §9.1 ----
      '/wireless/ap-commands': {
        get: { tags: ['AP Command Jobs'], summary: 'List AP remote command jobs', operationId: 'listApCommandJobs', security: [{ bearerAuth: [] }], responses: r200('ApCommandJob[]') },
        post: { tags: ['AP Command Jobs'], summary: 'Create and queue an AP remote command', description: 'Only reboot runs: through the device\'s router driver config (MikroTik RouterOS API), and the job ends completed or failed with the device\'s answer. set_tx_power, set_frequency, set_channel_width and other have no radio driver (501), as does a future scheduled_at; a device with no driver that can reboot it is 422.', operationId: 'createApCommandJob', security: [{ bearerAuth: [] }], requestBody: jsonBody('wirelessSectors_createApCommandJob'), responses: { ...r201('ApCommandJob'), 422: errorResponse('No driver config can run the command'), 501: errorResponse('Command type or schedule not implemented') } },
      },
      '/wireless/ap-commands/{id}': {
        get: { tags: ['AP Command Jobs'], summary: 'Get AP command job', operationId: 'getApCommandJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApCommandJob') },
        put: { tags: ['AP Command Jobs'], summary: 'Update AP command job', operationId: 'updateApCommandJob', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('wirelessSectors_updateApCommandJob'), responses: r200('ApCommandJob') },
      },
      '/wireless/ap-commands/{id}/cancel': {
        post: { tags: ['AP Command Jobs'], summary: 'Cancel a pending/queued AP command job', operationId: 'cancelApCommandJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ApCommandJob') },
      },

      // ---- PTP Links §9.2 ----
      '/wireless/network-links/{id}/ptp-metrics': {
        get: { tags: ['PTP Links'], summary: 'Get PTP link signal/modulation/throughput metrics and session history', operationId: 'getPtpLinkMetrics', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'hours', in: 'query', required: false, schema: { type: 'integer', default: 24 }, description: 'Lookback window in hours for session history' }], responses: r200('PtpLinkMetrics') },
      },

      // ---- Link Planning §9.2 ----
      '/wireless/link-planning/calculate': {
        post: { tags: ['Link Planning'], summary: 'Calculate link budget (pure — no DB save)', operationId: 'calculateLinkBudget', security: [{ bearerAuth: [] }], requestBody: jsonBody('lat_a, lon_a, lat_b, lon_b, frequency_mhz, tx_power_dbm, antenna gains, cable_loss_db'), responses: r200('LinkBudgetResult') },
      },
      '/wireless/link-planning': {
        get: { tags: ['Link Planning'], summary: 'List saved link planning calculator runs', operationId: 'listLinkPlanningCalcs', security: [{ bearerAuth: [] }], responses: r200('LinkPlanningCalc[]') },
        post: { tags: ['Link Planning'], summary: 'Save a link planning calculator run', operationId: 'saveLinkPlanningCalc', security: [{ bearerAuth: [] }], requestBody: jsonBody('LinkPlanningCalc input'), responses: r201('LinkPlanningCalc') },
      },
      '/wireless/link-planning/{id}': {
        get: { tags: ['Link Planning'], summary: 'Get a saved link planning calc', operationId: 'getLinkPlanningCalc', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('LinkPlanningCalc') },
        put: { tags: ['Link Planning'], summary: 'Update a saved link planning calc', operationId: 'updateLinkPlanningCalc', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('LinkPlanningCalc update'), responses: r200('LinkPlanningCalc') },
        delete: { tags: ['Link Planning'], summary: 'Delete a saved link planning calc', operationId: 'deleteLinkPlanningCalc', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- RF Metrics §9.3 ----
      '/wireless/clients/signal-distribution': {
        get: { tags: ['RF Metrics'], summary: 'Signal strength histogram bucketed in 10 dBm ranges', operationId: 'getSignalDistribution', security: [{ bearerAuth: [] }], parameters: [{ name: 'device_id', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'hours', in: 'query', required: false, schema: { type: 'integer', default: 24 } }], responses: r200('SignalDistribution') },
      },

      // ---- Spectrum Scans §9.3 ----
      '/wireless/spectrum-scans': {
        get: { tags: ['Spectrum Scans'], summary: 'List spectrum scan results', operationId: 'listSpectrumScans', security: [{ bearerAuth: [] }], parameters: [{ name: 'device_id', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['pending', 'in_progress', 'completed', 'failed'] } }, { name: 'page', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } }], responses: r200('SpectrumScan[]') },
        post: { tags: ['Spectrum Scans'], summary: 'Create a spectrum scan record (live scanning requires hardware integration)', operationId: 'createSpectrumScan', security: [{ bearerAuth: [] }], requestBody: jsonBody('SpectrumScan input'), responses: r201('SpectrumScan') },
      },
      '/wireless/spectrum-scans/{id}': {
        get: { tags: ['Spectrum Scans'], summary: 'Get a spectrum scan result', operationId: 'getSpectrumScan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SpectrumScan') },
      },

      // ---- Quality Classes §10.1 ----
      ...crudPaths('quality-classes', 'Quality Classes', 'QualityClass'),
      '/quality-classes/{id}/restore': {
        post: { tags: ['Quality Classes'], summary: 'Restore a soft-deleted quality class', operationId: 'restoreQualityClass', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('QualityClass') },
      },

      // ---- Queue Tree Nodes §10.1 ----
      ...crudPaths('queue-tree-nodes', 'Queue Tree Nodes', 'QueueTreeNode'),
      '/queue-tree-nodes/{id}/restore': {
        post: { tags: ['Queue Tree Nodes'], summary: 'Restore a soft-deleted queue tree node', operationId: 'restoreQueueTreeNode', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('QueueTreeNode') },
      },
      '/queue-tree-nodes/export/config': {
        get: { tags: ['Queue Tree Nodes'], summary: 'Export MikroTik Queue Tree / Simple Queue configuration script', operationId: 'exportQueueTreeConfig', security: [{ bearerAuth: [] }], parameters: [{ name: 'vendor', in: 'query', required: false, schema: { type: 'string', enum: ['mikrotik'], default: 'mikrotik' } }, { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'text'], default: 'json' } }], responses: r200('RouterOS script or JSON with script + node_count') },
      },

      // ---- Rate Limit Templates §10.2 ----
      ...crudPaths('rate-limit-templates', 'Rate Limit Templates', 'RateLimitTemplate'),
      '/rate-limit-templates/{id}/restore': {
        post: { tags: ['Rate Limit Templates'], summary: 'Restore a soft-deleted rate-limit template', operationId: 'restoreRateLimitTemplate', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RateLimitTemplate') },
      },
      '/rate-limit-templates/preview': {
        post: { tags: ['Rate Limit Templates'], summary: 'Preview the rendered vendor rate string for given parameters', operationId: 'previewRateLimitString', security: [{ bearerAuth: [] }], requestBody: jsonBody('RateLimitTemplate params'), responses: r200('{ rate_string: string }') },
      },

      // ---- Protocol Shaping Rules §10.2 ----
      ...crudPaths('protocol-shaping-rules', 'Protocol Shaping Rules', 'ProtocolShapingRule'),
      '/protocol-shaping-rules/{id}/restore': {
        post: { tags: ['Protocol Shaping Rules'], summary: 'Restore a soft-deleted protocol shaping rule', operationId: 'restoreProtocolShapingRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ProtocolShapingRule') },
      },
      '/protocol-shaping-rules/export/config': {
        get: { tags: ['Protocol Shaping Rules'], summary: 'Export MikroTik mangle rules script for active shaping rules', operationId: 'exportShapingRulesConfig', security: [{ bearerAuth: [] }], parameters: [{ name: 'plan_id', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'text'], default: 'json' } }], responses: r200('RouterOS mangle script or JSON with script + rule_count') },
      },

      // ---- Data Packs §10.3 ----
      '/data-packs': {
        get: { tags: ['Data Packs'], summary: 'List available data packs', operationId: 'listDataPacks', security: [{ bearerAuth: [] }], responses: r200('DataPack[]') },
        post: { tags: ['Data Packs'], summary: 'Create a data pack', operationId: 'createDataPack', security: [{ bearerAuth: [] }], requestBody: jsonBody('DataPack'), responses: r201('DataPack') },
      },
      '/data-packs/{id}': {
        put: { tags: ['Data Packs'], summary: 'Update a data pack', operationId: 'updateDataPack', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('DataPack'), responses: r200('DataPack') },
        delete: { tags: ['Data Packs'], summary: 'Soft-delete a data pack', operationId: 'deleteDataPack', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/data-packs/{id}/restore': {
        post: { tags: ['Data Packs'], summary: 'Restore a soft-deleted data pack', operationId: 'restoreDataPack', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DataPack') },
      },
      '/data-packs/{id}/purchases': {
        get: { tags: ['Data Packs'], summary: 'List purchases for a specific data pack', operationId: 'listDataPackPurchases', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DataPackPurchase[]') },
      },
      '/contracts/{contractId}/data-packs': {
        get: { tags: ['Data Packs'], summary: 'Effective data allowance and purchases for a contract', operationId: 'getContractDataPacks', security: [{ bearerAuth: [] }], parameters: [{ name: 'contractId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('{ allowance, purchases }') },
      },
      '/contracts/{contractId}/data-packs/{packId}/purchase': {
        post: { tags: ['Data Packs'], summary: 'Purchase a data pack for a subscriber (admin); a priced pack raises a one-off invoice unless invoice_id names one', operationId: 'purchaseDataPackAdmin', security: [{ bearerAuth: [] }], parameters: [{ name: 'contractId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'packId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r201('DataPackPurchase') },
      },
      '/data-pack-purchases/{id}/cancel': {
        put: { tags: ['Data Packs'], summary: 'Cancel a data pack purchase', operationId: 'cancelDataPackPurchase', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DataPackPurchase') },
      },

      // ---- Data Rollover §10.3 ----
      '/contracts/{contractId}/rollover': {
        get: { tags: ['Data Rollover'], summary: 'Get rollover balance for a contract', operationId: 'getContractRollover', security: [{ bearerAuth: [] }], parameters: [{ name: 'contractId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('RolloverBalance') },
      },
      '/rollover/accrue': {
        post: { tags: ['Data Rollover'], summary: 'Trigger manual rollover accrual for the org', operationId: 'accrueRollover', security: [{ bearerAuth: [] }], responses: r200('{ processed, rolled_over_contracts }') },
      },
      '/fup/notifications': {
        get: { tags: ['Data Rollover'], summary: 'List recent FUP usage notifications', operationId: 'listFupNotifications', security: [{ bearerAuth: [] }], parameters: [{ name: 'contract_id', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'month', in: 'query', required: false, schema: { type: 'string' } }], responses: r200('FupUsageNotification[]') },
      },
      '/fup/check-thresholds': {
        post: { tags: ['Data Rollover'], summary: 'Manually trigger FUP threshold check and notifications', operationId: 'checkFupThresholds', security: [{ bearerAuth: [] }], responses: r200('{ checked, notified }') },
      },

      // ---- Interface QoS Policies §10.4 ----
      ...crudPaths('interface-qos-policies', 'Interface QoS Policies', 'InterfaceQosPolicy'),
      '/interface-qos-policies/{id}/restore': {
        post: { tags: ['Interface QoS Policies'], summary: 'Restore a soft-deleted interface QoS policy', operationId: 'restoreInterfaceQosPolicy', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('InterfaceQosPolicy') },
      },

      // ---- MPLS VLAN Prioritization §10.4 ----
      ...crudPaths('mpls-vlan-prioritization', 'MPLS VLAN Prioritization', 'MplsVlanPrioritizationRule'),
      '/mpls-vlan-prioritization/{id}/restore': {
        post: { tags: ['MPLS VLAN Prioritization'], summary: 'Restore a soft-deleted MPLS/VLAN prioritization rule', operationId: 'restoreMplsVlanRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('MplsVlanPrioritizationRule') },
      },

      // ---- DSCP Marking Policies §10.4 ----
      ...crudPaths('dscp-marking-policies', 'DSCP Marking Policies', 'DscpMarkingPolicy'),
      '/dscp-marking-policies/{id}/restore': {
        post: { tags: ['DSCP Marking Policies'], summary: 'Restore a soft-deleted DSCP marking policy', operationId: 'restoreDscpMarkingPolicy', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DscpMarkingPolicy') },
      },
      '/dscp-marking-policies/export/config': {
        get: { tags: ['DSCP Marking Policies'], summary: 'Export MikroTik mangle rules for active DSCP policies', operationId: 'exportDscpConfig', security: [{ bearerAuth: [] }], parameters: [{ name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'text'], default: 'json' } }], responses: r200('MikroTik mangle script or JSON array') },
      },

      // ---- Bandwidth Test Servers §10.4 ----
      ...crudPaths('bandwidth-test-servers', 'Bandwidth Test Servers', 'BandwidthTestServer'),
      '/bandwidth-test-servers/{id}/restore': {
        post: { tags: ['Bandwidth Test Servers'], summary: 'Restore a soft-deleted bandwidth test server', operationId: 'restoreBandwidthTestServer', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BandwidthTestServer') },
      },

      // ---- Subscriber Speed Test Jobs §10.4 ----
      '/subscriber-speed-test-jobs': {
        get: { tags: ['Subscriber Speed Test Jobs'], summary: 'List subscriber speed test jobs', operationId: 'listSubscriberSpeedTestJobs', security: [{ bearerAuth: [] }], parameters: [{ name: 'contract_id', in: 'query', required: false, schema: { type: 'integer' } }, { name: 'status', in: 'query', required: false, schema: { type: 'string' } }, pageParam(), limitParam()], responses: r200('SubscriberSpeedTestJob[]') },
        post: { tags: ['Subscriber Speed Test Jobs'], summary: 'Schedule a subscriber speed test job (not available yet)', description: 'No speed-test runner exists yet, so after validating the contract and server this answers 501 SPEED_TEST_UNAVAILABLE instead of queuing a job that would never complete (TNA-40).', operationId: 'createSubscriberSpeedTestJob', security: [{ bearerAuth: [] }], requestBody: jsonBody('SubscriberSpeedTestJob'), responses: { ...r201('SubscriberSpeedTestJob'), 501: errorResponse('No speed-test runner is installed') } },
      },
      '/subscriber-speed-test-jobs/{id}': {
        get: { tags: ['Subscriber Speed Test Jobs'], summary: 'Get a subscriber speed test job', operationId: 'getSubscriberSpeedTestJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SubscriberSpeedTestJob') },
      },
      '/subscriber-speed-test-jobs/{id}/cancel': {
        post: { tags: ['Subscriber Speed Test Jobs'], summary: 'Cancel a queued or running speed test job', operationId: 'cancelSubscriberSpeedTestJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SubscriberSpeedTestJob') },
      },

      // ---- Portal Data Packs §10.3 ----
      '/portal/data-packs': {
        get: { tags: ['Data Packs'], summary: 'List available data packs (portal)', operationId: 'portalListDataPacks', security: [{ bearerAuth: [] }], responses: r200('DataPack[]') },
      },
      '/portal/data-packs/{packId}/purchase': {
        post: { tags: ['Data Packs'], summary: 'Purchase a data pack via subscriber portal; a priced pack raises a one-off invoice in the same transaction', operationId: 'portalPurchaseDataPack', security: [{ bearerAuth: [] }], parameters: [{ name: 'packId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r201('DataPackPurchase') },
      },
      '/portal/data-packs/my-purchases': {
        get: { tags: ['Data Packs'], summary: 'List subscriber data pack purchases (portal)', operationId: 'portalListMyDataPackPurchases', security: [{ bearerAuth: [] }], responses: r200('DataPackPurchase[]') },
      },
      '/portal/usage/allowance': {
        get: { tags: ['Data Rollover'], summary: 'Effective total data allowance for the authenticated subscriber', operationId: 'portalGetUsageAllowance', security: [{ bearerAuth: [] }], responses: r200('EffectiveAllowance') },
      },

      '/map-config': {
        get: { tags: ['Settings'], summary: 'Map tile URL + attribution (any authenticated user)', operationId: 'getMapConfig', security: [{ bearerAuth: [] }], responses: r200('{ tile_url, attribution, is_default }') },
      },

      // ---- Portal Privacy Notice (LFPDPPP §16) ----
      '/portal/privacy-notice': {
        get: { tags: ['Portal'], summary: 'Privacy notice text + whether the current version is accepted', operationId: 'portalGetPrivacyNotice', security: [{ bearerAuth: [] }], responses: r200('{ version, hash, content, accepted, accepted_at }') },
      },
      '/portal/privacy-notice/accept': {
        post: { tags: ['Portal'], summary: 'Record acceptance of the displayed privacy notice (idempotent per version); the consent points at the archived text', operationId: 'portalAcceptPrivacyNotice', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['version', 'hash'], properties: { version: { type: 'string', maxLength: 20 }, hash: { type: 'string', maxLength: 64 } } }, 'The version and hash GET /portal/privacy-notice returned'), responses: { ...r201('{ accepted, accepted_at }'), ...r200('Already accepted'), 409: errorResponse('PRIVACY_NOTICE_CHANGED: the notice changed since it was displayed'), 422: errorResponse('version and hash are required') } },
      },

      // ---- Portal Auth §11 ----
      '/portal/auth/login': {
        post: { tags: ['Portal Auth'], summary: 'Client portal login', description: 'Audited as portal_login_success / portal_login_failed / portal_account_locked; an IP blocked for repeated failures gets 429 LOGIN_IP_BLOCKED.', operationId: 'portalLogin', requestBody: jsonBody('email + password'), responses: { ...r200('AccessToken + RefreshToken'), 429: errorResponse('Too many attempts, or the IP is blocked at sign-in (LOGIN_IP_BLOCKED)') } },
      },
      '/portal/auth/refresh': {
        post: { tags: ['Portal Auth'], summary: 'Refresh portal access token', description: 'Reads the refresh token from the vigabss_portal_refresh httpOnly cookie, or from the body for API clients. Browser requests do not get refreshToken back in the body.', operationId: 'portalRefreshToken', requestBody: typedJsonBody({ type: 'object', properties: { refreshToken: { type: 'string' } } }, 'refreshToken (API clients only)', false), responses: { ...r200('Token pair'), 401: errorResponse('No or invalid refresh token') } },
      },
      '/portal/auth/logout': {
        post: { tags: ['Portal Auth'], summary: 'Portal logout', operationId: 'portalLogout', responses: r200('Message') },
      },
      '/portal/auth/me': {
        get: { tags: ['Portal Auth'], summary: 'Get authenticated portal client profile', operationId: 'portalMe', security: [{ bearerAuth: [] }], responses: r200('Client') },
      },
      '/portal/auth/password': {
        put: { tags: ['Portal Auth'], summary: 'Change portal password', operationId: 'portalChangePassword', security: [{ bearerAuth: [] }], requestBody: jsonBody('currentPassword + newPassword'), responses: r200('Message') },
      },
      '/portal/auth/password-reset/request': {
        post: { tags: ['Portal Auth'], summary: 'Request a portal password reset email', operationId: 'portalRequestPasswordReset', requestBody: jsonBody('email'), responses: r200('Message') },
      },
      '/portal/auth/password-reset': {
        post: { tags: ['Portal Auth'], summary: 'Reset portal password with token', operationId: 'portalResetPassword', requestBody: jsonBody('token + password'), responses: r200('Message') },
      },

      // ---- Portal WhatsApp Linking (docs/whatsapp-support-design.md) ----
      '/portal/whatsapp/link-code': {
        post: { tags: ['Portal Auth'], summary: 'Mint a WhatsApp linking code for this client', operationId: 'portalWhatsappLinkCode', security: [{ bearerAuth: [] }], responses: r200('{ code, deepLink, businessNumber, expiresInMinutes }') },
      },
      '/portal/whatsapp/status': {
        get: { tags: ['Portal Auth'], summary: "List this client's active WhatsApp links (masked)", operationId: 'portalWhatsappStatus', security: [{ bearerAuth: [] }], responses: r200('{ linked, links[] }') },
      },
      '/portal/whatsapp/link/{id}': {
        delete: { tags: ['Portal Auth'], summary: 'Unlink a WhatsApp number', operationId: 'portalWhatsappUnlink', security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('Message') },
      },

      // ---- Portal Autopay (Stripe off-session card capture) ----
      '/portal/autopay/enroll': {
        post: { tags: ['Portal Auth'], summary: 'Start autopay card capture (returns a Stripe setup URL)', operationId: 'portalAutopayEnroll', security: [{ bearerAuth: [] }], responses: r201('{ setup_url, provider }') },
      },
      '/portal/autopay/status': {
        get: { tags: ['Portal Auth'], summary: 'Whether autopay is enabled for this client', operationId: 'portalAutopayStatus', security: [{ bearerAuth: [] }], responses: r200('{ enabled, profile }') },
      },
      '/portal/autopay': {
        delete: { tags: ['Portal Auth'], summary: 'Disable autopay', operationId: 'portalAutopayDisable', security: [{ bearerAuth: [] }], responses: r200('Message') },
      },

      // ---- Portal Dashboard §11.1 ----
      '/portal/dashboard': {
        get: { tags: ['Portal Dashboard'], summary: 'Account overview (plan, balance, session status, usage)', operationId: 'portalDashboard', security: [{ bearerAuth: [] }], responses: r200('DashboardOverview') },
      },
      '/portal/usage/current-month': {
        get: { tags: ['Portal Dashboard'], summary: 'Daily usage data for the current billing month', operationId: 'portalCurrentMonthUsage', security: [{ bearerAuth: [] }], responses: r200('DailyUsage[]') },
      },

      // ---- Portal Billing §11.2 ----
      '/portal/invoices': {
        get: { tags: ['Portal Billing'], summary: 'List own invoices (paginated)', operationId: 'portalListInvoices', security: [{ bearerAuth: [] }], responses: r200('Invoice[]') },
      },
      '/portal/invoices/{id}': {
        get: { tags: ['Portal Billing'], summary: 'Get invoice detail with line items and payments', operationId: 'portalGetInvoice', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Invoice') },
      },
      '/portal/documents': {
        get: { tags: ['Portal'], summary: "List the subscriber's signed documents (activation contract, acknowledgment, authorization)", operationId: 'portalListDocuments', security: [{ bearerAuth: [] }], responses: r200('SignedDocument[]') },
      },
      '/portal/documents/{id}': {
        get: { tags: ['Portal'], summary: 'Read one signed document: the signed text, signature and evidence status', operationId: 'portalGetDocument', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SignedDocument') },
      },
      '/portal/documents/{id}/pdf': {
        get: { tags: ['Portal'], summary: 'Download a signed document as PDF', operationId: 'portalDownloadDocumentPdf', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200File('application/pdf') },
      },
      '/portal/invoices/{id}/pdf': {
        get: { tags: ['Portal Billing'], summary: 'Download invoice as PDF', operationId: 'portalDownloadInvoicePdf', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200File('application/pdf') },
      },
      '/portal/invoices/{id}/cfdi': {
        get: { tags: ['Portal Billing'], summary: 'Download stamped CFDI XML for an invoice', operationId: 'portalDownloadInvoiceCfdi', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200File('application/xml') },
      },
      '/portal/invoices/{id}/pay': {
        post: { tags: ['Portal Billing'], summary: 'Create a checkout session for online payment', operationId: 'portalPayInvoice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { return_url: { type: 'string' }, fresh: { type: 'boolean', description: 'Pay another way: withdraw the unpaid checkout for this invoice first (a pending cash voucher is voided at the gateway), then open a new one. 409 when that payment has arrived or is being processed' } } }, 'return_url, fresh', false), responses: r201('CheckoutSession') },
      },
      '/portal/payments/advance': {
        post: { tags: ['Portal Billing'], summary: "Pay ahead online (migration 012): a checkout for an amount the customer chooses (1 to 100000, 2 decimals), with no invoice. When the gateway confirms it, the payment pays the customer's open invoices oldest first and the rest stays as credit, which pays its next invoices on its own", operationId: 'portalPayAdvance', security: [{ bearerAuth: [] }], requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['amount'], properties: { amount: { type: 'number', minimum: 1, maximum: 100000 }, return_url: { type: 'string' }, fresh: { type: 'boolean', description: 'Withdraw an unpaid checkout for the same amount first' } } } } } }, responses: { ...r201('CheckoutSession'), 422: errorResponse('Invalid amount, no active payment gateway, or a gateway without hosted checkout') } },
      },
      '/portal/payments': {
        get: { tags: ['Portal Billing'], summary: 'Payment history (paginated)', operationId: 'portalListPayments', security: [{ bearerAuth: [] }], responses: r200('Payment[]') },
      },

      // ---- Portal Service Requests §11.3 ----
      '/portal/service-requests': {
        get: { tags: ['Portal Service Requests'], summary: 'List own service requests', operationId: 'portalListServiceRequests', security: [{ bearerAuth: [] }], responses: r200('PortalServiceRequest[]') },
        post: { tags: ['Portal Service Requests'], summary: 'Submit a new self-service request', operationId: 'portalCreateServiceRequest', security: [{ bearerAuth: [] }], requestBody: jsonBody('request_type + payload'), responses: r201('PortalServiceRequest') },
      },
      '/portal/service-requests/plan-options': {
        get: { tags: ['Portal Service Requests'], summary: 'Plans this subscriber may request a change to (active org or global plans, minus the current one)', operationId: 'portalListPlanOptions', security: [{ bearerAuth: [] }], responses: r200('Plan[]') },
      },
      '/portal/service-requests/{id}/cancel': {
        post: { tags: ['Portal Service Requests'], summary: 'Cancel a pending service request', operationId: 'portalCancelServiceRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('PortalServiceRequest') },
      },

      // ---- Portal Support §11.4 ----
      '/portal/tickets': {
        get: { tags: ['Portal Support'], summary: 'List own support tickets', operationId: 'portalListTickets', security: [{ bearerAuth: [] }], responses: r200('Ticket[]') },
        post: { tags: ['Portal Support'], summary: 'Open a new support ticket', operationId: 'portalCreateTicket', security: [{ bearerAuth: [] }], requestBody: jsonBody('subject + description + priority + category'), responses: r201('Ticket') },
      },
      '/portal/tickets/{id}': {
        get: { tags: ['Portal Support'], summary: 'Get ticket detail with comments', operationId: 'portalGetTicket', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Ticket') },
      },
      '/portal/tickets/{id}/comments': {
        post: { tags: ['Portal Support'], summary: 'Add a comment to a ticket', operationId: 'portalAddTicketComment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('body'), responses: r201('TicketComment') },
      },
      '/portal/kb': {
        get: { tags: ['Portal Support'], summary: 'List published knowledge-base articles', operationId: 'portalListKbArticles', security: [{ bearerAuth: [] }], responses: r200('KbArticle[]') },
      },
      '/portal/kb/{slugOrId}': {
        get: { tags: ['Portal Support'], summary: 'Get knowledge-base article detail', operationId: 'portalGetKbArticle', security: [{ bearerAuth: [] }], parameters: [{ name: 'slugOrId', in: 'path', required: true, schema: { type: 'string' } }], responses: r200('KbArticle') },
      },
      '/portal/kb/{slugOrId}/rate': {
        post: { tags: ['Portal Support'], summary: 'Rate a KB article helpful or not', operationId: 'portalRateKbArticle', security: [{ bearerAuth: [] }], parameters: [{ name: 'slugOrId', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody('helpful: boolean'), responses: r200('Rating result') },
      },
      '/portal/speed-test': {
        post: { tags: ['Portal Support'], summary: 'Queue a speed test job for this subscriber (not available yet)', description: 'No speed-test runner exists yet: answers 501 SPEED_TEST_UNAVAILABLE (TNA-40). Past results stay available from /portal/speed-test/results.', operationId: 'portalQueueSpeedTest', security: [{ bearerAuth: [] }], responses: { 501: errorResponse('No speed-test runner is installed') } },
      },
      '/portal/speed-test/results': {
        get: { tags: ['Portal Support'], summary: 'List speed test results for this subscriber', operationId: 'portalListSpeedTestResults', security: [{ bearerAuth: [] }], responses: r200('SpeedTestJob[]') },
      },
      '/portal/chat/start': {
        post: { tags: ['Portal Support'], summary: 'Start a new AI chat session', operationId: 'portalStartChat', security: [{ bearerAuth: [] }], responses: r201('ChatSession') },
      },
      '/portal/chat/{token}/message': {
        post: { tags: ['Portal Support'], summary: 'Send a message in an AI chat session', operationId: 'portalChatMessage', security: [{ bearerAuth: [] }], parameters: [{ name: 'token', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody('message'), responses: r200('ChatReply') },
      },
      '/portal/callback-request': {
        post: { tags: ['Portal Support'], summary: 'Submit a callback request (creates a support ticket)', operationId: 'portalCallbackRequest', security: [{ bearerAuth: [] }], requestBody: jsonBody('preferred_time + phone + notes'), responses: r201('Ticket') },
      },

      // ---- Portal Push §11.5 ----
      '/portal/push/subscribe': {
        post: { tags: ['Portal Push'], summary: 'Register or update a Web Push subscription', operationId: 'portalPushSubscribe', security: [{ bearerAuth: [] }], requestBody: jsonBody('endpoint + p256dh + auth'), responses: r201('PushSubscription') },
        delete: { tags: ['Portal Push'], summary: 'Remove a Web Push subscription', operationId: 'portalPushUnsubscribe', security: [{ bearerAuth: [] }], requestBody: jsonBody('endpoint'), responses: r200('Message') },
      },

      // ---- Portal KB Admin (staff-side) §11.4 ----
      '/portal-kb': {
        get: { tags: ['Portal Support'], summary: 'List portal knowledge-base articles (admin)', operationId: 'adminListKbArticles', security: [{ bearerAuth: [] }], responses: r200('KbArticle[]') },
        post: { tags: ['Portal Support'], summary: 'Create a knowledge-base article', operationId: 'adminCreateKbArticle', security: [{ bearerAuth: [] }], requestBody: jsonBody('category + title + slug + body + is_published'), responses: r201('KbArticle') },
      },
      '/portal-kb/{id}': {
        get: { tags: ['Portal Support'], summary: 'Get knowledge-base article (admin)', operationId: 'adminGetKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('KbArticle') },
        put: { tags: ['Portal Support'], summary: 'Update knowledge-base article', operationId: 'adminUpdateKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('KbArticle fields'), responses: r200('KbArticle') },
        delete: { tags: ['Portal Support'], summary: 'Delete knowledge-base article', operationId: 'adminDeleteKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Message') },
      },

      // ---- Portal Service Requests Admin (staff-side) §11.3 ----
      '/portal-service-requests': {
        get: { tags: ['Portal Support'], summary: 'List portal service requests (admin)', operationId: 'adminListServiceRequests', security: [{ bearerAuth: [] }], parameters: [{ name: 'status', in: 'query', schema: { type: 'string' } }, { name: 'request_type', in: 'query', schema: { type: 'string' } }, { name: 'client_id', in: 'query', schema: { type: 'integer' } }], responses: r200('ServiceRequest[]') },
      },
      '/portal-service-requests/push-subscriptions': {
        get: { tags: ['Portal Push'], summary: 'List active Web Push subscriptions (admin)', operationId: 'adminListPushSubscriptions', security: [{ bearerAuth: [] }], parameters: [{ name: 'client_id', in: 'query', schema: { type: 'integer' } }], responses: r200('PushSubscription[]') },
      },
      '/portal-service-requests/{id}': {
        get: { tags: ['Portal Support'], summary: 'Get portal service request detail (admin)', operationId: 'adminGetServiceRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ServiceRequest') },
      },
      '/portal-service-requests/{id}/approve': {
        post: { tags: ['Portal Support'], summary: 'Approve a service request and execute its action', operationId: 'adminApproveServiceRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('notes (optional)'), responses: r200('ServiceRequest') },
      },
      '/portal-service-requests/{id}/reject': {
        post: { tags: ['Portal Support'], summary: 'Reject a service request', operationId: 'adminRejectServiceRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('notes'), responses: r200('ServiceRequest') },
      },
      '/portal-service-requests/{id}/complete': {
        post: { tags: ['Portal Support'], summary: 'Mark an approved service request as completed', operationId: 'adminCompleteServiceRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('notes (optional)'), responses: r200('ServiceRequest') },
      },

      // ---- Tickets §12 extensions ----
      '/tickets/stats': {
        get: { tags: ['Tickets'], summary: 'Ticket counts grouped by status', operationId: 'getTicketStats', security: [{ bearerAuth: [] }], responses: r200('StatusCount[]') },
      },
      '/tickets/from-alert': {
        post: { tags: ['Tickets'], summary: 'Create a ticket from an alert event', operationId: 'createTicketFromAlert', security: [{ bearerAuth: [] }], requestBody: jsonBody('alert_event_id + client_id + subject + description + priority'), responses: r201('Ticket') },
      },
      '/tickets/{id}/relations': {
        get: { tags: ['Tickets'], summary: 'List ticket relations', operationId: 'listTicketRelations', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('TicketRelation[]') },
        post: { tags: ['Tickets'], summary: 'Create a ticket relation', operationId: 'createTicketRelation', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('related_ticket_id + relation_type'), responses: r201('TicketRelation') },
      },
      '/tickets/{id}/relations/{relId}': {
        delete: { tags: ['Tickets'], summary: 'Delete a ticket relation', operationId: 'deleteTicketRelation', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'relId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/tickets/{id}/time-logs': {
        get: { tags: ['Tickets'], summary: 'List time logs for a ticket', operationId: 'listTicketTimeLogs', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('TimeLog[]') },
        post: { tags: ['Tickets'], summary: 'Create a time log entry', operationId: 'createTicketTimeLog', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('minutes + work_date + description'), responses: r201('TimeLog') },
      },
      '/tickets/{id}/time-logs/{logId}': {
        put: { tags: ['Tickets'], summary: 'Update a time log entry', operationId: 'updateTicketTimeLog', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'logId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('minutes + work_date + description'), responses: r200('TimeLog') },
        delete: { tags: ['Tickets'], summary: 'Delete a time log entry', operationId: 'deleteTicketTimeLog', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'logId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/tickets/{id}/ai-triage': {
        get: { tags: ['Tickets'], summary: 'Get AI triage result for a ticket', operationId: 'getTicketAiTriage', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AiTriage') },
      },
      '/tickets/{id}/ai-summary': {
        post: { tags: ['Tickets'], summary: 'Generate AI summary for a ticket', operationId: 'generateTicketAiSummary', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AiSummary') },
      },
      '/tickets/{id}/merge': {
        post: { tags: ['Tickets'], summary: 'Merge a source ticket into this ticket', operationId: 'mergeTicket', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('source_ticket_id'), responses: r200('MergeResult') },
      },
      '/tickets/{id}/attachments': {
        get: { tags: ['Tickets'], summary: 'List ticket attachments', operationId: 'listTicketAttachments', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('TicketAttachment[]') },
        post: { tags: ['Tickets'], summary: 'Upload ticket attachment', operationId: 'uploadTicketAttachment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } } }, responses: r201('TicketAttachment') },
      },
      '/tickets/{ticketId}/attachments/{attachmentId}': {
        delete: { tags: ['Tickets'], summary: 'Delete ticket attachment', operationId: 'deleteTicketAttachment', security: [{ bearerAuth: [] }], parameters: [{ name: 'ticketId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'attachmentId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/tickets/{ticketId}/attachments/{attachmentId}/download': {
        get: { tags: ['Tickets'], summary: 'Download ticket attachment', operationId: 'downloadTicketAttachment', security: [{ bearerAuth: [] }], parameters: [{ name: 'ticketId', in: 'path', required: true, schema: { type: 'integer' } }, { name: 'attachmentId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200File('application/octet-stream') },
      },

      // ---- NOC Dashboard §12.2 ----
      '/noc/health': {
        get: { tags: ['NOC Dashboard'], summary: 'Network health rollup — device counts by status + active alert summary', operationId: 'nocHealth', security: [{ bearerAuth: [] }], responses: r200('NetworkHealth') },
      },
      '/noc/alarms': {
        get: { tags: ['NOC Dashboard'], summary: 'Active alarm counts grouped by severity', operationId: 'nocAlarms', security: [{ bearerAuth: [] }], responses: r200('AlarmCounts') },
      },
      '/noc/outages': {
        get: { tags: ['NOC Dashboard'], summary: 'Ongoing outages grouped by site', operationId: 'nocOutages', security: [{ bearerAuth: [] }], responses: r200('Outage[]') },
      },
      '/noc/ticket-queue': {
        get: { tags: ['NOC Dashboard'], summary: 'Open ticket queue ordered by priority', operationId: 'nocTicketQueue', security: [{ bearerAuth: [] }], responses: r200('Ticket[]') },
      },
      '/noc/events': {
        get: { tags: ['NOC Dashboard'], summary: 'Recent 50 events timeline (alerts, outages, tickets)', operationId: 'nocEvents', security: [{ bearerAuth: [] }], responses: r200('Event[]') },
      },
      '/noc/sla-compliance': {
        get: { tags: ['NOC Dashboard'], summary: 'SLA compliance percentage for the last 30 days', operationId: 'nocSlaCompliance', security: [{ bearerAuth: [] }], responses: r200('SlaCompliance') },
      },

      // ---- Work Orders §12.3 ----
      '/work-orders/stats': {
        get: { tags: ['Work Orders'], summary: 'Work order counts grouped by status', operationId: 'getWorkOrderStats', security: [{ bearerAuth: [] }], responses: r200('StatusCount[]') },
      },
      '/work-orders/assignable-users': {
        get: {
          tags: ['Work Orders'],
          summary: 'Active users authorized to be assigned work orders (holders of work_orders.update)',
          operationId: 'listAssignableWorkOrderUsers',
          security: [{ bearerAuth: [] }],
          parameters: [{ name: 'commissioning', in: 'query', schema: { type: 'boolean' }, description: 'When true, return only users with work_orders.view, work_orders.update, and speed_tests.create' }],
          responses: r200('UserSummary[]'),
        },
      },
      ...crudPaths('work-orders', 'Work Orders', 'WorkOrder'),
      // Override list to document ticket_id + service_order_id query filters
      '/work-orders': {
        get: {
          tags: ['Work Orders'], summary: 'List work-orders', operationId: 'listWorkOrders',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'ticket_id',         in: 'query', schema: { type: 'integer' }, description: 'Filter by linked ticket' },
            { name: 'service_order_id',  in: 'query', schema: { type: 'integer' }, description: 'Filter by linked service order' },
            { name: 'client_id',         in: 'query', schema: { type: 'integer' }, description: 'Filter by client' },
            { name: 'site_id',           in: 'query', schema: { type: 'integer' }, description: 'Filter by site' },
            { name: 'device_id',         in: 'query', schema: { type: 'integer' }, description: 'Filter by device' },
            { name: 'status',            in: 'query', schema: { type: 'string' }, description: 'Filter by status' },
            { name: 'assigned_to',       in: 'query', schema: { type: 'string' }, description: 'Filter by assignee: a user id, or "me" for the caller' },
            { name: 'open',              in: 'query', schema: { type: 'string', enum: ['true'] }, description: 'Only pending, assigned and in-progress orders' },
            { name: 'page',              in: 'query', schema: { type: 'integer', default: 1 } },
            { name: 'limit',             in: 'query', schema: { type: 'integer', default: 50 } },
          ],
          responses: r200('WorkOrder[]'),
        },
        post: { tags: ['Work Orders'], summary: 'Create a WorkOrder', operationId: 'createWorkOrder', security: [{ bearerAuth: [] }], requestBody: jsonBody('WorkOrder'), responses: r201('WorkOrder') },
      },
      '/work-orders/{id}/installation': { get: { tags: ['Work Orders'], summary: 'Where a new installation stands: signed documents, test line, speed test, the visit, and whether the caller may activate the service. Read-only', operationId: 'getWorkOrderInstallation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'The installation steps and their state; { applies: false } for any other visit' }, 404: { description: 'Work order not found' } } } },
      '/work-orders/{id}/test-window/start': { post: { tags: ['Work Orders'], summary: 'Open the install test window: temporarily enable the pending contract RADIUS account for on-site testing (bounded by install_test_window_minutes)', operationId: 'startTestWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...testWindowStartResponse(), 422: { description: 'The visit, contract, RADIUS line, legal gate, or bounded network state is not eligible' } } } },
      '/work-orders/{id}/test-window/end': { post: { tags: ['Work Orders'], summary: 'Close the install test window: disable the account again and disconnect the session', operationId: 'endTestWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: testWindowEndResponse() } },
      '/work-orders/{id}/test-window/complete': { post: { tags: ['Work Orders'], summary: 'Record the technician speed-test result and atomically switch the pending contract line off until permanent activation', operationId: 'completeTestWindow', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: commissioningMeasurementBody(), responses: { ...commissioningResultResponse(true), 422: { description: 'The installation visit or bounded test window is not eligible' } } } },
      '/work-orders/{id}/commissioning-test': { post: { tags: ['Work Orders'], summary: 'Record work-order-bound technician speed evidence for a pending static/dual line while connectivity remains offline', operationId: 'recordOfflineCommissioningTest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: commissioningMeasurementBody(), responses: { ...commissioningResultResponse(false), 422: { description: 'The assigned installation visit or contract type is not eligible' } } } },
      '/work-orders/{id}/commissioning-test/manual': { post: { tags: ['Work Orders'], summary: 'Record a PPPoE installation speed test typed in without the test line; it needs a reason and waits for a review', operationId: 'recordManualCommissioningTest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: manualCommissioningBody(), responses: { ...commissioningResultResponse(false), 422: { description: 'The installation visit is not eligible, or the test line is still on' } } } },
      '/speed-tests/manual-reviews': { get: { tags: ['Speed Tests'], summary: 'Installation speed tests typed in by hand that still need a review', operationId: 'listManualSpeedTestReviews', security: [{ bearerAuth: [] }], responses: { 200: { description: 'The manual results waiting for a decision, and the rejected ones whose measured test is not done yet' } } } },
      '/speed-tests/{id}/manual-review/approve': { post: { tags: ['Speed Tests'], summary: 'Approve a speed test typed in by hand; one approval settles it', operationId: 'approveManualSpeedTest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Approved' }, 404: { description: 'No manual speed test with this id' }, 422: { description: 'Already approved' } } } },
      '/speed-tests/{id}/manual-review/reject': { post: { tags: ['Speed Tests'], summary: 'Reject a speed test typed in by hand and open a work order for a measured test', operationId: 'rejectManualSpeedTest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Rejected; the work order was opened' }, 404: { description: 'No manual speed test with this id' }, 422: { description: 'Already reviewed' } } } },
      '/work-orders/{id}/restore': {
        post: { tags: ['Work Orders'], summary: 'Restore a soft-deleted work order', operationId: 'restoreWorkOrder', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('WorkOrder') },
      },
      '/notifications': {
        get: {
          tags: ['Notifications'],
          summary: 'List own notifications, newest first',
          operationId: 'listNotifications',
          security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'unread', in: 'query', schema: { type: 'boolean' }, description: 'Only unread when true' },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } },
          ],
          responses: r200('Notification[] (meta.unread = total unread count)'),
        },
      },
      '/notifications/unread-count': {
        get: { tags: ['Notifications'], summary: 'Unread notification count for the badge', operationId: 'getUnreadNotificationCount', security: [{ bearerAuth: [] }], responses: r200('{ count }') },
      },
      '/notifications/read-all': {
        post: { tags: ['Notifications'], summary: 'Mark all own notifications read', operationId: 'markAllNotificationsRead', security: [{ bearerAuth: [] }], responses: r200('{ updated }') },
      },
      '/notifications/{id}/read': {
        post: { tags: ['Notifications'], summary: 'Mark one own notification read', operationId: 'markNotificationRead', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('{ id, is_read }') },
      },
      '/work-orders/{id}/materials': {
        get: { tags: ['Work Orders'], summary: 'List materials used on a work order', operationId: 'listWorkOrderMaterials', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('WorkOrderMaterial[]') },
        post: { tags: ['Work Orders'], summary: 'Log material usage on a work order', operationId: 'createWorkOrderMaterial', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('item_name + quantity + unit + unit_cost + notes'), responses: r201('WorkOrderMaterial') },
      },
      '/work-orders/{id}/materials/{matId}': {
        delete: { tags: ['Work Orders'], summary: 'Remove a material log entry', operationId: 'deleteWorkOrderMaterial', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'matId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/work-orders/{id}/pickup-items': {
        get: { tags: ['Work Orders'], summary: 'Get the outstanding rented-equipment checklist for a pickup work order (Inventory Phase 3, migration 391)', operationId: 'getWorkOrderPickupItems', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeDevice[]') },
        post: { tags: ['Work Orders'], summary: 'Resolve one unit\'s pickup disposition (returned -> back in stock; rma -> no stock change)', operationId: 'completeWorkOrderPickupItem', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('inventorySerials_pickupDisposition'), responses: r200('CpeDevice') },
      },
      '/work-orders/{id}/attachments': {
        get: { tags: ['Work Orders'], summary: 'List work order attachments', operationId: 'listWorkOrderAttachments', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('WorkOrderAttachment[]') },
        post: { tags: ['Work Orders'], summary: 'Upload work order attachment (installation photo)', operationId: 'uploadWorkOrderAttachment', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } } }, responses: r201('WorkOrderAttachment') },
      },
      '/work-orders/{id}/attachments/{attachmentId}': {
        delete: { tags: ['Work Orders'], summary: 'Delete work order attachment', operationId: 'deleteWorkOrderAttachment', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'attachmentId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/work-orders/{id}/attachments/{attachmentId}/download': {
        get: { tags: ['Work Orders'], summary: 'Download work order attachment', operationId: 'downloadWorkOrderAttachment', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'attachmentId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200File('application/octet-stream') },
      },

      // ---- Technician Tracking §12.3 ----
      '/technician-tracking/breadcrumb': {
        post: { tags: ['Technician Tracking'], summary: 'Ingest a GPS breadcrumb (mobile client)', operationId: 'ingestGpsBreadcrumb', security: [{ bearerAuth: [] }], requestBody: jsonBody('latitude + longitude + accuracy_m + recorded_at'), responses: r201('Ok') },
      },
      '/technician-tracking/positions': {
        get: { tags: ['Technician Tracking'], summary: 'Get last-known GPS position for each technician', operationId: 'getTechnicianPositions', security: [{ bearerAuth: [] }], responses: r200('TechnicianPosition[]') },
      },
      '/technician-tracking/route-optimize': {
        post: { tags: ['Technician Tracking'], summary: 'Compute nearest-neighbor optimized route for a technician', operationId: 'optimizeTechnicianRoute', security: [{ bearerAuth: [] }], requestBody: jsonBody('technician_id + start_lat + start_lng'), responses: r200('OptimizedRoute') },
      },
      '/technician-tracking/{userId}/history': {
        get: { tags: ['Technician Tracking'], summary: 'Get GPS breadcrumb history for a technician', operationId: 'getTechnicianHistory', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }, limitParam()], responses: r200('GpsBreadcrumb[]') },
      },

      // ---- Topology Map §13 ----
      '/topology/map/network': {
        get: { tags: ['Topology Map'], summary: 'Network device graph with link utilization', operationId: 'getNetworkGraph', security: [{ bearerAuth: [] }], parameters: [{ name: 'layer', in: 'query', required: false, schema: { type: 'string', enum: ['l2', 'l3', 'physical'] } }], responses: r200('nodes + edges') },
      },
      '/topology/tree': { get: { tags: ['Topology'], summary: 'The network as a tree: one tree per main NAS with everything placed under it, and the equipment not placed yet. Subscriber CPEs and ONUs are not included', operationId: 'getNetworkTree', security: [{ bearerAuth: [] }], responses: r200('trees[], unplaced[], sites[]') } },
      '/topology/tree/parent': { put: { tags: ['Topology'], summary: 'Place equipment under a parent, or take it out of the tree with parent null. node and parent are a device id or "nas-<id>". Refuses a loop and a parent for a main NAS', operationId: 'setNetworkTreeParent', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['node'], properties: { node: { type: ['integer', 'string'] }, parent: { type: ['integer', 'string', 'null'] } } }, 'Placement'), responses: r200('id, parent_id') } },
      '/topology/tree/position': { put: { tags: ['Topology'], summary: 'Put equipment at a point of the map. node is a device id or "nas-<id>"', operationId: 'setNetworkTreePosition', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['node', 'latitude', 'longitude'], properties: { node: { type: ['integer', 'string'] }, latitude: { type: 'number' }, longitude: { type: 'number' } } }, 'Position'), responses: r200('id, latitude, longitude') } },
      '/topology/tree/main-nas/{id}': { put: { tags: ['Topology'], summary: 'Mark a NAS as the top of a network tree, or unmark it. An ISP with several networks marks several', operationId: 'setMainNas', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', required: ['main'], properties: { main: { type: 'boolean' } } }, 'main'), responses: r200('nas_id, device_id, is_main') } },
      '/topology/health': { get: { tags: ['Topology'], summary: 'Health of each piece of network equipment and of the line to its parent in the network tree: good, degraded, off or unknown, each with reasons (a code and the numbers behind it). Equipment that is not polled is unknown', operationId: 'getLinkHealth', security: [{ bearerAuth: [] }], responses: r200('checked_at, limits, nodes keyed by device id: { equipment: { state, reasons[] }, uplink: { state, reasons[] } | null }') } },
      '/topology/health/limits': {
        get: { tags: ['Topology'], summary: 'The limits past which a line or equipment counts as degraded, with the allowed range of each', operationId: 'getLinkHealthLimits', security: [{ bearerAuth: [] }], responses: r200('limits, ranges') },
        put: { tags: ['Topology'], summary: 'Change link health limits. Only the limits sent are changed', operationId: 'setLinkHealthLimits', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', properties: { airtime_pct: { type: 'number' }, capacity_pct: { type: 'number' }, snr_db: { type: 'number' }, ccq_pct: { type: 'number' }, optical_drop_db: { type: 'number' }, optical_floor_dbm: { type: 'number' }, errors_per_min: { type: 'number' }, cpu_pct: { type: 'number' }, memory_pct: { type: 'number' }, temperature_c: { type: 'number' }, battery_pct: { type: 'number' } } }, 'Limits'), responses: r200('limits') },
      },
      '/topology/health/devices/{id}/ports': { get: { tags: ['Topology'], summary: 'The ports the poller has seen on a device in the last day, with whether each is up and what it carries now, to choose the one facing its parent', operationId: 'listDeviceUplinkPorts', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('uplink_interface, uplink_capacity_mbps, ports[]') } },
      '/topology/health/devices/{id}/uplink': { put: { tags: ['Topology'], summary: 'Say which polled port of a device faces its parent in the tree, and what the line can carry', operationId: 'setDeviceUplink', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', properties: { uplink_interface: { type: ['string', 'null'] }, uplink_capacity_mbps: { type: ['integer', 'null'] } } }, 'Uplink'), responses: r200('id, uplink_interface, uplink_capacity_mbps') } },
      '/topology/map/links': { post: { tags: ['Topology'], summary: 'Draw a link between two points of the network map. a and b are node ids from GET /topology/map/network: a device id, or "nas-<id>" for a NAS router, which becomes a device the first time it is linked', operationId: 'createMapLink', security: [{ bearerAuth: [] }], requestBody: typedJsonBody({ type: 'object', required: ['a', 'b'], properties: { a: { type: ['integer', 'string'] }, b: { type: ['integer', 'string'] }, link_type: { type: 'string', enum: ['fiber', 'wireless', 'copper', 'virtual', 'other'] }, capacity_mbps: { type: ['integer', 'null'] } } }, 'Link'), responses: { 201: { description: 'The link' } } } },
      '/topology/map/links/{id}': { delete: { tags: ['Topology'], summary: 'Remove a link from the network map', operationId: 'removeMapLink', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('id, removed') } },
      '/topology/map/fabric': {
        get: { tags: ['Topology Map'], summary: 'Schematic network fabric: tier-laid-out nodes + per-node metrics, links, ongoing outages', operationId: 'getNetworkFabric', security: [{ bearerAuth: [] }], responses: r200('{ nodes (with tier + metrics), edges, incidents }') },
      },
      '/topology/map/customers': {
        get: { tags: ['Topology Map'], summary: 'Customer location pins with lat/lng', operationId: 'getCustomerLocations', security: [{ bearerAuth: [] }], responses: r200('Customer[]') },
      },
      '/topology/map/coverage': {
        get: { tags: ['Topology Map'], summary: 'Service area polygons and coverage zones', operationId: 'getCoverageData', security: [{ bearerAuth: [] }], responses: r200('service_areas + coverage_zones') },
      },
      '/topology/map/fiber-routes': {
        get: { tags: ['Topology Map'], summary: 'Fiber route polylines with segments', operationId: 'getFiberRoutes', security: [{ bearerAuth: [] }], responses: r200('FiberRoute[]') },
      },
      '/topology/map/infrastructure': {
        get: { tags: ['Topology Map'], summary: 'Infrastructure map pins — combined infrastructure + sites', operationId: 'getInfrastructurePins', security: [{ bearerAuth: [] }], responses: r200('infrastructure + sites') },
      },
      '/topology/map/dual-homed': {
        get: { tags: ['Topology Map'], summary: 'Devices with 2+ upstream links (dual-homed / redundant)', operationId: 'getDualHomedDevices', security: [{ bearerAuth: [] }], responses: r200('Device[]') },
      },
      '/topology/map/impact/{deviceId}': {
        get: { tags: ['Topology Map'], summary: 'Impact analysis — devices impacted by a device failure', operationId: 'getImpactAnalysis', security: [{ bearerAuth: [] }], parameters: [{ name: 'deviceId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('device + impacted[]') },
      },
      '/topology/map/cascade/{deviceId}': {
        get: { tags: ['Topology Map'], summary: 'Cascade chain — upstream failure chain for a device', operationId: 'getCascadeChain', security: [{ bearerAuth: [] }], parameters: [{ name: 'deviceId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('device + chain[]') },
      },
      '/topology/geofences': {
        get: { tags: ['Topology Map'], summary: 'List geofence zones', operationId: 'listGeofences', security: [{ bearerAuth: [] }], responses: r200('Geofence[]') },
        post: { tags: ['Topology Map'], summary: 'Create a geofence zone', operationId: 'createGeofence', security: [{ bearerAuth: [] }], requestBody: jsonBody('topologyMap_createGeofence'), responses: r201('Geofence') },
      },
      '/topology/geofences/{id}': {
        get: { tags: ['Topology Map'], summary: 'Get a geofence zone', operationId: 'getGeofence', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Geofence') },
        put: { tags: ['Topology Map'], summary: 'Update a geofence zone', operationId: 'updateGeofence', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('topologyMap_updateGeofence'), responses: r200('Geofence') },
        delete: { tags: ['Topology Map'], summary: 'Delete a geofence zone', operationId: 'deleteGeofence', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/topology/infrastructure': {
        get: { tags: ['Topology Map'], summary: 'List infrastructure map pins', operationId: 'listInfrastructure', security: [{ bearerAuth: [] }], responses: r200('InfrastructurePoint[]') },
        post: { tags: ['Topology Map'], summary: 'Create an infrastructure map pin', operationId: 'createInfrastructurePoint', security: [{ bearerAuth: [] }], requestBody: jsonBody('topologyMap_createInfrastructure'), responses: r201('InfrastructurePoint') },
      },
      '/topology/infrastructure/{id}': {
        get: { tags: ['Topology Map'], summary: 'Get an infrastructure map pin', operationId: 'getInfrastructurePoint', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('InfrastructurePoint') },
        put: { tags: ['Topology Map'], summary: 'Update an infrastructure map pin', operationId: 'updateInfrastructurePoint', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('topologyMap_updateInfrastructure'), responses: r200('InfrastructurePoint') },
        delete: { tags: ['Topology Map'], summary: 'Delete an infrastructure map pin', operationId: 'deleteInfrastructurePoint', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/topology/dependencies/{deviceId}': {
        get: { tags: ['Topology Map'], summary: 'Get dependency edges for a device (both parent and child)', operationId: 'getDependencyEdges', security: [{ bearerAuth: [] }], parameters: [{ name: 'deviceId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('DependencyEdge[]') },
      },
      '/topology/dependencies': {
        post: { tags: ['Topology Map'], summary: 'Create a device dependency edge', operationId: 'createDependencyEdge', security: [{ bearerAuth: [] }], requestBody: jsonBody('topologyMap_createDependencyEdge'), responses: r201('DependencyEdge') },
      },
      '/topology/dependencies/{id}': {
        delete: { tags: ['Topology Map'], summary: 'Delete a device dependency edge', operationId: 'deleteDependencyEdge', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- Inventory & Asset Management §14 ----
      ...crudPaths('vendors', 'Inventory & Asset Management', 'Vendor'),
      '/vendors/{id}/restore': { post: { tags: ['Inventory & Asset Management'], summary: 'Restore a soft-deleted vendor', operationId: 'restoreVendor', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Vendor') } },

      ...crudPaths('purchase-orders', 'Inventory & Asset Management', 'PurchaseOrder'),
      '/purchase-orders/{id}/items': {
        get: { tags: ['Inventory & Asset Management'], summary: 'List line items for a purchase order', operationId: 'listPurchaseOrderItems', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('PurchaseOrderItem[]') },
        post: { tags: ['Inventory & Asset Management'], summary: 'Add a line item to a purchase order', operationId: 'createPurchaseOrderItem', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('PurchaseOrderItem'), responses: r201('PurchaseOrderItem') },
      },
      '/purchase-orders/{id}/items/{itemId}': {
        put: { tags: ['Inventory & Asset Management'], summary: 'Update a purchase order line item', operationId: 'updatePurchaseOrderItem', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('PurchaseOrderItem'), responses: r200('PurchaseOrderItem') },
        delete: { tags: ['Inventory & Asset Management'], summary: 'Delete a purchase order line item', operationId: 'deletePurchaseOrderItem', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r204() },
      },
      '/purchase-orders/{id}/receive': { post: { tags: ['Inventory & Asset Management'], summary: 'Mark a purchase order as received and update stock', operationId: 'receivePurchaseOrder', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('received_date (optional)'), responses: r200('PurchaseOrder') } },

      '/assets/stats': { get: { tags: ['Inventory & Asset Management'], summary: 'Aggregate asset lifecycle stats (counts by status)', operationId: 'getAssetStats', security: [{ bearerAuth: [] }], responses: r200('AssetStats') } },
      '/assets/low-stock': { get: { tags: ['Inventory & Asset Management'], summary: 'List inventory items below reorder threshold', operationId: 'getLowStockItems', security: [{ bearerAuth: [] }], responses: r200('InventoryItem[]') } },
      '/assets/scan': { post: { tags: ['Inventory & Asset Management'], summary: 'Find an asset by its barcode, asset tag, serial number or printed label code', operationId: 'scanAsset', security: [{ bearerAuth: [] }], requestBody: jsonBody('barcode'), responses: r200('Asset') } },
      ...(() => {
        // Hand-added to the generic list: text search and the two filters.
        const paths = crudPaths('assets', 'Inventory & Asset Management', 'Asset');
        const list = paths['/assets'].get;
        return { ...paths, '/assets': { ...paths['/assets'], get: { ...list, summary: 'List assets (optional text search, category, status, holder); each row carries held_by_client_id/name, held_by_device_id/name and held_since', parameters: [
          { ...searchParam(), description: 'Part of a name, asset tag, serial number, barcode or model' },
          { name: 'category', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'lifecycle_status', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'held_by_client_id', in: 'query', required: false, schema: { type: 'integer' }, description: 'Only assets this client holds now' },
          ...list.parameters,
        ] } } };
      })(),
      '/assets/{id}/barcode': { get: { tags: ['Inventory & Asset Management'], summary: 'The code on an asset\'s label and a QR image of it (SVG)', operationId: 'getAssetBarcode', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BarcodeData') } },
      '/assets/{id}/depreciation': { get: { tags: ['Inventory & Asset Management'], summary: 'Calculate current book value and depreciation schedule', operationId: 'getAssetDepreciation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DepreciationData') } },
      '/assets/{id}/assign': { post: { tags: ['Inventory & Asset Management'], summary: 'Assign an asset to a client', operationId: 'assignAsset', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('client_id + notes'), responses: r201('AssetAssignment') } },
      '/assets/{id}/unassign': { post: { tags: ['Inventory & Asset Management'], summary: 'Return/unassign an asset from its current holder', operationId: 'unassignAsset', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('notes (optional)'), responses: r200('AssetAssignment') } },
      '/assets/{id}/dispose': { post: { tags: ['Inventory & Asset Management'], summary: 'Dispose of an asset (write-off)', operationId: 'disposeAsset', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('disposal_reason + disposal_notes'), responses: r200('Asset') } },
      '/assets/{id}/assignments': { get: { tags: ['Inventory & Asset Management'], summary: 'List assignment history for an asset', operationId: 'listAssetAssignments', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AssetAssignment[]') } },

      ...crudPaths('rma-requests', 'Inventory & Asset Management', 'RmaRequest'),
      '/rma-requests/{id}/ship': { post: { tags: ['Inventory & Asset Management'], summary: 'Mark RMA as shipped to vendor', operationId: 'shipRmaRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('tracking_number (optional)'), responses: r200('RmaRequest') } },
      '/rma-requests/{id}/receive': { post: { tags: ['Inventory & Asset Management'], summary: 'Mark RMA as received back from vendor', operationId: 'receiveRmaRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RmaRequest') } },
      '/rma-requests/{id}/close': { post: { tags: ['Inventory & Asset Management'], summary: 'Close an RMA request (resolved/cancelled/replaced)', operationId: 'closeRmaRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('status + replacement_asset_id + notes'), responses: r200('RmaRequest') } },

      // ---- ACS / CWMP (outside /api/v1) ----
      '/acs/cwmp': {
        servers: ROOT_SERVERS,
        post: { tags: ['CPE Management'], summary: 'CWMP/TR-069 ACS endpoint — CPE-to-server SOAP over HTTP (HTTP Basic auth)', operationId: 'acsCwmp', requestBody: { description: 'CWMP SOAP XML envelope', required: false, content: { 'text/xml': { schema: { type: 'string' } } } }, responses: r200('CWMP SOAP Response XML') },
      },

      // ---- §16 Regulatory Compliance ----
      '/regulatory-compliance/consent': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'List subscriber consents', operationId: 'listSubscriberConsents', security: [{ bearerAuth: [] }], responses: r200('Consent list') },
        post: { tags: ['Regulatory Compliance MX'], summary: 'Record subscriber consent', operationId: 'createSubscriberConsent', security: [{ bearerAuth: [] }], requestBody: jsonBody('regulatoryCompliance_createConsent'), responses: r201('Consent') },
      },
      '/regulatory-compliance/consent/client/{clientId}': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'Get consents for a client', operationId: 'getClientConsents', security: [{ bearerAuth: [] }], parameters: [{ name: 'clientId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('Consent list') },
      },
      '/regulatory-compliance/consent/{id}/withdraw': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Withdraw consent', operationId: 'withdrawConsent', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/dsar-requests': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'List DSAR requests', operationId: 'listDsarRequests', security: [{ bearerAuth: [] }], responses: r200('DSAR list') },
        post: { tags: ['Regulatory Compliance MX'], summary: 'Create DSAR request', operationId: 'createDsarRequest', security: [{ bearerAuth: [] }], requestBody: jsonBody('regulatoryCompliance_createDsarRequest'), responses: r201('DSAR request') },
      },
      '/regulatory-compliance/dsar-requests/{id}': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'Get DSAR request', operationId: 'getDsarRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('DSAR request') },
      },
      '/regulatory-compliance/dsar-requests/{id}/fulfill': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Fulfill DSAR request', operationId: 'fulfillDsarRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/dsar-requests/{id}/reject': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Reject DSAR request', operationId: 'rejectDsarRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/dsar-requests/{id}/legal-hold': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Set legal hold on DSAR request', description: 'Also places an open-ended preservation hold on the client\'s connection, accounting, usage and CGNAT data, which retention then keeps (REG-06).', operationId: 'legalHoldDsarRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/dsar-requests/{id}/release-legal-hold': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Release a DSAR legal hold', description: 'Releases the request\'s preservation holds and returns it to in_review.', operationId: 'releaseDsarLegalHold', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } } }, 'Reviewed hold-release reason'), responses: r200('Updated') },
      },
      '/regulatory-compliance/dsar-requests/{id}/preservation-holds': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'List a DSAR request\'s preservation holds', operationId: 'listDsarPreservationHolds', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Preservation holds') },
      },
      '/regulatory-compliance/identity-verification': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'List identity verifications', operationId: 'listIdentityVerifications', security: [{ bearerAuth: [] }], responses: r200('Verification list') },
        post: { tags: ['Regulatory Compliance MX'], summary: 'Create identity verification record', operationId: 'createIdentityVerification', security: [{ bearerAuth: [] }], requestBody: jsonBody('regulatoryCompliance_createIdVerif'), responses: r201('Verification') },
      },
      '/regulatory-compliance/identity-verification/{id}': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'Get identity verification', operationId: 'getIdentityVerification', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Verification') },
      },
      '/regulatory-compliance/identity-verification/{id}/verify': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Mark identity verified', operationId: 'verifyIdentity', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/identity-verification/{id}/reject': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Reject identity verification', operationId: 'rejectIdentityVerification', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/gov-data-requests': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'List government data requests', description: 'Tenant-scoped; validated page/limit/status/request_type filters.', operationId: 'listGovDataRequests', security: [{ bearerAuth: [] }], responses: r200('Gov data request list') },
        post: { tags: ['Regulatory Compliance MX'], summary: 'Register a government data request for legal review', description: 'Interactive manage permission. ip_traceability requires a globally routable public IPv4, exact UTC instant, and either no port/protocol for direct assignment or both port and TCP/UDP protocol for CGNAT. Starts pending_legal_review and does not authorize lookup.', operationId: 'createGovDataRequest', security: [{ bearerAuth: [] }], requestBody: jsonBody('Validated authority_name, authority_ref, legal_basis, request_type, requested_at, due_date, and exact IP-attribution scope where applicable'), responses: r201('Gov data request') },
      },
      '/regulatory-compliance/gov-data-requests/{id}': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'Get government data request', operationId: 'getGovDataRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Gov data request') },
      },
      '/regulatory-compliance/gov-data-requests/{id}/fulfill': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Fulfill a processing government data request', operationId: 'fulfillGovDataRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/gov-data-requests/{id}/reject': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Reject a nonterminal government data request', operationId: 'rejectGovDataRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } } }, 'Attributable rejection reason'), responses: r200('Updated') },
      },
      '/regulatory-compliance/gov-data-requests/{id}/process': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Approve legal review and enter processing', description: 'Interactive manage permission. Validates official reference, legal basis, tenant subject ownership, and exact IP scope before authorization.', operationId: 'processGovDataRequest', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/regulatory-compliance/gov-data-requests/{id}/preservation-holds': {
        get: { tags: ['Regulatory Compliance MX'], summary: 'List a government request\'s preservation holds', operationId: 'listGovDataRequestPreservationHolds', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Preservation holds') },
        post: { tags: ['Regulatory Compliance MX'], summary: 'Place a preservation hold for a government request', description: 'Interactive manage permission, while the request is received, pending legal review or processing (including after an ambiguous or unavailable lookup). Keeps every matching connection log, accounting event, daily usage row and CGNAT binding out of the retention purge until released. Subject and UTC range default to the request\'s client, contract, IP address and date_from..date_to, else its observed instant.', operationId: 'createGovDataRequestPreservationHold', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', additionalProperties: false, properties: { client_id: { type: 'integer', minimum: 1 }, contract_id: { type: 'integer', minimum: 1 }, username: { type: 'string', maxLength: 253 }, ip_address: { type: 'string', maxLength: 45 }, held_from: { type: 'string', format: 'date-time' }, held_to: { type: 'string', format: 'date-time' }, reason: { type: 'string', maxLength: 500 } } }, 'Optional subject, UTC range and reason'), responses: r201('Preservation hold') },
      },
      '/regulatory-compliance/preservation-holds/{id}/release': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Release a preservation hold', description: 'Requires the manage permission of the hold\'s case. Held rows resume their original retention clock.', operationId: 'releasePreservationHold', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } } }, 'Reviewed hold-release reason'), responses: r200('Released hold') },
      },
      '/regulatory-compliance/gov-data-requests/{id}/release-evidence-hold': {
        put: { tags: ['Regulatory Compliance MX'], summary: 'Release preserved attribution evidence after terminal-case review', description: 'Interactive manage permission. Does not happen automatically on fulfillment/rejection; released evidence resumes its original retention clock.', operationId: 'releaseGovDataRequestEvidenceHold', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', additionalProperties: false, required: ['reason'], properties: { reason: { type: 'string', minLength: 1, maxLength: 500 } } }, 'Reviewed hold-release reason'), responses: r200('Updated') },
      },
      // Audit export + report access logs
      '/audit-logs/verify': {
        get: {
          tags: ['Audit Logs'],
          summary: 'Verify the audit log hash chain',
          description: 'Recomputes the hash chain of the organization (or, with scope=install, the install-wide events) and lists rows changed, removed or reordered since they were written.',
          operationId: 'verifyAuditLogChain',
          security: [{ bearerAuth: [] }],
          parameters: [auditScopeParam()],
          responses: {
            200: { description: 'Chain verification', content: { 'application/json': { schema: { type: 'object', required: ['data'], properties: { data: {
              type: 'object', additionalProperties: false,
              required: ['intact', 'checked', 'last_seq', 'unchained', 'problems'],
              properties: {
                intact: { type: 'boolean' },
                checked: { type: 'integer' },
                last_seq: { type: 'integer' },
                unchained: { type: 'integer', description: 'Rows written before the chain existed' },
                problems: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'chain_seq', 'problem'], properties: {
                  id: { type: ['integer', 'null'] }, chain_seq: { type: 'integer' }, problem: { type: 'string' },
                } } },
              },
            } } } } } },
            403: { description: 'scope=install without the install operator' },
          },
        },
      },
      '/audit-logs/actions': {
        get: {
          tags: ['Audit Logs'],
          summary: 'The audit actions that occur in a scope, with their category',
          description: 'For the audit page filter. Every action written in the organization (or, with scope=install, the install-wide events) with its count and category (src/utils/auditActions.js); an uncatalogued action is in the other category.',
          operationId: 'listAuditLogActions',
          security: [{ bearerAuth: [] }],
          parameters: [auditScopeParam()],
          responses: {
            200: { description: 'Actions in the scope', content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['data', 'categories'], properties: {
              data: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['action', 'category', 'count', 'last_at'], properties: {
                action: { type: 'string' },
                category: { type: 'string', enum: AUDIT_ACTION_CATEGORIES },
                count: { type: 'integer' },
                last_at: { type: ['string', 'null'], format: 'date-time' },
              } } },
              categories: { type: 'array', items: { type: 'string', enum: AUDIT_ACTION_CATEGORIES } },
            } } } } },
            403: { description: 'scope=install without the install operator' },
          },
        },
      },
      '/audit-logs/export': {
        get: { tags: ['Audit Logs'], summary: 'Export audit logs for regulatory inspection', operationId: 'exportAuditLogs', security: [{ bearerAuth: [] }], responses: r200('Audit export') },
      },
      '/audit-logs/report-access-logs': {
        get: { tags: ['Audit Logs'], summary: 'List report access logs', operationId: 'listReportAccessLogs', security: [{ bearerAuth: [] }], responses: r200('Report access log list') },
      },
      '/dsar/requests': {
        get: { tags: ['DSAR'], summary: 'List DSAR requests (convenience)', operationId: 'listDsarRequestsConvenience', security: [{ bearerAuth: [] }], responses: r200('DSAR list') },
      },
      // ---- Numbering Management ----
      ...crudPaths('numbering-management/phone-numbers', 'Numbering Management', 'PhoneNumberInventory'),
      ...crudPaths('numbering-management/portability', 'Numbering Management', 'NumberPortabilityRecord', {}, { omit: ['delete'] }),
      ...crudPaths('numbering-management/numbering-blocks', 'Numbering Management', 'NumberingBlock', {}, { omit: ['delete'] }),
      '/numbering-management/portability/{id}/complete': {
        put: { tags: ['Numbering Management'], summary: 'Mark number portability complete', operationId: 'completePortability', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      // ---- Universal Service ----
      ...crudPaths('universal-service/uso-obligations', 'Universal Service', 'UsoObligation', {}, { omit: ['delete'] }),
      ...crudPaths('universal-service/rural-coverage', 'Universal Service', 'RuralCoverageReport', {}, { omit: ['delete'] }),
      '/universal-service/uso-obligations/{id}/report': {
        put: { tags: ['Universal Service'], summary: 'Mark USO obligation as reported', operationId: 'reportUsoObligation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Updated') },
      },
      '/universal-service/rural-coverage/summary': {
        get: { tags: ['Universal Service'], summary: 'Get rural coverage aggregate summary', operationId: 'getRuralCoverageSummary', security: [{ bearerAuth: [] }], responses: r200('Summary') },
      },
      // ---- Consumer Protection MX ----
      ...crudPaths('consumer-protection/service-modifications', 'Consumer Protection MX', 'ServiceModificationNotice', {}, { omit: ['delete'] }),
      ...crudPaths('consumer-protection/contract-templates-mx', 'Consumer Protection MX', 'ContractTemplateMx'),
      '/consumer-protection/contract-environment': {
        get: {
          tags: ['Consumer Protection MX'],
          summary: "Get the org's MX contract lane (sandbox|production), independent from PAC/CFDI",
          operationId: 'getMxContractEnvironment',
          security: [{ bearerAuth: [] }],
          responses: mxContractEnvironmentResponse(false),
        },
        put: {
          tags: ['Consumer Protection MX'],
          summary: 'Transactionally switch the MX contract lane after target-source preflight and in-flight safety checks',
          operationId: 'setMxContractEnvironment',
          security: [{ bearerAuth: [] }],
          requestBody: typedJsonBody({
            type: 'object',
            required: ['contract_environment'],
            additionalProperties: false,
            properties: {
              contract_environment: { type: 'string', enum: ['sandbox', 'production'] },
            },
          }, 'Target MX adhesion-contract environment'),
          responses: mxContractEnvironmentResponse(true),
        },
      },
      '/consumer-protection/service-modifications/{id}/send': {
        put: { tags: ['Consumer Protection MX'], summary: 'Deliver a service modification notice (email/SMS to its client), or record an outside delivery with delivery_evidence', description: 'Delivered through the message outbox and marked sent only when delivery succeeds. 202 when the provider could not take it yet: the notice stays pending and the outbox marks it sent when a retry delivers it. 502 when delivery failed for good (the notice stays pending; see /message-outbox). Broadcast, postal, portal and all-channel notices require delivery_evidence. Refused when the effective date leaves less than notice_required_days.', operationId: 'sendServiceModificationNotice', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('Updated'), 202: { description: 'Queued for retry; the notice stays pending' } } },
      },
      // ---- Data Residency ----
      '/data-residency': {
        get: { tags: ['Data Residency'], summary: 'Get data residency configuration', operationId: 'getDataResidencyConfig', security: [{ bearerAuth: [] }], responses: r200('Config') },
        post: { tags: ['Data Residency'], summary: 'Create data residency configuration', operationId: 'createDataResidencyConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('dataResidency_createConfig'), responses: r201('Config') },
        put: { tags: ['Data Residency'], summary: 'Update data residency configuration', operationId: 'updateDataResidencyConfig', security: [{ bearerAuth: [] }], requestBody: jsonBody('dataResidency_updateConfig'), responses: r200('Config') },
      },
      '/data-residency/check': {
        post: { tags: ['Data Residency'], summary: 'Run compliance check for data residency', operationId: 'checkDataResidencyCompliance', security: [{ bearerAuth: [] }], responses: r200('Check result') },
      },

      // ---- §17 Security Admin ----
      '/security-admin/webauthn': {
        get: { tags: ['Security'], summary: 'List WebAuthn credentials for current user', operationId: 'listWebAuthnCredentials', security: [{ bearerAuth: [] }], responses: r200('WebAuthnCredential[]') },
        post: { tags: ['Security'], summary: 'Register a WebAuthn credential (not implemented; always 501)', description: 'WebAuthn has no registration challenge or sign-in ceremony yet, so registration is refused with 501 NOT_IMPLEMENTED. Use TOTP.', operationId: 'createWebAuthnCredential', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_createWebAuthn'), responses: { 501: { description: 'WebAuthn is not implemented' } } },
      },
      '/security-admin/webauthn/{id}': {
        delete: { tags: ['Security'], summary: 'Revoke a WebAuthn credential', operationId: 'deleteWebAuthnCredential', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Success') },
      },
      '/security-admin/admin-ip-allowlist': {
        get: { tags: ['Security'], summary: 'List admin IP allowlist entries', operationId: 'listAdminIpAllowlist', security: [{ bearerAuth: [] }], responses: r200('AdminIpAllowlist[]') },
        post: { tags: ['Security'], summary: 'Add admin IP allowlist entry', operationId: 'createAdminIpAllowlist', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_createAdminIpAllowlist'), responses: r201('AdminIpAllowlist') },
      },
      '/security-admin/admin-ip-allowlist/status': {
        get: { tags: ['Security'], summary: 'Get admin IP allowlist setup and activation status', operationId: 'getAdminIpAllowlistStatus', security: [{ bearerAuth: [] }], responses: r200('AdminIpAllowlistStatus') },
      },
      '/security-admin/admin-ip-allowlist/{id}': {
        put: { tags: ['Security'], summary: 'Update admin IP allowlist entry', operationId: 'updateAdminIpAllowlist', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('AdminIpAllowlist'), responses: r200('Success') },
        delete: { tags: ['Security'], summary: 'Delete admin IP allowlist entry', operationId: 'deleteAdminIpAllowlist', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Success') },
      },
      '/security-admin/login-ip-blocks': {
        get: {
          tags: ['Security'],
          summary: 'List the IPs blocked at sign-in, active first',
          description: 'Install-wide (migration 013): login_ip_blocks.view and the install operator. A block refuses staff /auth/login, /auth/login/2fa and portal /portal/auth/login with 429 LOGIN_IP_BLOCKED.',
          operationId: 'listLoginIpBlocks',
          security: [{ bearerAuth: [] }],
          parameters: [pageParam(), { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 200 } }, { name: 'active', in: 'query', required: false, schema: { type: 'string', enum: ['true', 'false'] } }],
          responses: {
            200: { description: 'Blocked IPs', content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['data', 'pagination', 'settings', 'your_ip'], properties: {
              data: { type: 'array', items: LOGIN_IP_BLOCK_SCHEMA },
              pagination: { type: 'object', additionalProperties: false, required: ['page', 'limit', 'total', 'pages'], properties: { page: { type: 'integer' }, limit: { type: 'integer' }, total: { type: 'integer' }, pages: { type: 'integer' } } },
              settings: { type: 'object', additionalProperties: false, required: ['enabled', 'threshold', 'window_minutes', 'hours'], properties: { enabled: { type: 'boolean' }, threshold: { type: ['integer', 'null'] }, window_minutes: { type: ['integer', 'null'] }, hours: { type: ['integer', 'null'] } } },
              your_ip: { type: ['string', 'null'] },
            } } } } },
            403: { description: 'Not the install operator, or no permission' },
          },
        },
        post: {
          tags: ['Security'],
          summary: 'Block an IP at sign-in by hand',
          description: 'login_ip_blocks.manage and the install operator. hours omitted or null blocks until lifted. Private, loopback and CGNAT addresses, and your own IP, are refused (422); an IP already blocked is 409 ALREADY_BLOCKED.',
          operationId: 'createLoginIpBlock',
          security: [{ bearerAuth: [] }],
          requestBody: typedJsonBody({ type: 'object', additionalProperties: false, required: ['ip'], properties: { ip: { type: 'string', maxLength: 45 }, hours: { type: ['integer', 'null'], minimum: 1, maximum: 8760 }, note: { type: 'string', maxLength: 255 } } }, 'The IP to block'),
          responses: {
            201: { description: 'Blocked', content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['data'], properties: { data: LOGIN_IP_BLOCK_SCHEMA } } } } },
            403: { description: 'Not the install operator, or no permission' },
            409: { description: 'Already blocked' },
            422: { description: 'Not an IP, a private address, or your own IP' },
          },
        },
      },
      '/security-admin/login-ip-blocks/{id}/lift': {
        post: {
          tags: ['Security'],
          summary: 'Lift a sign-in IP block now',
          operationId: 'liftLoginIpBlock',
          security: [{ bearerAuth: [] }],
          parameters: [idParam()],
          responses: {
            200: { description: 'The block (lifted: false when it was already lifted)', content: { 'application/json': { schema: { type: 'object', additionalProperties: false, required: ['data', 'lifted'], properties: { data: LOGIN_IP_BLOCK_SCHEMA, lifted: { type: 'boolean' } } } } } },
            403: { description: 'Not the install operator, or no permission' },
            404: { description: 'No such block' },
          },
        },
      },
      '/security-admin/password-policy': {
        get: { tags: ['Security'], summary: 'Get the password policy in force (configured: false means the built-in defaults)', operationId: 'getPasswordPolicy', security: [{ bearerAuth: [] }], responses: r200('PasswordPolicy') },
        put: { tags: ['Security'], summary: 'Update org password policy; only the fields sent change', description: 'Enforced on register, password change and reset, administrator-set passwords, sign-in lockout, password history and rotation.', operationId: 'updatePasswordPolicy', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_updatePasswordPolicy'), responses: r200('PasswordPolicy') },
      },
      '/security-admin/api-key-rate-limits': {
        get: { tags: ['Security'], summary: 'List API key rate limits', operationId: 'listApiKeyRateLimits', security: [{ bearerAuth: [] }], responses: r200('ApiKeyRateLimit[]') },
      },
      '/security-admin/api-key-rate-limits/{tokenId}': {
        put: { tags: ['Security'], summary: 'Set rate limit for an API token', operationId: 'setApiKeyRateLimit', security: [{ bearerAuth: [] }], parameters: [{ name: 'tokenId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('ApiKeyRateLimit'), responses: r200('Success') },
      },

      // ---- §17 Network Security ----
      '/network-security/firewall-rules': {
        get: { tags: ['Security'], summary: 'List firewall rules', operationId: 'listFirewallRules', security: [{ bearerAuth: [] }], responses: r200('FirewallRule[]') },
        post: { tags: ['Security'], summary: 'Create firewall rule', operationId: 'createFirewallRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_createFirewallRule'), responses: r201('FirewallRule') },
      },
      '/network-security/firewall-rules/{id}': {
        put: { tags: ['Security'], summary: 'Update firewall rule', operationId: 'updateFirewallRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('FirewallRule'), responses: r200('Success') },
        delete: { tags: ['Security'], summary: 'Delete firewall rule', operationId: 'deleteFirewallRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Success') },
      },
      '/network-security/ddos-protection': {
        get: { tags: ['Security'], summary: 'List DDoS protection rules', operationId: 'listDdosProtectionRules', security: [{ bearerAuth: [] }], responses: r200('DdosProtectionRule[]') },
        post: { tags: ['Security'], summary: 'Create DDoS protection rule', operationId: 'createDdosProtectionRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_createDdosRule'), responses: r201('DdosProtectionRule') },
      },
      '/network-security/ddos-protection/{id}': {
        put: { tags: ['Security'], summary: 'Update DDoS protection rule', operationId: 'updateDdosProtectionRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('DdosProtectionRule'), responses: r200('Success') },
        delete: { tags: ['Security'], summary: 'Delete DDoS protection rule', operationId: 'deleteDdosProtectionRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Success') },
      },
      '/network-security/ddos-protection/{id}/activate': {
        post: { tags: ['Security'], summary: 'Activate DDoS protection rule', operationId: 'activateDdosProtectionRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Activated') },
      },
      '/network-security/ddos-protection/{id}/deactivate': {
        post: { tags: ['Security'], summary: 'Deactivate DDoS protection rule', operationId: 'deactivateDdosProtectionRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Deactivated') },
      },
      '/network-security/blackhole-routes': {
        get: { tags: ['Security'], summary: 'List blackhole routes', operationId: 'listBlackholeRoutes', security: [{ bearerAuth: [] }], responses: r200('BlackholeRoute[]') },
        post: { tags: ['Security'], summary: 'Create/trigger blackhole route', operationId: 'createBlackholeRoute', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_createBlackholeRoute'), responses: r201('BlackholeRoute') },
      },
      '/network-security/blackhole-routes/{id}': {
        delete: { tags: ['Security'], summary: 'Delete blackhole route', operationId: 'deleteBlackholeRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Success') },
      },
      '/network-security/blackhole-routes/{id}/release': {
        post: { tags: ['Security'], summary: 'Release/deactivate blackhole route', operationId: 'releaseBlackholeRoute', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Released') },
      },
      '/network-security/dns-blocklists': {
        get: { tags: ['Security'], summary: 'List DNS blocklist entries', operationId: 'listDnsBlocklists', security: [{ bearerAuth: [] }], responses: r200('DnsBlocklist[]') },
        post: { tags: ['Security'], summary: 'Add DNS blocklist entry', operationId: 'createDnsBlocklist', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_createDnsBlocklist'), responses: r201('DnsBlocklist') },
      },
      '/network-security/dns-blocklists/{id}': {
        put: { tags: ['Security'], summary: 'Update DNS blocklist entry', operationId: 'updateDnsBlocklist', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('DnsBlocklist'), responses: r200('Success') },
        delete: { tags: ['Security'], summary: 'Delete DNS blocklist entry', operationId: 'deleteDnsBlocklist', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Success') },
      },
      '/network-security/cpe-security-scans': {
        get: { tags: ['Security'], summary: 'List CPE security scans', operationId: 'listCpeSecurityScans', security: [{ bearerAuth: [] }], responses: r200('CpeSecurityScan[]') },
        post: { tags: ['Security'], summary: 'Trigger CPE security scan (not implemented: refused with 501, nothing is recorded)', operationId: 'triggerCpeSecurityScan', security: [{ bearerAuth: [] }], requestBody: jsonBody('security_triggerCpeScan'), responses: { 501: { description: 'CPE_SCAN_NOT_IMPLEMENTED' } } },
      },
      '/network-security/cpe-security-scans/{id}': {
        get: { tags: ['Security'], summary: 'Get CPE security scan details', operationId: 'getCpeSecurityScan', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('CpeSecurityScan') },
      },

      // ---- §17 Data Security ----
      '/data-security/encryption-keys': {
        get: { tags: ['Security'], summary: 'List encryption key metadata', operationId: 'listEncryptionKeys', security: [{ bearerAuth: [] }], responses: r200('EncryptionKeyMetadata[]') },
        post: { tags: ['Security'], summary: 'Register encryption key metadata', operationId: 'createEncryptionKey', security: [{ bearerAuth: [] }], requestBody: jsonBody('EncryptionKeyMetadata'), responses: r201('EncryptionKeyMetadata') },
      },
      '/data-security/encryption-keys/{id}': {
        put: { tags: ['Security'], summary: 'Update encryption key metadata (supports rotate action)', operationId: 'updateEncryptionKey', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('EncryptionKeyMetadata'), responses: r200('Success') },
      },
      '/data-security/data-masking': {
        get: { tags: ['Security'], summary: 'List data masking rules', operationId: 'listDataMaskingRules', security: [{ bearerAuth: [] }], responses: r200('DataMaskingRule[]') },
        put: { tags: ['Security'], summary: 'Upsert data masking rule', operationId: 'upsertDataMaskingRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('DataMaskingRule'), responses: r200('Success') },
      },
      '/data-security/secure-deletion-log': {
        get: { tags: ['Security'], summary: 'List secure deletion log', operationId: 'listSecureDeletionLog', security: [{ bearerAuth: [] }], responses: r200('SecureDeletionLog[]') },
      },
      '/data-security/secure-deletion': {
        post: { tags: ['Security'], summary: 'Run secure deletion of expired retention data', operationId: 'runSecureDeletion', security: [{ bearerAuth: [] }], responses: r200('Deletion stats') },
      },
      '/data-security/tls-config': {
        get: { tags: ['Security'], summary: 'Get TLS configuration documentation', operationId: 'getTlsConfig', security: [{ bearerAuth: [] }], responses: r200('TLS config docs') },
      },

      // ---- §17 Webhook Security ----
      '/webhook-security/verify-signing': {
        get: { tags: ['Security'], summary: 'Get webhook signing verification docs and status', operationId: 'getWebhookSigningInfo', security: [{ bearerAuth: [] }], responses: r200('Signing info') },
      },
      '/webhook-security/verify-signature': {
        post: { tags: ['Security'], summary: 'Verify a webhook signature', operationId: 'verifyWebhookSignature', security: [{ bearerAuth: [] }], requestBody: jsonBody('signature + secret + payload'), responses: r200('{ valid: boolean }') },
      },
      '/webhook-security/delivery-logs': {
        get: { tags: ['Security'], summary: 'List webhook delivery logs for org', operationId: 'listWebhookDeliveryLogs', security: [{ bearerAuth: [] }], responses: r200('WebhookDelivery[]') },
      },

      // ---- §18.1 Workflow Automation ----
      '/automation-rules': {
        get: { tags: ['Automation'], summary: 'List automation rules', operationId: 'listAutomationRules', security: [{ bearerAuth: [] }], responses: r200('AutomationRule[]') },
        post: { tags: ['Automation'], summary: 'Create automation rule', description: 'The rule runs on every business event named by trigger_event (and through /execute). action_type is create_ticket (action_config: subject, description, priority, category), suspend_contract, or send_notification (action_config: channel email|sms, subject, message, message_class); {{field.path}} placeholders are filled from the event. The client, contract and invoice come from the event payload and must belong to the organization.', operationId: 'createAutomationRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('AutomationRule'), responses: { ...r201('AutomationRule'), 422: errorResponse('Unknown action_type or invalid action_config') } },
      },
      '/automation-rules/{id}': {
        get: { tags: ['Automation'], summary: 'Get automation rule', operationId: 'getAutomationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AutomationRule') },
        put: { tags: ['Automation'], summary: 'Update automation rule', operationId: 'updateAutomationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('AutomationRule'), responses: { ...r200('AutomationRule'), 422: errorResponse('Unknown action_type or invalid action_config') } },
        delete: { tags: ['Automation'], summary: 'Delete automation rule', operationId: 'deleteAutomationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/automation-rules/{id}/execute': {
        post: { tags: ['Automation'], summary: 'Manually trigger an automation rule', operationId: 'executeAutomationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('payload'), responses: r200('ExecutionResult') },
      },
      '/automation-rules/{id}/executions': {
        get: { tags: ['Automation'], summary: 'List executions for an automation rule', operationId: 'listAutomationRuleExecutions', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AutomationRuleExecution[]') },
      },

      '/batch-jobs': {
        get: { tags: ['Automation'], summary: 'List batch jobs', operationId: 'listBatchJobs', security: [{ bearerAuth: [] }], responses: r200('BatchJob[]') },
        post: { tags: ['Automation'], summary: 'Queue a batch subscriber job', description: 'Resolves and persists the targets (at most 10,000; more is refused) and answers 202 with the pending job, which runs in the background and resumes after a restart. An item interrupted mid-operation is recorded as a failure to check by hand, never run twice. Operations: suspend, unsuspend, change_plan (operation_params.plan_id), send_email (subject, message) and send_sms (message), which queue one outbox message per contract\'s client ({{client.name}} is filled; message_class transactional or marketing; a client without an address or whose preferences block it is a skipped item). rate_limit, send_notification, apply_tag and remove_tag are 501.', operationId: 'createBatchJob', security: [{ bearerAuth: [] }], requestBody: jsonBody('BatchJob'), responses: { ...r202('Queued batch job'), 501: errorResponse('Operation not implemented (BATCH_OPERATION_NOT_IMPLEMENTED)') } },
      },
      '/batch-jobs/{id}': {
        get: { tags: ['Automation'], summary: 'Get batch job', operationId: 'getBatchJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BatchJob') },
      },
      '/batch-jobs/{id}/items': {
        get: { tags: ['Automation'], summary: 'List batch job items', operationId: 'listBatchJobItems', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BatchJobItem[]') },
      },
      '/batch-jobs/{id}/cancel': {
        post: { tags: ['Automation'], summary: 'Cancel a running batch job', operationId: 'cancelBatchJob', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BatchJob') },
      },

      '/provisioning-pipelines': {
        get: { tags: ['Automation'], summary: 'List provisioning pipeline runs', operationId: 'listProvisioningPipelines', security: [{ bearerAuth: [] }], responses: r200('ProvisioningPipeline[]') },
        post: { tags: ['Automation'], summary: 'Trigger a provisioning pipeline run', description: 'Stages: assign_ip keeps the contract\'s active address or takes the next free one from ip_pool_id (skipped without either); configure_device and send_notification are not implemented and are recorded skipped; activate_contract stops the run and points to the guided activation flow.', operationId: 'createProvisioningPipeline', security: [{ bearerAuth: [] }], requestBody: jsonBody('name + contract_id + client_id + ip_pool_id'), responses: r201('ProvisioningPipeline') },
      },
      '/provisioning-pipelines/{id}': {
        get: { tags: ['Automation'], summary: 'Get provisioning pipeline with stage details', operationId: 'getProvisioningPipeline', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ProvisioningPipeline') },
      },

      '/remediation-rules': {
        get: { tags: ['Automation'], summary: 'List auto-remediation rules', operationId: 'listRemediationRules', security: [{ bearerAuth: [] }], responses: r200('RemediationRule[]') },
        post: { tags: ['Automation'], summary: 'Create auto-remediation rule', operationId: 'createRemediationRule', security: [{ bearerAuth: [] }], requestBody: jsonBody('RemediationRule'), responses: r201('RemediationRule') },
      },
      '/remediation-rules/{id}': {
        get: { tags: ['Automation'], summary: 'Get remediation rule', operationId: 'getRemediationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RemediationRule') },
        put: { tags: ['Automation'], summary: 'Update remediation rule', operationId: 'updateRemediationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('RemediationRule'), responses: r200('RemediationRule') },
        delete: { tags: ['Automation'], summary: 'Delete remediation rule', operationId: 'deleteRemediationRule', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/remediation-rules/{id}/executions': {
        get: { tags: ['Automation'], summary: 'List executions for a remediation rule', operationId: 'listRemediationExecutions', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RemediationExecution[]') },
      },
      '/remediation-rules/evaluate': {
        post: { tags: ['Automation'], summary: 'Run remediation rule evaluation now', operationId: 'evaluateRemediationRules', security: [{ bearerAuth: [] }], responses: r200('EvaluationResult') },
      },

      // ---- §18.2 Scripting Engine ----
      '/automation-scripts': {
        get: { tags: ['Scripting'], summary: 'List automation scripts (org + shared)', operationId: 'listAutomationScripts', security: [{ bearerAuth: [] }], responses: r200('AutomationScript[]') },
        post: { tags: ['Scripting'], summary: 'Create automation script (admin only)', operationId: 'createAutomationScript', security: [{ bearerAuth: [] }], requestBody: jsonBody('AutomationScript'), responses: r201('AutomationScript') },
      },
      '/automation-scripts/{id}': {
        get: { tags: ['Scripting'], summary: 'Get automation script', operationId: 'getAutomationScript', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AutomationScript') },
        put: { tags: ['Scripting'], summary: 'Update automation script', operationId: 'updateAutomationScript', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('AutomationScript'), responses: r200('AutomationScript') },
        delete: { tags: ['Scripting'], summary: 'Delete automation script', operationId: 'deleteAutomationScript', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/automation-scripts/{id}/execute': {
        post: { tags: ['Scripting'], summary: 'Queue script execution (STUB — sandboxed executor required)', operationId: 'executeAutomationScript', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('input_params'), responses: { 202: { description: 'Queued', content: { 'application/json': { schema: { type: 'object' } } } } } },
      },
      '/automation-scripts/{id}/executions': {
        get: { tags: ['Scripting'], summary: 'List executions for a script', operationId: 'listScriptExecutions', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ScriptExecution[]') },
      },
      '/automation-scripts/executions/list': {
        get: { tags: ['Scripting'], summary: 'List all script executions for org', operationId: 'listAllScriptExecutions', security: [{ bearerAuth: [] }], responses: r200('ScriptExecution[]') },
      },

      // ---- §18.3 Router API Integration ----
      '/router-drivers': {
        get: { tags: ['Router Drivers'], summary: 'List router driver configurations', operationId: 'listRouterDrivers', security: [{ bearerAuth: [] }], responses: r200('RouterDriverConfig[]') },
        post: { tags: ['Router Drivers'], summary: 'Create router driver configuration', operationId: 'createRouterDriver', security: [{ bearerAuth: [] }], requestBody: jsonBody('RouterDriverConfig'), responses: r201('RouterDriverConfig') },
      },
      '/router-drivers/{id}': {
        get: { tags: ['Router Drivers'], summary: 'Get router driver configuration', operationId: 'getRouterDriver', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('RouterDriverConfig') },
        put: { tags: ['Router Drivers'], summary: 'Update router driver configuration', operationId: 'updateRouterDriver', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('RouterDriverConfig'), responses: r200('RouterDriverConfig') },
        delete: { tags: ['Router Drivers'], summary: 'Delete router driver configuration', operationId: 'deleteRouterDriver', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/router-drivers/{id}/test': {
        post: { tags: ['Router Drivers'], summary: 'Test router driver connectivity', operationId: 'testRouterDriver', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('TestResult') },
      },
      '/router-drivers/{id}/dispatch': {
        post: { tags: ['Router Drivers'], summary: 'Dispatch command to router (MikroTik live; others STUBBED)', operationId: 'dispatchRouterCommand', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('command + params'), responses: r200('CommandResult') },
      },
      '/router-drivers/command-executions/list': {
        get: { tags: ['Router Drivers'], summary: 'List device command executions', operationId: 'listDeviceCommandExecutions', security: [{ bearerAuth: [] }], responses: r200('DeviceCommandExecution[]') },
      },

      // ---- §18.4 AI/ML Analytics ----
      '/analytics/anomalies': {
        get: { tags: ['Analytics'], summary: 'List detected traffic anomalies (heuristic z-score)', operationId: 'listAnalyticsAnomalies', security: [{ bearerAuth: [] }], responses: r200('Anomaly[]') },
      },
      '/analytics/anomalies/detect': {
        post: { tags: ['Analytics'], summary: 'Run z-score anomaly detection now (heuristic); needs analytics_anomalies.acknowledge', operationId: 'detectAnomalies', parameters: [{ name: 'window', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 2000, default: 48 }, description: 'Samples per device for the baseline; values above 2000 are capped' }], security: [{ bearerAuth: [] }], responses: r200('AnomalyDetectionResult') },
      },
      '/analytics/anomalies/{id}/acknowledge': {
        post: { tags: ['Analytics'], summary: 'Acknowledge an anomaly detection', operationId: 'acknowledgeAnomaly', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Anomaly') },
      },
      '/analytics/predictive-failure': {
        get: { tags: ['Analytics'], summary: 'SFP degradation + ONU offline analysis (heuristic thresholds)', operationId: 'predictiveFailure', security: [{ bearerAuth: [] }], responses: r200('PredictiveFailureResult') },
      },
      '/analytics/alert-correlation': {
        get: { tags: ['Analytics'], summary: 'Correlated alert groups for noise reduction (reuses §6)', operationId: 'alertCorrelation', security: [{ bearerAuth: [] }], responses: r200('AlertCorrelationResult') },
      },
      '/analytics/bandwidth-forecast': {
        get: { tags: ['Analytics'], summary: 'Bandwidth forecast reusing §15 capacity forecast (linear regression)', operationId: 'bandwidthForecast', security: [{ bearerAuth: [] }], responses: r200('BandwidthForecastResult') },
      },
      '/analytics/churn-scores': {
        get: { tags: ['Analytics'], summary: 'List client churn risk scores (heuristic rule-based)', operationId: 'listChurnScores', security: [{ bearerAuth: [] }], responses: r200('ChurnScore[]') },
      },
      '/analytics/churn-scores/compute': {
        post: { tags: ['Analytics'], summary: 'Run churn score computation for org (heuristic)', operationId: 'computeChurnScores', security: [{ bearerAuth: [] }], responses: r200('ChurnComputeResult') },
      },

      // ---- §19 Resellers ----
      '/resellers': {
        get: { tags: ['Resellers'], summary: 'List resellers; each row adds effective_credit_limit (credit_limit, or the organization default when null) and balance (what it owes in collected cash)', operationId: 'listResellers', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam(), { name: 'status', in: 'query', schema: { type: 'string' } }, { name: 'parent_id', in: 'query', schema: { type: 'integer' } }, { name: 'kind', in: 'query', schema: { type: 'string', enum: ['reseller', 'collector'] } }, { name: 'search', in: 'query', description: 'Partial name, contact name, city, email or phone', schema: { type: 'string', maxLength: 100 } }], responses: r200('Reseller[]') },
        post: { tags: ['Resellers'], summary: 'Create reseller, or a collector (kind collector, migration 011: top level, no commission; collection_fee_type none, fixed or percent with collection_fee_value)', operationId: 'createReseller', security: [{ bearerAuth: [] }], requestBody: jsonBody('Reseller'), responses: r201('Reseller') },
      },
      '/resellers/{id}': {
        get: { tags: ['Resellers'], summary: 'Get reseller', operationId: 'getReseller', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Reseller') },
        put: { tags: ['Resellers'], summary: 'Update reseller (absent fields are kept; kind collector needs a top-level reseller with no sub-resellers, clients or leads, 409 COLLECTOR_HAS_CLIENTS; address or city sent null or empty, both latitude and longitude sent null, or credit_limit sent null (back to the organization default) are cleared)', operationId: 'updateReseller', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('Reseller'), responses: r200('Reseller') },
        delete: { tags: ['Resellers'], summary: 'Delete reseller', operationId: 'deleteReseller', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/resellers/{id}/suspend': {
        post: { tags: ['Resellers'], summary: 'Toggle reseller suspension', operationId: 'suspendReseller', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('Status'), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/plan-prices': {
        get: { tags: ['Resellers'], summary: 'List custom plan prices', operationId: 'listResellerPlanPrices', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('PlanPrice[]') },
        post: { tags: ['Resellers'], summary: 'Set custom plan price', operationId: 'setResellerPlanPrice', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('PlanPrice'), responses: { ...r201('PlanPrice'), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/plan-prices/{ppId}': {
        delete: { tags: ['Resellers'], summary: 'Remove custom plan price', operationId: 'deleteResellerPlanPrice', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'ppId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { ...r204(), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/commissions': {
        get: { tags: ['Resellers'], summary: "The reseller's commissions, newest first (phase 4): one per invoice of a client of its subtree, earned while the invoice is paid and reversed while it is not, at the top-level reseller's rate on the invoice subtotal (taxes excluded). Booked on the top-level reseller: a sub-reseller has none. Each one has its commission / commission_reversal line in the cash ledger", operationId: 'listResellerCommissions', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['earned', 'reversed'] } }, pageParam(), limitParam()], responses: { 200: { description: 'Commissions', content: { 'application/json': { schema: resellerCommissionPageSchema() } } }, 404: errorResponse('Reseller not found'), 422: errorResponse('Unknown status') } },
      },
      '/resellers/{id}/ip-pools': {
        get: { tags: ['Resellers'], summary: 'List IP pool allocations', operationId: 'listResellerIpPools', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('IpPoolAllocation[]') },
        post: { tags: ['Resellers'], summary: 'Add IP pool allocation', operationId: 'addResellerIpPool', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('ip_pool_id'), responses: { ...r201('IpPoolAllocation'), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/ip-pools/{allocId}': {
        delete: { tags: ['Resellers'], summary: 'Remove IP pool allocation', operationId: 'removeResellerIpPool', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'allocId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { ...r204(), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/bandwidth-quota': {
        get: { tags: ['Resellers'], summary: 'Get bandwidth quota', operationId: 'getResellerBandwidthQuota', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BandwidthQuota') },
        put: { tags: ['Resellers'], summary: 'Set bandwidth quota', operationId: 'setResellerBandwidthQuota', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('BandwidthQuota'), responses: { ...r200('BandwidthQuota'), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/olt-ports': {
        get: { tags: ['Resellers'], summary: 'List OLT port assignments', operationId: 'listResellerOltPorts', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('OltPortAssignment[]') },
        post: { tags: ['Resellers'], summary: 'Add OLT port assignment', operationId: 'addResellerOltPort', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('olt_port_id'), responses: { ...r201('OltPortAssignment'), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/olt-ports/{aId}': {
        delete: { tags: ['Resellers'], summary: 'Remove OLT port assignment', operationId: 'removeResellerOltPort', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'aId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { ...r204(), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/billing-entity': {
        get: { tags: ['Resellers'], summary: 'Get billing entity', operationId: 'getResellerBillingEntity', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('BillingEntity') },
        put: { tags: ['Resellers'], summary: 'Upsert billing entity', operationId: 'upsertResellerBillingEntity', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('BillingEntity'), responses: { ...r200('BillingEntity'), 403: errorResponse('Org-level staff only: a reseller-bound caller cannot change this') } },
      },
      '/resellers/{id}/users': {
        get: { tags: ['Resellers'], summary: 'List users bound to the reseller (confined to its subtree)', operationId: 'listResellerUserBindings', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ResellerUserBinding[]') },
        post: { tags: ['Resellers'], summary: 'Create a reseller login: a staff user in the reseller_admin group, bound to this reseller (org-level staff only; requires resellers.update and users.create or point_logins.create)', operationId: 'createResellerLogin', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody(resellerLoginRequestSchema(), 'The new login'), responses: { 201: { description: 'Created login', content: { 'application/json': { schema: dataEnvelopeSchema(resellerLoginResultSchema()) } } }, 403: errorResponse('Reseller-bound callers cannot create logins'), 404: errorResponse('Reseller not found'), 409: errorResponse('A user with this email already exists'), 422: errorResponse('Validation failed or the password breaks the password policy') } },
      },
      '/resellers/{id}/allowed-plans': {
        get: { tags: ['Resellers'], summary: 'Plans the reseller may offer in the reseller app (none means every active plan; org-level admins only)', operationId: 'listResellerAllowedPlans', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Allowed plans', content: { 'application/json': { schema: dataEnvelopeSchema({ type: 'array', items: resellerAllowedPlanSchema() }) } } }, 403: errorResponse('Reseller-bound callers cannot manage allowed plans'), 404: errorResponse('Reseller not found') } },
        put: { tags: ['Resellers'], summary: 'Replace the plans a top-level reseller and its sub-resellers may offer (org-level admins only; an empty list allows every active plan)', operationId: 'setResellerAllowedPlans', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', additionalProperties: false, required: ['plan_ids'], properties: { plan_ids: { type: 'array', items: { type: 'integer', minimum: 1 } } } }, 'Plan ids of the organization'), responses: { 200: { description: 'Allowed plans', content: { 'application/json': { schema: dataEnvelopeSchema({ type: 'array', items: resellerAllowedPlanSchema() }) } } }, 403: errorResponse('Reseller-bound callers cannot manage allowed plans'), 404: errorResponse('Reseller not found'), 422: errorResponse('A plan does not belong to the organization, or the reseller is a sub-reseller') } },
      },
      '/resellers/{id}/ledger': {
        get: { tags: ['Resellers'], summary: "A reseller's cash ledger, newest first, with the summary (balance it owes, negative when the ISP owes it; effective credit limit; available to collect). Commission lines name their invoice. Org-level staff with reseller_ledger.view", operationId: 'getResellerLedger', security: [{ bearerAuth: [] }], parameters: [idParam(), pageParam(), limitParam()], responses: { 200: { description: 'Ledger', content: { 'application/json': { schema: resellerLedgerPageSchema(true) } } }, 403: errorResponse('Reseller-bound callers cannot read reseller ledgers'), 404: errorResponse('Reseller not found') } },
        post: { tags: ['Resellers'], summary: 'Record cash the reseller handed in (deposit: amount > 0, at most its cash_on_hand, the balance: the cash of a sealed bag already left it at sealing), what the ISP paid it (payout: amount > 0, at most what the ISP owes it, minus a negative balance) or an adjustment (signed, non-zero, with a note). Never a payment; commission lines are posted only by the commission engine. Org-level staff with reseller_ledger.manage', operationId: 'createResellerLedgerEntry', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', required: ['entry_type', 'amount'], properties: { entry_type: { type: 'string', enum: ['deposit', 'adjustment', 'payout'] }, amount: { type: 'number', description: 'A deposit is positive (booked as -amount); a payout is positive (booked as +amount); an adjustment is signed (+ the reseller owes more)' }, note: { type: 'string', maxLength: 500, description: 'Required for an adjustment' } } }, 'The entry'), responses: { 201: { description: 'Entry', content: { 'application/json': { schema: { type: 'object', required: ['data', 'summary'], properties: { data: resellerLedgerEntrySchema(true), summary: resellerLedgerSummarySchema(true) } } } } }, 403: errorResponse('Reseller-bound callers cannot record ledger entries'), 404: errorResponse('Reseller not found'), 422: errorResponse('Validation failed, a sub-reseller (book on its parent), DEPOSIT_EXCEEDS_BALANCE or PAYOUT_EXCEEDS_OWED') } },
      },
      '/resellers/{id}/users/{userId}': {
        put: { tags: ['Resellers'], summary: 'Bind a staff user to the reseller (org-level admins only; requires resellers.update and users.update)', operationId: 'bindResellerUser', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { ...r200('ResellerUserBinding'), 403: errorResponse('Reseller-bound callers cannot manage bindings'), 404: errorResponse('Reseller or user not found'), 422: errorResponse('Cannot bind your own account') } },
        delete: { tags: ['Resellers'], summary: 'Remove a staff user binding from the reseller', operationId: 'unbindResellerUser', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], responses: { ...r200('Deleted'), 403: errorResponse('Reseller-bound callers cannot manage bindings'), 404: errorResponse('Binding not found') } },
      },

      // ---- §19.3 Reseller Portal ----
      '/reseller-portal/{id}/dashboard': {
        get: { tags: ['Reseller Portal'], summary: "Reseller dashboard aggregates over its subtree: active clients, total of invoices paid this business month (by paid_at), open tickets, and pending_commission: the commission its clients' invoices earned this month and still keep", operationId: 'getResellerDashboard', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('ResellerDashboard') },
      },
      '/reseller-portal/{id}/clients': {
        get: { tags: ['Reseller Portal'], summary: 'List reseller clients', operationId: 'listResellerPortalClients', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Client[]') },
      },
      '/reseller-portal/{id}/invoices': {
        get: { tags: ['Reseller Portal'], summary: 'List reseller client invoices', operationId: 'listResellerPortalInvoices', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('Invoice[]') },
      },
      '/reseller-portal/{id}/inventory': {
        get: { tags: ['Reseller Portal'], summary: 'List reseller assigned inventory', operationId: 'listResellerPortalInventory', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('AssetAssignment[]') },
      },

      // ---- Reseller app (Punto de Venta), phase 1 ----
      // Every operation needs a reseller binding: org-level staff get 403.
      '/reseller-app/me': {
        get: { tags: ['Reseller App'], summary: 'The bound reseller, the organization currency, the subtree counts and the cash position of the collecting (top-level) reseller. For a collector (migration 011): its cash and fees, no counts. Needs reseller_app.use or reseller_app.cash', operationId: 'getResellerAppMe', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Reseller summary', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppMeSchema()) } } }, 403: errorResponse('Only reseller accounts can use the reseller app') } },
      },
      '/reseller-app/clients': {
        get: { tags: ['Reseller App'], summary: 'Clients of the bound reseller and its sub-resellers', operationId: 'listResellerAppClients', security: [{ bearerAuth: [] }], parameters: [{ ...searchParam(), description: 'Partial name, phone or email' }, { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['active', 'inactive', 'suspended'] } }, { name: 'overdue', in: 'query', required: false, description: 'Only clients with an unpaid invoice past its due date (1 or true)', schema: { type: 'string', enum: ['1', 'true', '0', 'false'] } }, pageParam(), limitParam()], responses: { 200: { description: 'Clients', content: { 'application/json': { schema: listEnvelopeSchema(resellerAppClientSchema()) } } }, 403: errorResponse('Only reseller accounts can use the reseller app'), 422: errorResponse('Unknown status or overdue value') } },
      },
      '/reseller-app/clients/{id}': {
        get: { tags: ['Reseller App'], summary: 'One client of the reseller subtree, with its contracts and latest 20 invoices', operationId: 'getResellerAppClient', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Client', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppClientDetailSchema()) } } }, 403: errorResponse('Only reseller accounts can use the reseller app'), 404: errorResponse('Client not found in the reseller subtree') } },
      },
      '/reseller-app/plans': {
        get: { tags: ['Reseller App'], summary: 'Plans the bound reseller may offer (the allowed plans of its top-level reseller, or every active plan when there are none)', operationId: 'listResellerAppPlans', security: [{ bearerAuth: [] }], responses: { 200: { description: 'Plans', content: { 'application/json': { schema: dataEnvelopeSchema({ type: 'array', items: resellerAppPlanSchema() }) } } }, 403: errorResponse('Only reseller accounts can use the reseller app') } },
      },
      '/reseller-app/leads': {
        get: { tags: ['Reseller App'], summary: 'Leads the reseller subtree captured', operationId: 'listResellerAppLeads', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: { 200: { description: 'Leads', content: { 'application/json': { schema: listEnvelopeSchema(resellerAppLeadSchema()) } } }, 403: errorResponse('Only reseller accounts can use the reseller app') } },
        post: { tags: ['Reseller App'], summary: 'Sign up a customer as a lead of the bound reseller (needs reseller_app.signup)', operationId: 'createResellerAppLead', security: [{ bearerAuth: [] }], requestBody: typedJsonBody(resellerAppLeadRequestSchema(), 'The prospect'), responses: { 201: { description: 'Lead', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppLeadSchema()) } } }, 403: errorResponse('Not a reseller account, or the reseller is not active'), 422: errorResponse('Validation failed, or the plan is not offered by the reseller') } },
      },
      '/reseller-app/leads/{id}/feasibility': {
        get: { tags: ['Reseller App'], summary: 'Coverage summary for a lead of the reseller subtree: zones in service and coarse wireless/FTTH flags, without network ids, names, coordinates or RF data', operationId: 'getResellerAppLeadFeasibility', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Coverage summary', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppFeasibilitySchema()) } } }, 403: errorResponse('Only reseller accounts can use the reseller app'), 404: errorResponse('Lead not found in the reseller subtree') } },
      },

      // ---- Reseller app, phase 2: cash collection ----
      '/reseller-app/collect/lookup': {
        get: { tags: ['Reseller App'], summary: 'Find a subscriber of the organization to collect from, by exact customer number (123 or #123) or exact phone (a collector, migration 011: by customer number only); at most 5. A client outside the reseller subtree has a masked name and no contact data. Needs reseller_app.collect; rate-limited per collecting reseller, per window and per day (RATE_LIMIT_RESELLER_LOOKUP, RATE_LIMIT_RESELLER_LOOKUP_DAILY)', operationId: 'lookupResellerAppCollectTarget', security: [{ bearerAuth: [] }], parameters: [{ name: 'q', in: 'query', required: true, description: 'Customer number (digits, optional leading #) or phone number', schema: { type: 'string', maxLength: 40 } }], responses: { 200: { description: 'Matching subscribers', content: { 'application/json': { schema: dataEnvelopeSchema({ type: 'array', items: resellerAppCollectTargetSchema() }) } } }, 403: errorResponse('Not a reseller account, or no reseller_app.collect'), 422: errorResponse('q is not a customer number or phone'), 429: errorResponse('Too many lookups') } },
      },
      '/reseller-app/collect/client/{id}': {
        get: { tags: ['Reseller App'], summary: 'A client of the reseller subtree, ready to collect from (the Cobrar button of the client page). Needs reseller_app.collect', operationId: 'getResellerAppCollectClient', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { 200: { description: 'Collect target', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppCollectTargetSchema()) } } }, 403: errorResponse('Not a reseller account, or no reseller_app.collect'), 404: errorResponse('Client not found in the reseller subtree') } },
      },
      '/reseller-app/payments': {
        get: { tags: ['Reseller App'], summary: "The collecting reseller's collections of one business day (default today), voided ones included", operationId: 'listResellerAppCollections', security: [{ bearerAuth: [] }], parameters: [{ name: 'date', in: 'query', required: false, description: 'Business day, YYYY-MM-DD (organization time zone)', schema: { type: 'string', format: 'date' } }, pageParam(), limitParam()], responses: { 200: { description: 'Collections', content: { 'application/json': { schema: { type: 'object', required: ['data', 'meta'], properties: { data: { type: 'array', items: resellerAppCollectionSchema() }, meta: { type: 'object', required: ['total', 'page', 'limit', 'date'], properties: { total: { type: 'integer' }, page: { type: 'integer' }, limit: { type: 'integer' }, date: { type: 'string', format: 'date' } } } } } } } }, 403: errorResponse('Only reseller accounts can use the reseller app'), 422: errorResponse('date is not YYYY-MM-DD') } },
        post: { tags: ['Reseller App'], summary: 'Collect cash from a subscriber: in one transaction, checks the credit limit (refused only once the cash on hand reached it), posts a completed cash payment (reseller_id = the collecting reseller), allocates it oldest invoice first (or to invoice_ids), opens the cash session if none and books the collection in the reseller ledger; reconnection and the REP run after commit. Needs reseller_app.collect. An Idempotency-Key header (or client_request_id) replays the original answer for 24 hours', operationId: 'createResellerAppCollection', security: [{ bearerAuth: [] }], parameters: [{ name: 'Idempotency-Key', in: 'header', required: false, description: 'One key per collection attempt (8 to 128 of A-Z a-z 0-9 . : _ -)', schema: { type: 'string', minLength: 8, maxLength: 128 } }], requestBody: typedJsonBody(resellerAppCollectRequestSchema(), 'The collection'), responses: { 201: { description: 'Collected (also a replay, with Idempotent-Replayed: true)', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppCollectResultSchema()) } } }, 403: errorResponse('Not a reseller account, no reseller_app.collect, or the reseller is not active'), 404: errorResponse('The client is gone'), 409: { description: 'CREDIT_LIMIT: the cash on hand already reached the credit limit (the collection that crosses it is allowed); empty_bags > 0 means the reseller can seal a bag to collect again', content: { 'application/json': { schema: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message', 'available_to_collect', 'empty_bags'], properties: { code: { type: 'string', enum: ['CREDIT_LIMIT'] }, message: { type: 'string' }, available_to_collect: { type: 'number' }, empty_bags: { type: 'integer', description: 'Empty cash bags the reseller may fill' }, details: { type: 'object', properties: { available_to_collect: { type: 'number' }, credit_limit: { type: 'number' }, cash_on_hand: { type: 'number' }, in_bags: { type: 'number' }, empty_bags: { type: 'integer' }, amount: { type: 'number' } } }, requestId: { type: 'string' } } } } } } } }, 422: errorResponse('Validation failed, COLLECT_TOKEN_INVALID / COLLECT_TOKEN_EXPIRED (look the client up again), or INVOICE_NOT_PAYABLE') } },
      },
      '/reseller-app/payments/{id}/receipt': {
        get: { tags: ['Reseller App'], summary: 'Receipt of a collection of this reseller (masked client name when not its own), with a plain-text thermal layout', operationId: 'getResellerAppReceipt', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'width', in: 'query', required: false, description: 'plain_text printer width in mm (default 58: 32 columns; 80: 48 columns)', schema: { type: 'string', enum: ['58', '80'] } }], responses: { 200: { description: 'Receipt', content: { 'application/json': { schema: dataEnvelopeSchema(resellerAppReceiptSchema()) } } }, 403: errorResponse('Only reseller accounts can use the reseller app'), 404: errorResponse('Not a collection of this reseller') } },
      },
      '/reseller-app/payments/{id}/void': {
        post: { tags: ['Reseller App'], summary: 'Void a collection of this reseller taken today (organization time zone) by the caller, whose cash is still on hand (not sealed in a bag) and that no REP binds: reverses its allocations and client credit, cancels the payment and books collection_void (the negated collection entry) in the ledger. Needs reseller_app.collect', operationId: 'voidResellerAppCollection', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: typedJsonBody({ type: 'object', required: ['reason'], properties: { reason: { type: 'string', minLength: 3, maxLength: 200 } } }, 'Why it is voided'), responses: { 200: { description: 'Voided', content: { 'application/json': { schema: dataEnvelopeSchema({ type: 'object', required: ['payment_id', 'status', 'amount', 'ledger_entry_id'], properties: { payment_id: { type: 'integer' }, status: { type: 'string', enum: ['voided'] }, amount: { type: 'number' }, ledger_entry_id: { type: 'integer' } } }) } } }, 403: errorResponse('Not a reseller account, or no reseller_app.collect'), 404: errorResponse('Not a collection of this reseller'), 409: errorResponse('ALREADY_VOIDED, NOT_YOUR_COLLECTION (taken by another user of the reseller), VOID_WINDOW_CLOSED (not today), CASH_SESSION_CLOSED, PAYMENT_HAS_REP or CASH_SEALED_IN_BAG (its cash is no longer on hand: sealed in a cash bag)'), 422: errorResponse('reason is missing or too short') } },
      },
      '/reseller-app/ledger': {
        get: { tags: ['Reseller App'], summary: "The collecting reseller's cash ledger, newest first, with the summary; commission lines (the commission it keeps when an invoice of its subtree is paid, and its reversal) name their invoice", operationId: 'getResellerAppLedger', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: { 200: { description: 'Ledger', content: { 'application/json': { schema: resellerLedgerPageSchema(false) } } }, 403: errorResponse('Only reseller accounts can use the reseller app') } },
      },

      // ---- Reseller app, phase 3: cash bags, carriers, the carrier app ----
      ...cashBagPaths(),

      // ---- Reseller program, phase 5: statements and settlement ----
      ...settlementPaths({ ledgerEntrySchema: resellerLedgerEntrySchema, ledgerSummarySchema: resellerLedgerSummarySchema }),
      ...moneyTieOutPaths(),

      // ---- Reseller program, phase 5b: "Reportar falla" and the remote signing link ----
      ...supportPaths(),

      // ---- §20.2 Integration Providers ----
      '/integrations/providers': {
        get: { tags: ['Integration Providers'], summary: 'List available integration providers', operationId: 'listIntegrationProviders', security: [{ bearerAuth: [] }], parameters: [{ name: 'category', in: 'query', schema: { type: 'string', enum: ['accounting', 'payment_gateway', 'communication', 'maps', 'monitoring', 'helpdesk', 'tax_sat', 'lorawan'] } }], responses: r200('IntegrationProvider[]') },
      },
      '/integrations/providers/{id}': {
        get: { tags: ['Integration Providers'], summary: 'Get a single integration provider', operationId: 'getIntegrationProvider', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('IntegrationProvider') },
      },

      // ---- §20.2 Integration Connections ----
      '/integrations/connections': {
        get: { tags: ['Integration Connections'], summary: 'List org integration connections (no credentials returned)', operationId: 'listIntegrationConnections', security: [{ bearerAuth: [] }], parameters: [{ name: 'provider_id', in: 'query', schema: { type: 'integer' } }, { name: 'status', in: 'query', schema: { type: 'string' } }, pageParam(), limitParam()], responses: r200('IntegrationConnection[]') },
        post: { tags: ['Integration Connections'], summary: 'Create integration connection (credentials encrypted at rest)', operationId: 'createIntegrationConnection', security: [{ bearerAuth: [] }], requestBody: jsonBody('IntegrationConnection'), responses: r201('IntegrationConnection') },
      },
      '/integrations/connections/{id}': {
        get: { tags: ['Integration Connections'], summary: 'Get integration connection (no credentials)', operationId: 'getIntegrationConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('IntegrationConnection') },
        put: { tags: ['Integration Connections'], summary: 'Update integration connection', operationId: 'updateIntegrationConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('IntegrationConnection'), responses: r200('IntegrationConnection') },
        delete: { tags: ['Integration Connections'], summary: 'Delete integration connection (destroys credentials)', operationId: 'deleteIntegrationConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/integrations/connections/{id}/test': {
        post: { tags: ['Integration Connections'], summary: 'Test integration connection (stubbed for most providers)', operationId: 'testIntegrationConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('TestResult') },
      },
      '/integrations/connections/{id}/sync': {
        post: { tags: ['Integration Connections'], summary: 'Trigger integration sync (stubbed)', operationId: 'syncIntegrationConnection', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('direction'), responses: r200('SyncResult') },
      },
      '/integrations/connections/{id}/logs': {
        get: { tags: ['Integration Connections'], summary: 'List sync logs for a connection', operationId: 'listIntegrationSyncLogs', security: [{ bearerAuth: [] }], parameters: [idParam(), pageParam(), limitParam()], responses: r200('IntegrationSyncLog[]') },
      },

      // ---- §21 AI Customer Support ----
      '/support/metrics': {
        get: { tags: ['AI Support'], summary: 'Get AI support KPI metrics', operationId: 'getAiSupportMetrics', security: [{ bearerAuth: [] }], parameters: [{ name: 'date_from', in: 'query', schema: { type: 'string', format: 'date' } }, { name: 'date_to', in: 'query', schema: { type: 'string', format: 'date' } }], responses: r200('AiSupportMetrics') },
      },
      '/support/channels': {
        get: { tags: ['AI Support'], summary: 'List support channel configurations', operationId: 'listSupportChannels', security: [{ bearerAuth: [] }], responses: r200('SupportChannelConfig[]') },
      },
      '/support/channels/{channel}': {
        put: { tags: ['AI Support'], summary: 'Upsert support channel configuration', operationId: 'updateSupportChannel', security: [{ bearerAuth: [] }], parameters: [{ name: 'channel', in: 'path', required: true, schema: { type: 'string' } }], requestBody: jsonBody('supportConversations_updateChannelConfig'), responses: r200('SupportChannelConfig') },
      },
      '/support/kb': {
        get:  { tags: ['AI Support'], summary: 'List KB articles', operationId: 'listKbArticles', security: [{ bearerAuth: [] }], parameters: [{ name: 'category', in: 'query', schema: { type: 'string' } }, { name: 'locale', in: 'query', schema: { type: 'string' } }, pageParam(), limitParam()], responses: r200('KbArticle[]') },
        post: { tags: ['AI Support'], summary: 'Create KB article', operationId: 'createKbArticle', security: [{ bearerAuth: [] }], requestBody: jsonBody('supportConversations_createKbArticle'), responses: r201('KbArticle') },
      },
      '/support/kb/search': {
        get: { tags: ['AI Support'], summary: 'Search KB articles by keyword', operationId: 'searchKbArticles', security: [{ bearerAuth: [] }], parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }, { name: 'locale', in: 'query', schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } }], responses: r200('KbArticle[]') },
      },
      '/support/kb/{id}': {
        get:    { tags: ['AI Support'], summary: 'Get a KB article', operationId: 'getKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('KbArticle') },
        put:    { tags: ['AI Support'], summary: 'Update a KB article', operationId: 'updateKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('supportConversations_updateKbArticle'), responses: r200('KbArticle') },
        delete: { tags: ['AI Support'], summary: 'Delete a KB article', operationId: 'deleteKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/support/kb/{id}/embed': {
        post: { tags: ['AI Support'], summary: 'Trigger embedding for a KB article', operationId: 'embedKbArticle', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('EmbedResult') },
      },
      '/support/kb/{id}/feedback': {
        post: { tags: ['AI Support'], summary: 'Submit feedback on a KB article', operationId: 'submitKbFeedback', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('supportConversations_kbFeedback'), responses: r200('KbFeedback') },
      },
      '/support/conversations': {
        get:  { tags: ['AI Support'], summary: 'List support conversations', operationId: 'listSupportConversations', security: [{ bearerAuth: [] }], parameters: [{ name: 'status', in: 'query', schema: { type: 'string', enum: ['open', 'escalated', 'closed'] } }, { name: 'client_id', in: 'query', schema: { type: 'integer' } }, pageParam(), limitParam()], responses: r200('SupportConversation[]') },
        post: { tags: ['AI Support'], summary: 'Start a new AI support conversation', operationId: 'startSupportConversation', security: [{ bearerAuth: [] }], requestBody: jsonBody('supportConversations_startConversation'), responses: r201('SupportConversation') },
      },
      '/support/conversations/{id}': {
        get:    { tags: ['AI Support'], summary: 'Get conversation with messages', operationId: 'getSupportConversation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200('SupportConversation') },
        delete: { tags: ['AI Support'], summary: 'Close/delete a conversation', operationId: 'deleteSupportConversation', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/support/conversations/{id}/messages': {
        post: { tags: ['AI Support'], summary: 'Send a message in a conversation', operationId: 'sendSupportMessage', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('supportConversations_sendMessage'), responses: r201('SupportConversation') },
      },
      '/support/conversations/{id}/escalate': {
        post: { tags: ['AI Support'], summary: 'Manually escalate a conversation to a human agent', operationId: 'escalateSupportConversation', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('supportConversations_escalateConversation'), responses: r200('SupportConversation') },
      },
      '/support/conversations/{id}/diagnose': {
        post: { tags: ['AI Support'], summary: 'Run a connectivity diagnostic for a conversation', operationId: 'diagnoseSupportConversation', security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: jsonBody('symptom + accessType'), responses: r200('DiagnosticResult') },
      },

      // ---- §21.11 NOC AI ----
      '/noc-ai/insights': {
        get: { tags: ['NOC AI'], summary: 'List recent NOC AI insights', operationId: 'listNocAiInsights', security: [{ bearerAuth: [] }], parameters: [{ name: 'type', in: 'query', schema: { type: 'string' } }, { name: 'limit', in: 'query', schema: { type: 'integer', default: 20 } }], responses: r200('NocAiInsight[]') },
      },
      '/noc-ai/insights/alert-explain': {
        post: { tags: ['NOC AI'], summary: 'Explain an alert with AI', operationId: 'nocAiAlertExplain', security: [{ bearerAuth: [] }], requestBody: jsonBody('nocAi_explainAlert'), responses: r200('NocAiInsight') },
      },
      '/noc-ai/insights/capacity-warning': {
        post: { tags: ['NOC AI'], summary: 'Run capacity warning analysis', operationId: 'nocAiCapacityWarning', security: [{ bearerAuth: [] }], requestBody: jsonBody('providerId (optional)'), responses: r200('NocAiInsight') },
      },
      '/noc-ai/insights/interference': {
        post: { tags: ['NOC AI'], summary: 'Run RF interference detection', operationId: 'nocAiInterference', security: [{ bearerAuth: [] }], requestBody: jsonBody('providerId (optional)'), responses: r200('NocAiInsight') },
      },
      '/noc-ai/insights/alignment-drift': {
        post: { tags: ['NOC AI'], summary: 'Run antenna alignment drift detection', operationId: 'nocAiAlignmentDrift', security: [{ bearerAuth: [] }], requestBody: jsonBody('providerId (optional)'), responses: r200('NocAiInsight') },
      },
      '/noc-ai/insights/shift-summary': {
        post: { tags: ['NOC AI'], summary: 'Generate NOC shift summary', operationId: 'nocAiShiftSummary', security: [{ bearerAuth: [] }], requestBody: jsonBody('providerId (optional)'), responses: r200('NocAiInsight') },
      },
      '/noc-ai/insights/runbook': {
        post: { tags: ['NOC AI'], summary: 'Get runbook suggestion for an alert type', operationId: 'nocAiRunbook', security: [{ bearerAuth: [] }], requestBody: jsonBody('nocAi_runbookSuggestion'), responses: r200('NocAiInsight') },
      },

      // ---- WireGuard Peers — self-service (owner-scoped) ----
      '/wg-peers': {
        get:  { tags: ['WireGuard Peers'], summary: 'List own WireGuard peers (key columns redacted)', description: '`hub` says whether a config can be issued now: `{ ready, code, message }`, code WIREGUARD_HUB_OFF or WIREGUARD_NOT_READY when not.', operationId: 'listWgPeers', security: [{ bearerAuth: [] }], responses: r200('WgUserPeer[] + hub') },
        post: { tags: ['WireGuard Peers'], summary: 'Create a WireGuard peer — keypair is server-generated; private key and QR SVG returned only here (never again)', operationId: 'createWgPeer', security: [{ bearerAuth: [] }], requestBody: jsonBody('wgPeers_createPeer'), description: 'Refused before anything is stored while the hub cannot take a tunnel.', responses: { ...r201('WgUserPeer (redacted) + config + config_base64 + qr_svg'), ...{ 409: errorResponse('WIREGUARD_HUB_OFF: the hub is turned off for the installation (Settings → WireGuard)'), 503: errorResponse('WIREGUARD_NOT_READY: the hub is on but its client key or endpoint is missing') } } },
      },
      '/wg-peers/{id}/config': {
        get: { tags: ['WireGuard Peers'], summary: 'Persistent profile re-download: return .conf text (default) or SVG QR for the owning user', operationId: 'getWgPeerConfig', security: [{ bearerAuth: [] }], parameters: [idParam(), { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['conf', 'qr'] }, description: 'conf (default) or qr' }, { name: 'download', in: 'query', required: false, schema: { type: 'string', enum: ['1'] }, description: 'If 1, sets Content-Disposition: attachment' }], responses: { ...r200('.conf text or SVG QR'), 409: errorResponse('WIREGUARD_HUB_OFF: the hub is turned off for the installation (Settings → WireGuard)'), 503: errorResponse('WIREGUARD_NOT_READY: the hub is on but its client key or endpoint is missing') } },
      },
      '/wg-peers/{id}': {
        delete: { tags: ['WireGuard Peers'], summary: 'Revoke own WireGuard peer (owner only) — removes kernel peer immediately on next packet', operationId: 'deleteWgPeer', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },

      // ---- WireGuard Peers — admin oversight ----
      '/wg-peers/admin/all': {
        get: { tags: ['WireGuard Peers'], summary: 'List all org WireGuard peers with live handshake stats (admin only — key columns never returned)', operationId: 'adminListWgPeers', security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam(), { name: 'order_by', in: 'query', required: false, schema: { type: 'string' } }, { name: 'order', in: 'query', required: false, schema: { type: 'string', enum: ['ASC', 'DESC'] } }], responses: r200('WgUserPeer[] + live_stats + meta') },
      },
      '/wg-peers/admin/{id}': {
        delete: { tags: ['WireGuard Peers'], summary: 'Admin revoke any WireGuard peer by id', operationId: 'adminDeleteWgPeer', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
      },
      '/wg-peers/admin/{id}/rotate': {
        post: { tags: ['WireGuard Peers'], summary: 'Rotate keypair for any peer — owner must re-download /config; admin never receives the key', operationId: 'adminRotateWgPeer', security: [{ bearerAuth: [] }], parameters: [idParam()], responses: { ...r200('WgUserPeer (redacted, new public_key)'), ...{ 409: errorResponse('WIREGUARD_HUB_OFF: the hub is turned off for the installation (Settings → WireGuard)'), 503: errorResponse('WIREGUARD_NOT_READY: the hub is on but its client key or endpoint is missing') } } },
      },

      // ---- WireGuard Peers — assignment management (admin) ----
      '/wg-peers/admin/assignments/{userId}': {
        get: { tags: ['WireGuard Peers'], summary: 'Get network scope assignments for a user (site/NAS grain) plus computed reachable subnets', operationId: 'getWgAssignments', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], responses: r200('UserNetworkAssignment[] + computed_subnets') },
        put: { tags: ['WireGuard Peers'], summary: 'Replace network scope assignments for a user; live-refreshes their active WireGuard peers without reconnect', operationId: 'updateWgAssignments', security: [{ bearerAuth: [] }], parameters: [{ name: 'userId', in: 'path', required: true, schema: { type: 'integer' } }], requestBody: jsonBody('wgPeers_updateAssignments'), responses: r200('UserNetworkAssignment[]') },
      },
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        relayTokenAuth: { type: 'apiKey', in: 'header', name: 'X-Relay-Token' },
      },
      schemas: {
        BecomeStandbyStatus: { type: 'object', properties: { requested: { type: 'boolean' }, requested_at: { type: 'string', format: 'date-time', nullable: true }, error: { type: 'string', nullable: true } } },
        StandbyServer: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            name: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'paired', 'revoked'] },
            pairing_expires_at: { type: 'string', format: 'date-time', nullable: true },
            pairing_expired: { type: 'boolean' },
            paired_at: { type: 'string', format: 'date-time', nullable: true },
            last_seen_at: { type: 'string', format: 'date-time', nullable: true },
            last_address: { type: 'string', nullable: true },
            own_url: { type: 'string', nullable: true, description: "The standby's own https address, as it reports it. Its status page, where it is made the main server, is there." },
            connected: { type: 'boolean', description: 'The standby reported within the last three minutes' },
            following: { type: 'boolean', description: 'Connected, and both receiving and applying changes' },
            seconds_behind: { type: 'integer', nullable: true },
            last_error: { type: 'string', nullable: true },
            standby_version: { type: 'string', nullable: true },
            version_differs: { type: 'boolean', description: 'Connected, and on another version than this server' },
            last_backup_at: { type: 'string', format: 'date-time', nullable: true, description: 'The newest daily backup the standby keeps on its own disk' },
            last_backup_bytes: { type: 'integer', nullable: true },
            last_backup_error: { type: 'string', nullable: true },
            last_files_at: { type: 'string', format: 'date-time', nullable: true, description: 'When the standby last finished copying the uploaded files' },
            last_files_count: { type: 'integer', nullable: true },
            last_files_error: { type: 'string', nullable: true },
            wireguard_keys_at: { type: 'string', format: 'date-time', nullable: true, description: 'When the standby last got an answer about the WireGuard keys' },
            wireguard_keys: { type: 'string', enum: ['copied', 'none'], nullable: true, description: 'copied: the standby holds this server\'s keys. none: this server has no keys to copy' },
            wireguard_keys_error: { type: 'string', nullable: true },
            created_at: { type: 'string', format: 'date-time' },
            revoked_at: { type: 'string', format: 'date-time', nullable: true },
          },
        },
        ...schemas,
        ...billingRowSchemas(),
        SystemVersion: systemVersionSchema(),
        ConnectionSession: connectionSessionSchema(),
        CgnatBindingInput: cgnatBindingInputSchema(),
        CgnatBindingIngestRequest: cgnatBindingIngestRequestSchema(),
        CgnatBindingIngestResult: cgnatBindingIngestResultSchema(),
        CgnatExporterConfigInput: cgnatExporterConfigInputSchema(),
        CgnatExporterConfig: cgnatExporterConfigSchema(),
        CgnatExporterReleaseRecoveryRequest: cgnatExporterReleaseRecoveryRequestSchema(),
        IpAttributionLookupRequest: ipAttributionLookupRequestSchema(),
        IpAttributionAuthorization: ipAttributionAuthorizationSchema(),
        DirectPublicAttribution: directPublicAttributionSchema(),
        CgnatAttribution: cgnatAttributionSchema(),
        FlowCollectorAttribution: flowCollectorAttributionSchema(),
        IpAttributionLookupResult: ipAttributionLookupResultSchema(),
        ConnectionLoggingReadiness: connectionLoggingReadinessSchema(),
        TrapForwardingRuleSafe: trapForwardingRuleSafeSchema(),
        TrapForwardingEditableConfiguration: trapForwardingEditableConfigurationSchema(),
        TrapForwardingDestination: trapForwardingDestinationSchema(),
        TrapForwardingDelivery: trapForwardingDeliverySchema(),
        TrapForwardingTestDelivery: trapForwardingTestDeliverySchema(),
        TrapForwardingReadiness: trapForwardingReadinessSchema(),
        IpNetwork: ipNetworkSchema(),
        OwnIpNetworks: ownIpNetworksSchema(),
        AddressRanges: addressRangesSchema(),
        WebhookSafe: webhookSafeSchema(),
        WebhookEditableConfiguration: webhookEditableConfigurationSchema(),
        SnmpTrapMetadata: snmpTrapMetadataSchema(),
        SnmpTrapDetail: snmpTrapDetailSchema(),
        SnmpTrapAcknowledgement: snmpTrapAcknowledgementSchema(),
        SnmpMetricRow: snmpMetricRowSchema(),
        RadiusAccountingRequest: radiusAccountingRequestSchema(),
        RadiusAccountingIngestResult: radiusAccountingIngestResultSchema(),
      },
    },
  };
}

// Helper functions for spec generation
function jsonBody(desc) {
  return { description: desc, content: { 'application/json': { schema: { type: 'object' } } } };
}
function typedJsonBody(schema, description, required = true) {
  return { description, required, content: { 'application/json': { schema } } };
}

// ---- Reseller app (routes/resellerApp.js) ----
function dataEnvelopeSchema(data) {
  return { type: 'object', required: ['data'], properties: { data } };
}
function listEnvelopeSchema(item) {
  return {
    type: 'object',
    required: ['data', 'meta'],
    properties: {
      data: { type: 'array', items: item },
      meta: { type: 'object', required: ['total', 'page', 'limit'], properties: { total: { type: 'integer' }, page: { type: 'integer' }, limit: { type: 'integer' } } },
    },
  };
}
function resellerAppMeSchema() {
  return {
    type: 'object',
    required: ['reseller', 'currency', 'counts', 'money'],
    properties: {
      money: resellerAppMoneySchema(),
      reseller: {
        type: 'object',
        required: ['id', 'name', 'level', 'status', 'parent_id', 'kind'],
        properties: {
          id: { type: 'integer' }, name: { type: 'string' }, level: { type: 'integer' },
          status: { type: 'string', enum: ['active', 'suspended', 'inactive'] },
          kind: { type: 'string', enum: ['reseller', 'collector'], description: 'collector (migration 011): a point that only takes payments; its /me has no counts and no commission' },
          commission_rate: { type: 'number', description: 'Resellers only' }, parent_id: nullableInteger(),
          collection_fee_type: { type: 'string', enum: ['none', 'fixed', 'percent'], description: 'Collectors only' },
          collection_fee_value: { type: 'number', description: 'Collectors only: the fixed amount or the percentage' },
        },
      },
      currency: { type: 'string' },
      counts: {
        type: ['object', 'null'],
        description: 'null for a collector, which sees no clients',
        required: ['active_clients', 'suspended_clients', 'open_leads', 'overdue_clients'],
        properties: {
          active_clients: { type: 'integer' }, suspended_clients: { type: 'integer' },
          open_leads: { type: 'integer' }, overdue_clients: { type: 'integer', description: 'Clients with an unpaid invoice past its due date' },
        },
      },
    },
  };
}
function resellerAppClientSchema() {
  return {
    type: 'object',
    required: ['id', 'name', 'phone', 'email', 'status', 'reseller_id', 'balance_due', 'overdue'],
    properties: {
      id: { type: 'integer' }, name: { type: 'string' }, phone: nullableString(), email: nullableString(),
      status: { type: 'string', enum: ['active', 'inactive', 'suspended'] }, reseller_id: { type: 'integer' },
      balance_due: { type: 'number', description: 'Still owed on issued, sent and overdue invoices' },
      overdue: { type: 'boolean' },
    },
  };
}
function resellerAppClientDetailSchema() {
  return {
    type: 'object',
    required: ['id', 'name', 'phone', 'email', 'address', 'status', 'reseller_id', 'balance_due', 'contracts', 'invoices'],
    properties: {
      id: { type: 'integer' }, name: { type: 'string' }, phone: nullableString(), email: nullableString(),
      address: nullableString(), city: nullableString(),
      status: { type: 'string', enum: ['active', 'inactive', 'suspended'] }, reseller_id: { type: 'integer' },
      balance_due: { type: 'number' },
      contracts: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'status', 'plan_name', 'monthly_price'],
          properties: { id: { type: 'integer' }, status: { type: 'string' }, plan_name: nullableString(), monthly_price: { type: ['number', 'null'] } },
        },
      },
      invoices: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'invoice_number', 'status', 'total', 'balance', 'due_date', 'issue_date'],
          properties: {
            id: { type: 'integer' }, invoice_number: { type: 'string' }, status: { type: 'string' },
            total: { type: 'number' }, balance: { type: 'number' },
            due_date: { type: 'string', format: 'date-time' }, issue_date: { type: 'string', format: 'date-time' },
          },
        },
      },
    },
  };
}
function resellerAppFeasibilitySchema() {
  const band = { type: ['string', 'null'], enum: ['under_1km', 'under_3km', 'farther', null], description: 'Distance to the nearest one; null when there is none' };
  return {
    type: 'object',
    required: ['has_coordinates', 'covered', 'coverage_zones', 'zone_lookup_failed', 'wireless', 'ftth'],
    properties: {
      has_coordinates: { type: 'boolean' },
      covered: { type: 'boolean', description: 'Inside a coverage zone that is active or degraded' },
      coverage_zones: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'zone_type', 'status', 'max_download_mbps', 'max_upload_mbps'],
          properties: {
            name: { type: 'string' },
            zone_type: { type: ['string', 'null'] },
            status: { type: 'string', enum: ['active', 'degraded'] },
            max_download_mbps: { type: ['number', 'null'] },
            max_upload_mbps: { type: ['number', 'null'] },
          },
        },
      },
      zone_lookup_failed: { type: 'boolean' },
      wireless: {
        type: 'object',
        required: ['nearby', 'distance_band'],
        properties: { nearby: { type: 'boolean', description: 'An AP sector within 3 km' }, distance_band: band },
      },
      ftth: {
        type: 'object',
        required: ['nearby', 'distance_band', 'has_free_ports'],
        properties: {
          nearby: { type: 'boolean', description: 'An active ODF frame within 3 km' },
          distance_band: band,
          has_free_ports: { type: ['boolean', 'null'], description: 'Free ports on a nearby frame; null when unknown or none is nearby' },
        },
      },
    },
  };
}

function resellerAppPlanSchema() {
  return {
    type: 'object',
    required: ['id', 'name', 'price', 'download_speed', 'upload_speed'],
    properties: {
      id: { type: 'integer' }, name: { type: 'string' }, price: { type: 'number' },
      download_speed: { type: 'integer', description: 'Mbps' }, upload_speed: { type: 'integer', description: 'Mbps' },
    },
  };
}
function resellerAppLeadSchema() {
  return {
    type: 'object',
    required: ['id', 'name', 'phone', 'status', 'desired_plan_id', 'desired_plan_name', 'created_at', 'converted_client_id'],
    properties: {
      id: { type: 'integer' }, name: { type: 'string' }, phone: nullableString(),
      status: { type: 'string', enum: ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'] },
      desired_plan_id: nullableInteger(), desired_plan_name: nullableString(),
      created_at: { type: 'string', format: 'date-time' }, converted_client_id: nullableInteger(),
    },
  };
}
function resellerAppLeadRequestSchema() {
  return {
    type: 'object',
    required: ['name', 'phone'],
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 200 },
      phone: { type: 'string', minLength: 1, maxLength: 30 },
      email: { type: 'string', format: 'email' },
      address: { type: 'string', maxLength: 500 },
      city: { type: 'string', maxLength: 100 },
      latitude: { type: 'number', minimum: -90, maximum: 90 },
      longitude: { type: 'number', minimum: -180, maximum: 180 },
      desired_plan_id: { type: 'integer', minimum: 1, description: 'One of GET /reseller-app/plans' },
      rfc: { type: 'string', maxLength: 13 },
      razon_social: { type: 'string', maxLength: 254 },
      regimen_fiscal: { type: 'string', maxLength: 3 },
      codigo_postal_fiscal: { type: 'string', maxLength: 5 },
      notes: { type: 'string' },
    },
  };
}
function resellerAllowedPlanSchema() {
  return {
    type: 'object',
    required: ['plan_id', 'name', 'price'],
    properties: { plan_id: { type: 'integer' }, name: { type: 'string' }, price: { type: 'number' } },
  };
}
function resellerLoginRequestSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['first_name', 'last_name', 'email', 'password'],
    properties: {
      first_name: { type: 'string', minLength: 1, maxLength: 100 },
      last_name: { type: 'string', minLength: 1, maxLength: 100 },
      email: { type: 'string', format: 'email' },
      password: { type: 'string', minLength: 8, maxLength: 128 },
    },
  };
}
function resellerLoginResultSchema() {
  return {
    type: 'object',
    required: ['user_id', 'email', 'reseller_id'],
    properties: { user_id: { type: 'integer' }, email: { type: 'string' }, reseller_id: { type: 'integer' } },
  };
}

// ---- Reseller app, phase 2 (routes/resellerAppCollect.js) ----
function resellerAppMoneySchema() {
  return {
    type: 'object',
    required: ['currency', 'balance', 'in_bags', 'cash_on_hand', 'credit_limit', 'available_to_collect', 'collected_today',
      'empty_bags', 'bags_ready_for_pickup', 'bags_in_transit'],
    properties: {
      currency: { type: 'string' },
      balance: { type: 'number', description: 'What the collecting reseller owes the ISP (sum of its ledger, net of the commissions it kept); a sealed bag left it at sealing. Negative: what the ISP owes it' },
      in_bags: { type: 'number', description: 'Declared cash in its sealed bags not yet received (ready_for_pickup, in_transit), already off the balance; for information' },
      cash_on_hand: { type: 'number', description: 'The collected cash it still holds: equal to balance' },
      credit_limit: { type: 'number', description: 'Effective limit: its own, or the organization default' },
      available_to_collect: { type: 'number', description: 'max(0, credit_limit - cash_on_hand): the room left before the limit' },
      limit_reached: { type: 'boolean', description: 'cash_on_hand >= credit_limit: collections are refused until a bag is sealed or the cash handed in' },
      collected_today: { type: 'number', description: 'Live collections of today (organization time zone)' },
      empty_bags: { type: 'integer', description: 'Empty cash bags it may fill: at the point (at_reseller) or on their way to it (with_carrier)' },
      bags_on_the_way: { type: 'integer', description: 'Empty bags a carrier is bringing it (with_carrier, migration 010)' },
      bags_ready_for_pickup: { type: 'integer', description: 'Sealed bags waiting for the carrier' },
      bags_in_transit: { type: 'integer', description: 'Bags on their way to the ISP' },
      commission_rate: { type: 'number', description: "The top-level reseller's commission rate (percent of the invoice subtotal), which applies to every client of its subtree" },
      commission_month: { type: 'number', description: 'Resellers: commission earned this business month and still standing (reversed ones excluded); already kept from the cash, so balance is net of it' },
      fees_month: { type: 'number', description: 'Collectors (migration 011): collection fees kept this business month, voided ones excluded' },
    },
  };
}
function resellerAppCollectTargetSchema() {
  return {
    type: 'object',
    required: ['collect_token', 'own', 'client_number', 'name', 'status', 'amount_due', 'open_invoices'],
    properties: {
      collect_token: { type: 'string', description: 'Signed, 15-minute token for POST /reseller-app/payments' },
      own: { type: 'boolean', description: 'The client belongs to the reseller subtree' },
      client_number: { type: 'integer' },
      name: { type: 'string', description: 'Full name when own, masked (e.g. "Ma*** Ló***") otherwise' },
      status: { type: 'string', enum: ['active', 'inactive', 'suspended'] },
      amount_due: { type: 'number' },
      open_invoices: {
        type: 'array',
        items: {
          type: 'object',
          required: ['id', 'invoice_number', 'balance', 'due_date'],
          properties: { id: { type: 'integer' }, invoice_number: nullableString(), balance: { type: 'number' }, due_date: { type: ['string', 'null'], format: 'date-time' } },
        },
      },
    },
  };
}
function resellerAppCollectRequestSchema() {
  return {
    type: 'object',
    required: ['collect_token', 'amount'],
    properties: {
      collect_token: { type: 'string', maxLength: 512 },
      amount: { type: 'number', minimum: 0.01, description: 'At most 2 decimals; more than the amount due stays as client credit' },
      invoice_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, description: 'Open invoices of the client to pay, oldest first; omitted = all, oldest first' },
      note: { type: 'string', maxLength: 500 },
      client_request_id: { type: 'string', minLength: 8, maxLength: 128, description: 'Idempotency key when the header cannot be sent' },
    },
  };
}
function resellerAppCollectResultSchema() {
  return {
    type: 'object',
    required: ['payment_id', 'amount', 'allocated', 'client_number', 'client_name', 'reconnected', 'receipt_url'],
    properties: {
      payment_id: { type: 'integer' },
      amount: { type: 'number' },
      allocated: { type: 'array', items: { type: 'object', required: ['invoice_id', 'amount'], properties: { invoice_id: { type: 'integer' }, amount: { type: 'number' } } } },
      client_number: { type: 'integer' },
      client_name: { type: 'string' },
      credit: { type: 'number', description: "What no invoice took: the customer's credit (a payment made ahead, even by a customer who owes nothing). It pays its next invoices on its own" },
      collection_fee: { type: 'number', description: 'A collector only (migration 011): the fee it kept from this payment' },
      reconnected: { type: ['boolean', 'null'], description: 'true: a suspended contract was reconnected; false: none needed; null: a reconnect attempt failed (the ISP sees it)' },
      receipt_url: { type: 'string' },
    },
  };
}
function resellerAppCollectionSchema() {
  return {
    type: 'object',
    required: ['id', 'client_number', 'client_name', 'own', 'amount', 'currency', 'collected_at', 'status', 'invoice_numbers', 'cash_session_id', 'voidable'],
    properties: {
      id: { type: 'integer', description: 'The payment id' },
      client_number: { type: 'integer' },
      client_name: { type: 'string' },
      own: { type: 'boolean' },
      amount: { type: 'number' },
      currency: { type: 'string' },
      collected_at: { type: 'string', format: 'date-time' },
      status: { type: 'string', enum: ['completed', 'voided'] },
      invoice_numbers: { type: 'array', items: { type: 'string' } },
      cash_session_id: nullableInteger(),
      voidable: { type: 'boolean', description: 'Taken today by the caller and its cash session is still open (a REP may still refuse the void)' },
    },
  };
}
function resellerAppReceiptSchema() {
  return {
    type: 'object',
    required: ['receipt_number', 'issued_at', 'status', 'isp', 'collected_by', 'client', 'amount', 'currency', 'payment_method', 'allocations', 'remaining_balance', 'legend', 'language', 'plain_text'],
    properties: {
      receipt_number: { type: 'string' },
      issued_at: { type: 'string', format: 'date-time' },
      status: { type: 'string', enum: ['completed', 'voided'] },
      isp: { type: 'object', required: ['name', 'rfc', 'address', 'phone'], properties: { name: { type: 'string' }, rfc: nullableString(), address: nullableString(), phone: nullableString() } },
      collected_by: { type: 'object', required: ['reseller_name', 'user_name'], properties: { reseller_name: { type: 'string' }, user_name: nullableString() } },
      client: { type: 'object', required: ['number', 'name', 'own'], properties: { number: { type: 'integer' }, name: { type: 'string' }, own: { type: 'boolean' } } },
      amount: { type: 'number' },
      currency: { type: 'string' },
      payment_method: { type: 'string', enum: ['cash'] },
      allocations: { type: 'array', items: { type: 'object', required: ['invoice_number', 'amount'], properties: { invoice_number: nullableString(), amount: { type: 'number' } } } },
      credit: { type: 'number', description: "The part of the payment on no invoice yet: the customer's credit (a payment made ahead, migration 012); 0 when voided" },
      remaining_balance: { type: 'number', description: 'What the client still owes on open invoices now' },
      legend: { type: 'string' },
      language: { type: 'string', enum: ['es', 'en'], description: 'es for an MX organization' },
      plain_text: { type: 'string', description: 'Thermal-printer text (32 or 48 columns)' },
    },
  };
}
function cashierRulesSchema() {
  return {
    type: 'object',
    properties: {
      match_tolerance: { type: 'number' },
      max_open_hours: { type: 'integer' },
      pickup_threshold: { type: 'number', description: '0 = no reminder' },
      pickup_strict: { type: 'boolean' },
    },
  };
}
function cashPickupSchema() {
  return {
    type: 'object',
    properties: {
      id: { type: 'integer' },
      session_id: { type: 'integer' },
      amount: { type: 'number' },
      status: { type: 'string', enum: ['pending', 'confirmed', 'cancelled'] },
      taken_by: { type: 'integer' },
      started_by: { type: ['integer', 'null'], description: 'Who recorded it; null = the person who took it' },
      confirmed_by: { type: ['integer', 'null'] },
      note: { type: ['string', 'null'] },
      created_at: { type: 'string', format: 'date-time' },
    },
  };
}
function resellerLedgerEntrySchema(staff) {
  const properties = {
    id: { type: 'integer' },
    entry_type: { type: 'string', enum: ['collection', 'collection_void', 'deposit', 'adjustment', 'bag_sealed', 'commission', 'commission_reversal', 'payout', 'collection_fee', 'collection_fee_reversal'] },
    amount: { type: 'number', description: 'Signed: + increases what the reseller owes (commission -, commission_reversal +, payout +, collection_fee -, collection_fee_reversal +)' },
    note: nullableString(),
    created_at: { type: 'string', format: 'date-time' },
    payment_id: nullableInteger(),
    cash_bag_serial: { type: ['string', 'null'], description: 'The cash bag behind the entry: its seal (bag_sealed) or the difference (or legacy deposit) of its receipt' },
    invoice_number: { type: ['string', 'null'], description: 'The invoice behind a commission or commission_reversal' },
  };
  const required = ['id', 'entry_type', 'amount', 'note', 'created_at', 'payment_id', 'cash_bag_serial', 'invoice_number'];
  if (staff) {
    Object.assign(properties, {
      currency: { type: 'string' }, cash_session_id: nullableInteger(),
      created_by: { type: ['integer', 'null'], description: 'null: posted by the system (commission lines)' },
      cash_bag_id: nullableInteger(), invoice_id: nullableInteger(), commission_id: nullableInteger(),
    });
    required.push('currency', 'cash_session_id', 'created_by', 'cash_bag_id', 'invoice_id', 'commission_id');
  }
  return { type: 'object', required, properties };
}
function resellerLedgerSummarySchema(staff) {
  const properties = {
    balance: { type: 'number', description: 'What the reseller owes; a sealed bag left it at sealing' },
    in_bags: { type: 'number', description: 'Declared cash in sealed bags not yet received, already off the balance; for information' },
    cash_on_hand: { type: 'number', description: 'Equal to balance' },
    credit_limit: { type: 'number', description: 'Effective limit' },
    available_to_collect: { type: 'number' },
    limit_reached: { type: 'boolean' },
  };
  const required = ['balance', 'in_bags', 'cash_on_hand', 'credit_limit', 'available_to_collect'];
  if (staff) {
    properties.credit_limit_override = { type: ['number', 'null'], description: "The reseller's own limit; null = the organization default" };
    required.push('credit_limit_override');
  }
  return { type: 'object', required, properties };
}
function resellerCommissionSchema() {
  return {
    type: 'object',
    required: ['id', 'reseller_id', 'invoice_id', 'invoice_number', 'client_id', 'client_name', 'commission_rate', 'base_amount',
      'invoice_total', 'commission_amount', 'currency', 'status', 'earned_at', 'reversed_at', 'created_at'],
    properties: {
      id: { type: 'integer' },
      reseller_id: { type: 'integer', description: 'The top-level reseller that earns it' },
      invoice_id: { type: 'integer' },
      invoice_number: nullableString(),
      client_id: { type: 'integer' },
      client_name: nullableString(),
      commission_rate: { type: ['number', 'null'], description: 'Percent, the top-level reseller\'s rate when it was earned' },
      base_amount: { type: ['number', 'null'], description: 'The invoice subtotal, taxes excluded' },
      invoice_total: { type: ['number', 'null'] },
      commission_amount: { type: ['number', 'null'] },
      currency: { type: 'string' },
      status: { type: 'string', enum: ['earned', 'reversed'] },
      earned_at: { type: ['string', 'null'], format: 'date-time', description: 'When it last became standing' },
      reversed_at: { type: ['string', 'null'], format: 'date-time', description: 'Set while the invoice is not paid' },
      created_at: { type: ['string', 'null'], format: 'date-time' },
    },
  };
}
function resellerCommissionPageSchema() {
  return {
    type: 'object',
    required: ['data', 'summary', 'meta'],
    properties: {
      data: { type: 'array', items: resellerCommissionSchema() },
      summary: {
        type: 'object',
        required: ['earned', 'reversed', 'earned_this_month'],
        properties: {
          earned: { type: 'number', description: 'Sum of the standing commissions' },
          reversed: { type: 'number', description: 'Sum of the reversed ones' },
          earned_this_month: { type: 'number', description: 'Standing commissions earned this business month' },
        },
      },
      meta: { type: 'object', required: ['total', 'page', 'limit'], properties: { total: { type: 'integer' }, page: { type: 'integer' }, limit: { type: 'integer' } } },
    },
  };
}
function resellerLedgerPageSchema(staff) {
  return {
    type: 'object',
    required: ['data', 'summary', 'meta'],
    properties: {
      data: { type: 'array', items: resellerLedgerEntrySchema(staff) },
      summary: resellerLedgerSummarySchema(staff),
      meta: { type: 'object', required: ['total', 'page', 'limit'], properties: { total: { type: 'integer' }, page: { type: 'integer' }, limit: { type: 'integer' } } },
    },
  };
}

function errorResponse(description) {
  return {
    description,
    content: { 'application/json': { schema: {
      type: 'object',
      additionalProperties: false,
      properties: { error: { oneOf: [
        { type: 'string' },
        { type: 'object', additionalProperties: true },
      ] } },
      required: ['error'],
    } } },
  };
}

function dataResponse(componentName) {
  return {
    description: 'Success',
    content: { 'application/json': { schema: {
      type: 'object', additionalProperties: false, required: ['data'],
      properties: { data: { $ref: `#/components/schemas/${componentName}` } },
    } } },
  };
}

function arrayDataResponse(componentName) {
  return {
    description: 'Success',
    content: { 'application/json': { schema: {
      type: 'object', additionalProperties: false, required: ['data'],
      properties: { data: { type: 'array', items: { $ref: `#/components/schemas/${componentName}` } } },
    } } },
  };
}

function paginatedResponse(componentName) {
  return {
    200: {
      description: 'Paginated result',
      content: { 'application/json': { schema: {
        type: 'object', additionalProperties: false, required: ['data', 'meta'],
        properties: {
          data: { type: 'array', items: { $ref: `#/components/schemas/${componentName}` } },
          meta: {
            type: 'object', additionalProperties: false, required: ['total', 'page', 'limit'],
            properties: {
              total: { type: 'integer', minimum: 0 },
              page: { type: 'integer', minimum: 1 },
              limit: { type: 'integer', minimum: 1, maximum: 200 },
            },
          },
        },
      } } },
    },
    422: errorResponse('Invalid query filters'),
  };
}

function csvExportResponses(description) {
  return {
    200: { description, content: { 'text/csv': { schema: { type: 'string' } } } },
    403: errorResponse('Export permission denied'),
    422: errorResponse('Invalid, unbounded, or over-limit export'),
  };
}

function dateTimeQueryParameter(name, required = false, description) {
  return { name, in: 'query', required, description, schema: {
    type: 'string', format: 'date-time',
  } };
}

function sessionQueryParameters() {
  return [
    pageParam(), limitParam(),
    { name: 'contract_id', in: 'query', schema: { type: 'integer', minimum: 1 } },
    { name: 'client_id', in: 'query', schema: { type: 'integer', minimum: 1 } },
    { name: 'username', in: 'query', schema: { type: 'string', maxLength: 64 } },
    { name: 'ip_address', in: 'query', description: 'Assigned IPv4, IPv6 address, or delegated prefix', schema: { type: 'string', maxLength: 64 } },
    { name: 'nas', in: 'query', description: 'NAS id, name fragment, or IP address', schema: { type: 'string', maxLength: 150 } },
    { name: 'nas_id', in: 'query', schema: { type: 'integer', minimum: 1 } },
    { name: 'session_id', in: 'query', schema: { type: 'string', maxLength: 64 } },
    { name: 'acct_session_id', in: 'query', deprecated: true, schema: { type: 'string', maxLength: 64 } },
    { name: 'mac', in: 'query', schema: { type: 'string', maxLength: 100 } },
    { name: 'state', in: 'query', schema: { type: 'string', enum: ['active', 'interim', 'ended'] } },
    { name: 'event_type', in: 'query', schema: { type: 'string', enum: ['start', 'interim-update', 'stop'] } },
    dateTimeQueryParameter('date_from', false, 'UTC or explicitly offset ISO-8601 date/time'),
    dateTimeQueryParameter('date_to', false, 'UTC or explicitly offset ISO-8601 date/time'),
  ];
}

function sessionExportQueryParameters() {
  return sessionQueryParameters()
    .filter(parameter => !['page', 'limit'].includes(parameter.name))
    .map(parameter => ['date_from', 'date_to'].includes(parameter.name)
      ? { ...parameter, required: true }
      : parameter);
}

function bindingReportQueryParameters() {
  return [
    { name: 'from', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
    { name: 'to', in: 'query', required: true, schema: { type: 'string', format: 'date' } },
    { name: 'ip', in: 'query', required: false, schema: { type: 'string', maxLength: 45 } },
    { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'csv'], default: 'json' } },
  ];
}

function usageQueryParameters(includePaging) {
  return [
    ...(includePaging ? [pageParam(), limitParam()] : []),
    { name: 'date_from', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
    { name: 'date_to', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
    ...(includePaging ? [
      { name: 'client_id', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
      { name: 'contract_id', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
    ] : [{ name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 10 } }]),
  ];
}

function activeSessionQueryParameters() {
  return [
    pageParam(), limitParam(),
    { name: 'username', in: 'query', schema: { type: 'string', maxLength: 64 } },
    { name: 'ip_address', in: 'query', schema: { type: 'string', maxLength: 64 } },
    { name: 'nas_ip_address', in: 'query', schema: { type: 'string', maxLength: 45 } },
    { name: 'nas_port_id', in: 'query', schema: { type: 'string', maxLength: 100 } },
    { name: 'mac', in: 'query', schema: { type: 'string', maxLength: 100 } },
  ];
}

function nullableString(format) {
  return { type: ['string', 'null'], ...(format ? { format } : {}) };
}

function nullableInteger() { return { type: ['integer', 'null'] }; }

function connectionSessionSchema() {
  return {
    type: 'object', additionalProperties: false,
    required: ['id', 'organization_id', 'username', 'event_type', 'event_at', 'state', 'session_start'],
    properties: {
      id: { type: 'integer' }, organization_id: { type: 'integer' },
      record_kind: { type: 'string', enum: ['session', 'legacy_event'] },
      contract_id: nullableInteger(), client_id: nullableInteger(), nas_id: nullableInteger(),
      client_name: nullableString(), nas_name: nullableString(), username: { type: 'string' },
      session_id: nullableString(), acct_session_id: nullableString(), radius_session_id: nullableString(),
      session_instance_id: nullableString(), nas_ip_address: nullableString(), nas_port: nullableInteger(),
      nas_port_id: nullableString(), called_station_id: nullableString(), calling_station_id: nullableString(), mac: nullableString(),
      ip_address: nullableString(), framed_ip: nullableString(), assigned_ipv4: nullableString(),
      framed_ipv6_prefix: nullableString(), ipv6_address: nullableString(), ipv6_delegated_prefix: nullableString(), assigned_ipv6: nullableString(),
      event_type: { type: 'string', enum: ['start', 'interim-update', 'stop'] },
      state: { type: 'string', enum: ['active', 'interim', 'ended', 'unknown'] },
      event_at: { type: 'string', format: 'date-time' }, session_start: { type: 'string', format: 'date-time' },
      started_at: { type: 'string', format: 'date-time' }, session_end: nullableString('date-time'), ended_at: nullableString('date-time'),
      last_accounting_at: nullableString('date-time'), last_accounting_received_at: nullableString('date-time'),
      bytes_in: nullableInteger(), bytes_out: nullableInteger(), packets_in: nullableInteger(), packets_out: nullableInteger(),
      acct_input_octets_v6: nullableInteger(), acct_output_octets_v6: nullableInteger(),
      session_duration: nullableInteger(), terminate_cause: nullableString(), acct_delay_seconds: nullableInteger(),
      usage_accounting_complete: { type: 'integer', enum: [0, 1] }, usage_anomaly_count: { type: 'integer', minimum: 0 },
      attribution_evidence_complete: { type: 'integer', enum: [0, 1] },
      attribution_anomaly_reason: nullableString(),
      usage_last_bytes_in: nullableInteger(), usage_last_bytes_out: nullableInteger(),
      usage_last_packets_in: nullableInteger(), usage_last_packets_out: nullableInteger(), usage_last_duration: nullableInteger(),
      retention_at: nullableString('date-time'), stack_type: nullableString(), access_technology: { type: 'string', enum: ['wisp', 'ftth', 'both'], description: 'Access technology the plan is offered over' }, created_at: nullableString('date-time'),
    },
  };
}

function cgnatBindingInputSchema() {
  const printableId = { type: 'string', minLength: 1, maxLength: 191, pattern: '^[\\x20-\\x7E]+$' };
  const eventTime = { type: 'string', format: 'date-time' };
  const nullablePort = { type: ['integer', 'null'], minimum: 1, maximum: 65535 };
  return {
    type: 'object', additionalProperties: false,
    required: ['event_type', 'binding_key', 'binding_type', 'private_ipv4',
      'public_ipv4', 'public_port_start', 'public_port_end', 'protocol',
      'allocated_at', 'exporter_id', 'exporter_boot_id', 'nat_instance_id',
      'nat_pool_id', 'nat_realm', 'event_id', 'sequence_number', 'device_recorded_at',
      'session_instance_id'],
    properties: {
      event_type: { type: 'string', enum: ['allocate', 'release'] },
      binding_key: printableId,
      binding_type: { type: 'string', enum: ['single_port', 'port_block'] },
      private_ipv4: { type: 'string', format: 'ipv4' },
      private_port_start: nullablePort, private_port_end: nullablePort,
      public_ipv4: { type: 'string', format: 'ipv4', description: 'Globally routable unicast IPv4 only' },
      public_port_start: { type: 'integer', minimum: 1, maximum: 65535 },
      public_port_end: { type: 'integer', minimum: 1, maximum: 65535 },
      protocol: { oneOf: [{ type: 'string', enum: ['tcp', 'udp', '6', '17'] }, { type: 'integer', enum: [6, 17] }] },
      allocated_at: eventTime, released_at: nullableString('date-time'),
      client_id: nullableInteger(), contract_id: nullableInteger(), username: nullableString(),
      radius_session_id: nullableString(), session_instance_id: {
        type: 'string', format: 'uuid',
        description: 'Canonical session_instance_id returned by the tenant RADIUS accounting ingest',
      },
      exporter_nas_id: nullableInteger(), exporter_id: printableId,
      exporter_ip: nullableString('ipv4'), exporter_boot_id: printableId,
      nat_instance_id: printableId, nat_pool_id: printableId, nat_realm: printableId,
      event_id: printableId, sequence_number: { type: 'integer', minimum: 0 },
      device_recorded_at: eventTime,
      clock_offset_ms: { type: ['integer', 'null'], minimum: -86400000, maximum: 86400000,
        description: 'Raw device clock minus UTC in milliseconds' },
      clock_uncertainty_ms: { type: ['integer', 'null'], minimum: 0, maximum: 300000 },
      records_lost_before: { type: ['integer', 'null'], minimum: 0 },
    },
  };
}

function cgnatBindingIngestRequestSchema() {
  return { type: 'object', additionalProperties: false, required: ['bindings'], properties: {
    bindings: { type: 'array', minItems: 1, maxItems: 1000,
      items: { $ref: '#/components/schemas/CgnatBindingInput' } },
  } };
}

function cgnatBindingIngestResultSchema() {
  const counter = { type: 'integer', minimum: 0 };
  return { type: 'object', additionalProperties: false,
    required: ['received', 'inserted', 'replayed', 'allocated', 'released',
      'incomplete_metadata', 'sequence'],
    properties: {
      received: counter, inserted: counter, replayed: counter, allocated: counter,
      released: counter, incomplete_metadata: counter,
      sequence: { type: 'object', additionalProperties: false,
        required: ['initial', 'contiguous', 'reset', 'gap', 'out_of_order'],
        properties: { initial: counter, contiguous: counter, reset: counter,
          gap: counter, out_of_order: counter } },
    } };
}

function cgnatExporterConfigProperties() {
  return {
    exporter_id: { type: 'string', minLength: 1, maxLength: 191 },
    exporter_nas_id: nullableInteger(), exporter_ip: nullableString('ipv4'),
    nat_instance_id: { type: 'string', minLength: 1, maxLength: 191 },
    nat_pool_id: { type: 'string', minLength: 1, maxLength: 191 },
    nat_pool_record_id: { type: 'integer', minimum: 1 },
    nat_realm: { type: 'string', minLength: 1, maxLength: 191 },
    collector_api_token_id: { type: 'integer', minimum: 1 },
    purpose_reference: nullableString(), tuple_exclusivity_confirmed: { type: 'boolean' },
    authoritative_baseline_confirmed: { type: 'boolean' },
    baseline_reference: nullableString(),
    is_required: { type: 'boolean' }, enabled: { type: 'boolean' },
  };
}

function cgnatExporterConfigInputSchema() {
  return { type: 'object', additionalProperties: false,
    required: ['exporter_id', 'nat_instance_id', 'nat_pool_id', 'nat_pool_record_id',
      'nat_realm', 'collector_api_token_id', 'tuple_exclusivity_confirmed',
      'purpose_reference', 'authoritative_baseline_confirmed', 'baseline_reference',
      'is_required', 'enabled'],
    properties: cgnatExporterConfigProperties() };
}

function cgnatExporterConfigSchema() {
  return { type: 'object', additionalProperties: false,
    required: ['id', ...cgnatExporterConfigInputSchema().required,
      'public_ipv4_start', 'public_ipv4_end'],
    properties: { ...cgnatExporterConfigProperties(),
      id: { type: 'integer' }, public_ipv4_start: { type: 'string', format: 'ipv4' },
      public_ipv4_end: { type: 'string', format: 'ipv4' },
      recovery_collector_api_token_id: nullableInteger(), recovery_reference: nullableString(),
      recovery_approved_by: nullableInteger(), recovery_approved_at: nullableString('date-time'),
      collection_approved_by: nullableInteger(), collection_approved_at: nullableString('date-time'),
      baseline_confirmed_by: nullableInteger(), baseline_confirmed_at: nullableString('date-time'),
      retired_at: nullableString('date-time'), retired_by: nullableInteger(),
      last_binding_received_at: nullableString('date-time'), last_device_recorded_at: nullableString('date-time'),
      last_corrected_device_at: nullableString('date-time'), coverage_horizon_at: nullableString('date-time'),
      last_exporter_boot_id: nullableString(), last_sequence_number: nullableInteger(),
      sequence_gap_events: { type: 'integer' }, sequence_missing_records: { type: 'integer' },
      out_of_order_events: { type: 'integer' }, reported_lost_records: { type: 'integer' },
      incomplete_metadata_events: { type: 'integer' }, created_at: { type: 'string', format: 'date-time' },
      updated_at: { type: 'string', format: 'date-time' },
    } };
}

function cgnatExporterReleaseRecoveryRequestSchema() {
  return { type: 'object', additionalProperties: false,
    required: ['collector_api_token_id', 'incident_reference'],
    properties: {
      collector_api_token_id: { type: 'integer', minimum: 1 },
      incident_reference: { type: 'string', minLength: 1, maxLength: 500 },
    } };
}

function ipAttributionLookupRequestSchema() {
  const common = {
    gov_data_request_id: { type: 'integer', minimum: 1 },
    public_ipv4: { type: 'string', format: 'ipv4', description: 'Globally routable unicast IPv4 only' },
    observed_at: { type: 'string', format: 'date-time' },
  };
  return { oneOf: [
    { type: 'object', additionalProperties: false,
      required: ['gov_data_request_id', 'public_ipv4', 'observed_at'], properties: common },
    // IPv4 or IPv6 by ip_address; IPv6 is matched by address or containing
    // prefix and never takes a port (no CGNAT).
    { type: 'object', additionalProperties: false,
      required: ['gov_data_request_id', 'ip_address', 'observed_at'],
      properties: {
        gov_data_request_id: common.gov_data_request_id,
        ip_address: { type: 'string', description: 'Globally routable unicast IPv4 or IPv6 (2000::/3, not documentation, 6to4 or IETF special-purpose)' },
        observed_at: common.observed_at,
      } },
    { type: 'object', additionalProperties: false,
      required: ['gov_data_request_id', 'public_ipv4', 'public_port', 'protocol', 'observed_at'],
      properties: { ...common, public_port: { type: 'integer', minimum: 1, maximum: 65535 },
        protocol: { oneOf: [{ type: 'string', enum: ['tcp', 'udp', '6', '17'] }, { type: 'integer', enum: [6, 17] }] } } },
  ] };
}

function ipAttributionAuthorizationSchema() {
  return { type: 'object', additionalProperties: false,
    required: ['authority_name', 'authority_ref', 'legal_reviewed_at',
      'legal_reviewed_by', 'legal_basis_hash', 'request_row_hash'],
    properties: {
      authority_name: { type: 'string' }, authority_ref: { type: 'string' },
      legal_reviewed_at: nullableString('date-time'), legal_reviewed_by: nullableInteger(),
      legal_basis_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
      request_row_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    } };
}

function directPublicAttributionSchema() {
  return { type: 'object', additionalProperties: false,
    required: ['connection_log_id', 'client_id', 'contract_id', 'username',
      'radius_session_id', 'session_instance_id', 'public_ipv4', 'assigned_at',
      'released_at', 'certain_from', 'certain_until',
      'assignment_evidence_id', 'assignment_evidence_event_at',
      'assignment_evidence_received_at', 'assignment_evidence_integrity_hash',
      'closure_evidence_id', 'closure_evidence_event_at',
      'closure_evidence_received_at', 'closure_evidence_integrity_hash',
      'last_accounting_event_at', 'accounting_received_at', 'evidence_hash'],
    properties: {
      connection_log_id: { type: 'integer' }, client_id: { type: 'integer' },
      client_name: nullableString(), contract_id: { type: 'integer' },
      username: { type: 'string' }, radius_session_id: { type: 'string' },
      session_instance_id: { type: 'string' },
      public_ipv4: { type: ['string', 'null'], format: 'ipv4', description: 'null for IPv6' },
      ip_address: { type: 'string' }, ip_version: { type: 'integer', enum: [4, 6] },
      ipv6_matched_by: { type: 'string', enum: ['ipv6_address', 'ipv6_delegated_prefix', 'framed_ipv6_prefix'], description: 'IPv6 only: the field that held the address (the WAN address, the delegated prefix or the framed prefix)' },
      ipv6_delegated_prefix: nullableString(), framed_ipv6_prefix: nullableString(), ipv6_address: nullableString(),
      assigned_at: { type: 'string', format: 'date-time' }, released_at: nullableString('date-time'),
      certain_from: { type: 'string', format: 'date-time' },
      certain_until: { type: 'string', format: 'date-time' },
      assignment_evidence_id: { type: 'integer' },
      assignment_evidence_event_at: { type: 'string', format: 'date-time' },
      assignment_evidence_received_at: { type: 'string', format: 'date-time' },
      assignment_evidence_integrity_hash: { type: 'string' }, closure_evidence_id: nullableInteger(),
      closure_evidence_event_at: nullableString('date-time'),
      closure_evidence_received_at: nullableString('date-time'),
      closure_evidence_integrity_hash: nullableString(),
      last_accounting_event_at: nullableString('date-time'),
      accounting_received_at: nullableString('date-time'),
      evidence_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    } };
}

/** A match made through the record collector: the session's evidence plus the router's mapping. */
function flowCollectorAttributionSchema() {
  const session = directPublicAttributionSchema();
  const mappingFields = {
    private_ipv4: { type: 'string', format: 'ipv4' },
    private_port_start: nullableInteger(), private_port_end: nullableInteger(),
    public_port_start: { type: 'integer' }, public_port_end: { type: 'integer' },
    protocol: { type: 'string', enum: ['tcp', 'udp'] },
    binding_type: { type: 'string', description: 'The router event that made the mapping: create or block_allocate' },
    allocated_at: { type: 'string', format: 'date-time' },
    allocation_device_recorded_at: { type: 'string', format: 'date-time' },
    exporter_id: { type: 'string', description: 'The router, as named in the collector' },
    nat_pool_id: { type: 'integer' },
    collector_searched_from: nullableString('date-time'),
    collector_lost_records: { type: 'integer', description: 'Always 0: an answer read from hours with missing records is not used' },
    session_evidence_hash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  };
  return { type: 'object', additionalProperties: false,
    required: [...session.required, 'private_ipv4', 'public_port_start', 'public_port_end',
      'protocol', 'binding_type', 'allocated_at', 'exporter_id', 'nat_pool_id', 'session_evidence_hash'],
    properties: { ...session.properties, ...mappingFields } };
}

function cgnatAttributionSchema() {
  const integer = { type: 'integer' };
  const dateTime = { type: 'string', format: 'date-time' };
  return { type: 'object', additionalProperties: false,
    required: ['binding_id', 'binding_type', 'client_id', 'contract_id', 'username',
      'radius_session_id', 'session_instance_id', 'connection_log_id', 'radius_evidence_id',
      'radius_evidence_event_at', 'radius_evidence_observed_at',
      'radius_evidence_integrity_hash', 'private_ipv4',
      'public_ipv4', 'public_port_start', 'public_port_end', 'protocol', 'allocated_at',
      'released_at', 'certain_from', 'certain_until',
      'exporter_id', 'exporter_config_id', 'collector_api_token_id',
      'allocation_event_id', 'allocation_event_integrity_hash', 'integrity_hash'],
    properties: {
      binding_id: integer, binding_type: { type: 'string', enum: ['single_port', 'port_block'] },
      client_id: integer, client_name: nullableString(), contract_id: integer,
      username: { type: 'string' }, radius_session_id: { type: 'string' },
      session_instance_id: { type: 'string' }, connection_log_id: integer,
      radius_evidence_id: integer, radius_evidence_event_at: dateTime,
      radius_evidence_observed_at: dateTime,
      radius_evidence_integrity_hash: { type: 'string' },
      private_ipv4: { type: 'string', format: 'ipv4' },
      private_port_start: nullableInteger(), private_port_end: nullableInteger(),
      public_ipv4: { type: 'string', format: 'ipv4' }, public_port_start: integer,
      public_port_end: integer, protocol: { type: 'string', enum: ['tcp', 'udp'] },
      allocated_at: dateTime, released_at: nullableString('date-time'), exporter_id: { type: 'string' },
      certain_from: dateTime, certain_until: dateTime,
      exporter_config_id: integer, exporter_public_ipv4_start: { type: 'string', format: 'ipv4' },
      exporter_public_ipv4_end: { type: 'string', format: 'ipv4' },
      exporter_purpose_reference: { type: 'string' },
      exporter_tuple_exclusivity_confirmed: { type: 'boolean' },
      exporter_authoritative_baseline_confirmed: { type: 'boolean' },
      exporter_baseline_reference: { type: 'string' }, exporter_baseline_confirmed_by: nullableInteger(),
      exporter_baseline_confirmed_at: dateTime, exporter_collection_approved_by: nullableInteger(),
      exporter_collection_approved_at: dateTime, exporter_epoch_created_at: dateTime,
      exporter_epoch_retired_at: nullableString('date-time'),
      exporter_last_device_recorded_at: nullableString('date-time'),
      exporter_last_corrected_device_at: nullableString('date-time'),
      exporter_coverage_horizon_at: nullableString('date-time'),
      exporter_sequence_gap_events: integer, exporter_sequence_missing_records: integer,
      exporter_out_of_order_events: integer, exporter_reported_lost_records: integer,
      exporter_incomplete_metadata_events: integer, collector_api_token_id: integer,
      exporter_boot_id: { type: 'string' }, nat_instance_id: { type: 'string' },
      nat_pool_id: { type: 'string' }, nat_realm: { type: 'string' },
      allocation_event_id: { type: 'string' }, allocation_event_integrity_hash: { type: 'string' },
      allocation_sequence_number: integer, allocation_sequence_status: { type: 'string' },
      allocation_device_recorded_at: dateTime, allocation_received_at: dateTime,
      release_event_id: nullableString(), release_event_integrity_hash: nullableString(),
      release_sequence_number: nullableInteger(), release_sequence_status: nullableString(),
      release_device_recorded_at: nullableString('date-time'), release_received_at: nullableString('date-time'),
      allocation_clock_offset_ms: nullableInteger(), allocation_clock_uncertainty_ms: nullableInteger(),
      allocation_records_lost_before: nullableInteger(), release_clock_offset_ms: nullableInteger(),
      release_clock_uncertainty_ms: nullableInteger(), release_records_lost_before: nullableInteger(),
      access_session_state: { type: 'string', enum: ['active', 'ended'] },
      access_session_last_accounting_at: nullableString('date-time'),
      access_session_last_accounting_received_at: nullableString('date-time'),
      access_session_stop_evidence_id: nullableInteger(),
      access_session_stop_event_at: nullableString('date-time'),
      access_session_stop_observed_at: nullableString('date-time'),
      access_session_stop_integrity_hash: nullableString(), integrity_hash: { type: 'string' },
    } };
}

function ipAttributionLookupResultSchema() {
  return { type: 'object', additionalProperties: false,
    required: ['gov_data_request_id', 'query', 'status', 'reason', 'candidate_count', 'attributionMethod'],
    properties: {
      gov_data_request_id: { type: 'integer' },
      query: { type: 'object', additionalProperties: false,
        required: ['ip_address', 'ip_version', 'public_ipv4', 'public_port', 'protocol', 'observed_at'],
        properties: { ip_address: { type: 'string' }, ip_version: { type: 'integer', enum: [4, 6] },
          public_ipv4: { type: ['string', 'null'], format: 'ipv4', description: 'null for IPv6' },
          public_port: nullableInteger(), protocol: nullableString(), observed_at: { type: 'string', format: 'date-time' } } },
      status: { type: 'string', enum: ['matched', 'unavailable', 'ambiguous'] },
      reason: nullableString(), candidate_count: { type: 'integer', minimum: 0 },
      attributionMethod: { type: ['string', 'null'], enum: ['direct_public_assignment', 'direct_ipv6_assignment', 'cgnat_binding', 'flow_collector_mapping', null] },
      attribution: { oneOf: [
        { $ref: '#/components/schemas/DirectPublicAttribution' },
        { $ref: '#/components/schemas/CgnatAttribution' },
        { $ref: '#/components/schemas/FlowCollectorAttribution' },
      ], description: 'Present only for a unique matched result' },
      evidence_snapshot_hash: nullableString(),
      authorization: { $ref: '#/components/schemas/IpAttributionAuthorization' },
    } };
}

function connectionLoggingReadinessSchema() {
  const status = { type: 'string', enum: ['ready', 'partial', 'not_applicable', 'not_configured', 'waiting_for_traffic'] };
  return {
    type: 'object', additionalProperties: false,
    required: ['ready', 'status', 'checked_at', 'database_scope', 'active_nas',
      'active_contracts', 'session_logger', 'cgnat_attribution', 'retention', 'caveats'],
    properties: {
      ready: { type: 'boolean' }, status, checked_at: { type: 'string', format: 'date-time' },
      database_scope: { type: 'string', enum: ['shared', 'isolated'] },
      active_nas: { type: 'integer' }, maintenance_nas: { type: 'integer' },
      active_contracts: { type: 'integer' }, unattributed_legacy_sessions: { type: 'integer' },
      session_logger: { type: 'object', additionalProperties: false,
        required: ['configured', 'status', 'ready', 'receiving', 'healthy',
          'lifecycle_evidence_24h', 'active_sessions', 'attributable_active_sessions',
          'evidence_anchored_active_sessions',
          'covered_sources', 'total_sources', 'source_coverage_complete',
          'direct_public_attribution_ready', 'timeline_current'], properties: {
          configured: { type: 'boolean' },
          status: { type: 'string', enum: ['receiving', 'incomplete', 'waiting_for_traffic', 'not_configured'] },
          ready: { type: 'boolean' }, receiving: { type: 'boolean' }, healthy: { type: 'boolean' },
          last_received_at: nullableString('date-time'), last_event_at: nullableString('date-time'),
          lifecycle_evidence_24h: { type: 'integer' }, active_sessions: { type: 'integer' },
          attributable_active_sessions: { type: 'integer' },
          evidence_anchored_active_sessions: { type: 'integer' }, covered_sources: { type: 'integer' },
          total_sources: { type: 'integer' }, source_coverage_complete: { type: 'boolean' },
          direct_public_attribution_ready: { type: 'boolean' },
          last_projection_at: nullableString('date-time'),
          timeline_current: { type: 'boolean' },
          stale_open_sessions: { type: 'integer' },
        } },
      cgnat_attribution: { oneOf: [
        { type: 'object', additionalProperties: false, required: ['authorized', 'status'],
          properties: { authorized: { const: false }, status: { const: 'not_authorized' } } },
        { type: 'object', additionalProperties: false,
          required: ['ready', 'configured', 'status', 'collector_tokens', 'expected_exporters',
            'expected_pools', 'active_cgnat_pools', 'enabled_exporters',
            'approved_exporters', 'receiving_exporters',
            'complete_exporters', 'invalid_bound_exporter_tokens',
            'overlapping_required_pool_pairs', 'coverage_status', 'bindings_24h', 'events_24h',
            'open_bindings', 'stale_open_bindings', 'incomplete_metadata_24h',
            'sequence_gap_events_24h', 'reported_lost_records_24h', 'clock_status',
            'max_clock_offset_ms', 'loss_status', 'active_case_holds', 'supported_nat_mode'],
          properties: {
            ready: { type: 'boolean' }, configured: { type: 'boolean' },
            status: { type: 'string', enum: ['receiving', 'incomplete', 'waiting_for_traffic', 'configuration_incomplete', 'not_configured'] },
            collector_tokens: { type: 'integer' }, expected_exporters: { type: 'integer' },
            expected_pools: { type: 'integer' }, active_cgnat_pools: { type: 'integer' },
            enabled_exporters: { type: 'integer' },
            approved_exporters: { type: 'integer' }, receiving_exporters: { type: 'integer' },
            complete_exporters: { type: 'integer' }, invalid_bound_exporter_tokens: { type: 'integer' },
            overlapping_required_pool_pairs: { type: 'integer' },
            coverage_status: { type: 'string', enum: ['complete', 'incomplete', 'not_configured'] },
            last_received_at: nullableString('date-time'), last_device_recorded_at: nullableString('date-time'),
            last_corrected_device_at: nullableString('date-time'),
            coverage_horizon_at: nullableString('date-time'),
            bindings_24h: { type: 'integer' }, events_24h: { type: 'integer' },
            open_bindings: { type: 'integer' }, stale_open_bindings: { type: 'integer' },
            incomplete_metadata_24h: { type: 'integer' }, sequence_gap_events_24h: { type: 'integer' },
            reported_lost_records_24h: { type: 'integer' },
            clock_status: { type: 'string', enum: ['reported', 'incomplete', 'unknown'] },
            max_clock_offset_ms: nullableInteger(), loss_status: { type: 'string', enum: ['clear', 'unresolved'] },
            active_case_holds: { type: 'integer' },
            supported_nat_mode: { const: 'endpoint_independent_tcp_udp_public_tuple' },
          } },
      ] },
      retention: { type: 'object', additionalProperties: false,
        required: ['session_months', 'effective_policies', 'last_run_at', 'last_status',
          'partition_event_enabled', 'event_scheduler_status', 'radius_partitions'], properties: {
          session_months: nullableInteger(), cgnat_months: nullableInteger(),
          effective_policies: { type: 'object', additionalProperties: {
            type: 'object', additionalProperties: false, required: ['value', 'unit'],
            properties: { value: { type: 'integer', minimum: 1 },
              unit: { type: 'string', enum: ['DAY', 'MONTH'] } },
          } },
          last_run_at: nullableString('date-time'), last_status: nullableString(),
          partition_event_enabled: { type: 'boolean' }, event_scheduler_status: nullableString(),
          radius_partitions: { type: 'integer' },
        } },
      caveats: { type: 'array', items: { type: 'string' } },
    },
  };
}

function radiusAccountingRequestSchema() {
  return {
    type: 'object', additionalProperties: false,
    properties: {
      'Acct-Status-Type': { type: 'string', enum: ['Start', 'Interim-Update', 'Stop', 'Accounting-On', 'Accounting-Off'] },
      'User-Name': { type: 'string', maxLength: 64 }, 'Acct-Session-Id': { type: 'string', maxLength: 64 },
      'NAS-IP-Address': { type: 'string', maxLength: 45 }, 'NAS-Port': { type: 'integer', minimum: 0 },
      'NAS-Port-Id': { type: 'string', maxLength: 100 }, 'Called-Station-Id': { type: 'string', maxLength: 100 },
      'Calling-Station-Id': { type: 'string', maxLength: 100 }, 'Framed-IP-Address': { type: 'string', format: 'ipv4' },
      'Framed-IPv6-Prefix': { type: 'string', maxLength: 64 }, 'Acct-Input-Octets': { type: 'integer', minimum: 0 },
      'Acct-Output-Octets': { type: 'integer', minimum: 0 }, 'Acct-Input-Gigawords': { type: 'integer', minimum: 0 },
      'Acct-Output-Gigawords': { type: 'integer', minimum: 0 }, 'Acct-Input-Packets': { type: 'integer', minimum: 0 },
      'Acct-Output-Packets': { type: 'integer', minimum: 0 }, 'Acct-Session-Time': { type: 'integer', minimum: 0 },
      'Acct-Terminate-Cause': { oneOf: [{ type: 'integer', minimum: 1 }, { type: 'string', maxLength: 64 }] },
      'Acct-Delay-Time': { type: 'integer', minimum: 0 },
      'Event-Timestamp': { oneOf: [{ type: 'integer', minimum: 0 }, { type: 'string', description: 'Unix seconds or timezone-qualified ISO-8601 date/time' }] },
    },
    required: ['Acct-Status-Type'],
  };
}

function radiusAccountingIngestResultSchema() {
  return { type: 'object', additionalProperties: false, required: ['ok', 'action'], properties: {
    ok: { const: true }, action: { type: 'string', enum: ['insert', 'update', 'noop'] }, id: nullableInteger(),
    reason: nullableString(), macMove: { type: ['boolean', 'null'] },
    session_instance_id: nullableString(),
  } };
}

function accountingIngestResponses() {
  return {
    200: dataOrRootResponse('RadiusAccountingIngestResult'),
    401: errorResponse('Collector authentication failed'),
    403: errorResponse('Collector authorization failed'),
    422: errorResponse('Invalid or unattributable accounting record'),
  };
}

function dataOrRootResponse(componentName) {
  return { description: 'Accepted or idempotent replay', content: { 'application/json': { schema: { $ref: `#/components/schemas/${componentName}` } } } };
}
function speedMeasurementSchema() {
  return {
    type: 'object',
    required: ['download_mbps', 'upload_mbps'],
    additionalProperties: false,
    properties: {
      download_mbps: { type: 'number', minimum: 0.001 },
      upload_mbps: { type: 'number', minimum: 0.001 },
      latency_ms: { type: 'number', minimum: 0 },
      jitter_ms: { type: 'number', minimum: 0 },
      packet_loss_pct: { type: 'number', minimum: 0, maximum: 100 },
      server_location: { type: 'string', maxLength: 150 },
      notes: { type: 'string', maxLength: 5000 },
    },
  };
}
function commissioningMeasurementBody() {
  return typedJsonBody(
    speedMeasurementSchema(),
    'Technician-measured throughput and optional quality details',
  );
}
function manualCommissioningBody() {
  const schema = speedMeasurementSchema();
  schema.required = [...schema.required, 'reason'];
  schema.properties.reason = { type: 'string', minLength: 5, maxLength: 500 };
  schema.properties.attachment_id = { type: 'integer', minimum: 1, description: 'A screenshot already uploaded to this work order' };
  return typedJsonBody(schema, 'The result typed in by hand, why, and an optional screenshot');
}
function activationBillingBody() {
  return typedJsonBody({
    type: 'object',
    required: ['billing'],
    additionalProperties: false,
    allOf: [{
      if: {
        required: ['billing'],
        properties: { billing: { const: 'create_invoice' } },
      },
      then: { required: ['installation_fee'] },
    }],
    properties: {
      billing: { type: 'string', enum: ['already_paid', 'create_invoice'] },
      installation_fee: { type: 'number', minimum: 0.01 },
      description: { type: 'string', maxLength: 255 },
    },
  }, 'Billing disposition; create_invoice additionally requires installation_fee and invoices.create');
}
function serviceOrderStartResponse() {
  return {
    200: {
      description: 'Started service order with the linked/created contract, provisioning result, and installation work order',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'object',
                required: ['id', 'status'],
                additionalProperties: true,
                properties: {
                  id: { type: 'integer' },
                  status: { type: 'string', enum: ['in_process'] },
                  client_id: { type: ['integer', 'null'] },
                  contract_id: { type: ['integer', 'null'] },
                  contract: { type: 'object', additionalProperties: true },
                  provisioning: { type: 'object', additionalProperties: true },
                  work_order: { type: 'object', additionalProperties: true },
                },
              },
            },
          },
        },
      },
    },
  };
}
function activationStateSchema() {
  return {
    type: 'object',
    required: ['contract_id', 'status', 'can_activate', 'blockers'],
    additionalProperties: true,
    properties: {
      contract_id: { type: 'integer' },
      client_id: { type: 'integer' },
      status: { type: 'string' },
      connection_type: { type: ['string', 'null'] },
      test_window_expires_at: { type: ['string', 'null'], format: 'date-time' },
      test_window_cleanup_pending: { type: 'boolean' },
      service_order_prepared: { type: 'boolean' },
      work_order_prepared: { type: 'boolean' },
      speed_test_recorded: { type: 'boolean' },
      arrival_authorization_pending: { type: 'boolean' },
      document_sync_required: { type: 'boolean' },
      network_retry_available: { type: 'boolean' },
      service_order: { type: ['object', 'null'], additionalProperties: true },
      work_order: { type: ['object', 'null'], additionalProperties: true },
      speed_test: { type: ['object', 'null'], additionalProperties: true },
      documents: { type: 'array', items: { type: 'object', additionalProperties: true } },
      can_activate: { type: 'boolean' },
      blockers: { type: 'array', items: { type: 'string' } },
      invoice: { type: ['object', 'null'], additionalProperties: true },
      network_activation: {
        type: ['object', 'null'],
        additionalProperties: true,
        properties: {
          contract_id: { type: 'integer' },
          nas_pushed: { type: 'boolean' },
          nas_push_error: { type: 'string' },
        },
      },
    },
  };
}
function activationStateResponse(description) {
  return {
    200: {
      description,
      content: {
        'application/json': {
          schema: {
            type: 'object', required: ['data'], properties: { data: activationStateSchema() },
          },
        },
      },
    },
  };
}
function networkRetryResponse() {
  return {
    200: {
      description: 'Idempotent RouterOS activation retry result',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'object',
                required: ['contract_id', 'radius_id', 'nas_id', 'success'],
                properties: {
                  contract_id: { type: 'integer' },
                  service_order_id: { type: ['integer', 'null'] },
                  radius_id: { type: 'integer' },
                  nas_id: { type: 'integer' },
                  success: { type: 'boolean' },
                  error: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  };
}
function commissioningResultResponse(systemControlled) {
  return {
    200: {
      description: systemControlled
        ? 'Recorded speed test and bounded-window shutdown result'
        : 'Recorded speed test; static/non-RADIUS line remains manually controlled',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'object',
                required: ['speed_test'],
                additionalProperties: true,
                properties: {
                  speed_test: { type: 'object', additionalProperties: true },
                  closed: { type: 'boolean' },
                  recorded: { type: 'boolean' },
                  line_state: { type: 'string', enum: ['offline'] },
                  nas_disabled: { type: ['boolean', 'null'] },
                  nas_disable_warning: { type: ['string', 'null'] },
                  disconnect_confirmed: { type: 'boolean' },
                  disconnect_warning: { type: ['string', 'null'] },
                },
              },
            },
          },
        },
      },
    },
  };
}
function testWindowStartResponse() {
  return {
    200: {
      description: 'Bounded temporary-access window state',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'object',
                required: ['contract_id', 'expires_at', 'minutes', 'nas_pushed', 'already_open'],
                additionalProperties: false,
                properties: {
                  contract_id: { type: 'integer' },
                  expires_at: { type: 'string', format: 'date-time' },
                  minutes: { type: 'integer', minimum: 1 },
                  nas_pushed: { type: 'boolean' },
                  already_open: { type: 'boolean' },
                  nas_disabled: { type: ['boolean', 'null'] },
                  nas_disable_warning: { type: ['string', 'null'] },
                },
              },
            },
          },
        },
      },
    },
  };
}
function testWindowEndResponse() {
  return {
    200: {
      description: 'Fail-closed network cleanup result; warnings mean durable automatic retry remains pending',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'object',
                required: ['contract_id', 'closed'],
                additionalProperties: false,
                properties: {
                  contract_id: { type: 'integer' },
                  closed: { type: 'boolean' },
                  prepared: { type: 'boolean' },
                  active: { type: 'boolean' },
                  reopened: { type: 'boolean' },
                  nas_disabled: { type: ['boolean', 'null'] },
                  nas_disable_warning: { type: ['string', 'null'] },
                  disconnect_confirmed: { type: 'boolean' },
                  disconnect_outcome: { type: ['string', 'null'] },
                  disconnect_warning: { type: ['string', 'null'] },
                },
              },
            },
          },
        },
      },
    },
  };
}

function pppoeEventSchema() {
  return {
    type: 'object',
    required: [
      'id', 'organization_id', 'nas_id', 'source_key', 'username', 'mac',
      'stage', 'severity', 'message', 'reason_code', 'logged_at',
    ],
    additionalProperties: false,
    properties: {
      id: { type: 'integer' },
      organization_id: { type: ['integer', 'null'] },
      nas_id: { type: ['integer', 'null'] },
      source_key: { type: ['string', 'null'], pattern: '^[0-9a-f]{64}$' },
      username: { type: ['string', 'null'] },
      mac: { type: ['string', 'null'] },
      stage: { type: 'string', enum: ['PADI', 'PADO', 'PADR', 'PADS', 'PADT', 'LCP', 'IPCP', 'IPV6CP', 'AUTH', 'OTHER'] },
      severity: { type: 'string', enum: ['info', 'warning', 'error'] },
      message: { type: 'string' },
      reason_code: { type: ['string', 'null'] },
      logged_at: { type: 'string', format: 'date-time' },
    },
  };
}

function pppoeAuthFailuresResponse() {
  const countProperties = {
    bad_password: { type: 'integer', minimum: 0 },
    unknown_user: { type: 'integer', minimum: 0 },
    session_limit: { type: 'integer', minimum: 0 },
    no_pool: { type: 'integer', minimum: 0 },
    other: { type: 'integer', minimum: 0 },
  };
  return {
    200: {
      description: 'Tenant-scoped PPPoE authentication failures and reason counts',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            additionalProperties: false,
            properties: {
              data: {
                type: 'object',
                required: ['failures', 'counts', 'total'],
                additionalProperties: false,
                properties: {
                  failures: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: [
                        'username', 'organization_id', 'nas_id', 'authdate',
                        'nas_ip_address', 'calling_station_id', 'reason',
                        'reason_code', 'reply',
                      ],
                      additionalProperties: false,
                      properties: {
                        username: { type: 'string' },
                        organization_id: { type: ['integer', 'null'] },
                        nas_id: { type: ['integer', 'null'] },
                        authdate: { type: 'string', format: 'date-time' },
                        nas_ip_address: { type: ['string', 'null'] },
                        calling_station_id: { type: ['string', 'null'] },
                        reason: { type: 'string' },
                        reason_code: { type: ['string', 'null'] },
                        reply: { type: 'string' },
                      },
                    },
                  },
                  counts: {
                    type: 'object',
                    required: Object.keys(countProperties),
                    properties: countProperties,
                    additionalProperties: { type: 'integer', minimum: 0 },
                  },
                  total: { type: 'integer', minimum: 0 },
                },
              },
            },
          },
        },
      },
    },
  };
}

function pppoeMtuAdvisoriesResponse() {
  return {
    200: {
      description: 'Tenant-scoped PPPoE MTU advisories',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            additionalProperties: false,
            properties: {
              data: {
                type: 'object',
                required: ['advisories'],
                additionalProperties: false,
                properties: {
                  advisories: {
                    type: 'array',
                    items: {
                      type: 'object',
                      required: ['type', 'profile_id', 'profile_name', 'mtu', 'description'],
                      additionalProperties: false,
                      properties: {
                        type: { type: 'string' },
                        profile_id: { type: ['integer', 'null'] },
                        profile_name: { type: ['string', 'null'] },
                        username: { type: ['string', 'null'] },
                        mtu: { type: 'integer' },
                        description: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function pppoeEventsResponse() {
  return {
    200: {
      description: 'Paginated tenant-scoped PPPoE event log',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data', 'meta'],
            additionalProperties: false,
            properties: {
              data: { type: 'array', items: pppoeEventSchema() },
              meta: {
                type: 'object',
                required: ['total', 'page', 'limit'],
                additionalProperties: true,
                properties: {
                  total: { type: 'integer', minimum: 0 },
                  page: { type: 'integer', minimum: 1 },
                  limit: { type: 'integer', minimum: 1, maximum: 100 },
                  totalPages: { type: 'integer', minimum: 0 },
                },
              },
            },
          },
        },
      },
    },
  };
}

function macMoveEventsResponse() {
  return {
    200: {
      description: 'Paginated tenant-scoped MAC move events',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data', 'meta'],
            additionalProperties: false,
            properties: {
              data: {
                type: 'array',
                items: {
                  type: 'object',
                  required: [
                    'id', 'organization_id', 'username', 'old_mac', 'new_mac',
                    'old_nas_id', 'new_nas_id', 'detected_at',
                  ],
                  additionalProperties: false,
                  properties: {
                    id: { type: 'integer' },
                    organization_id: { type: ['integer', 'null'] },
                    username: { type: 'string' },
                    old_mac: { type: ['string', 'null'] },
                    new_mac: { type: ['string', 'null'] },
                    old_nas_id: { type: ['integer', 'null'] },
                    new_nas_id: { type: ['integer', 'null'] },
                    detected_at: { type: 'string', format: 'date-time' },
                  },
                },
              },
              meta: {
                type: 'object',
                required: ['total', 'page', 'limit'],
                additionalProperties: false,
                properties: {
                  total: { type: 'integer', minimum: 0 },
                  page: { type: 'integer', minimum: 1 },
                  limit: { type: 'integer', minimum: 1, maximum: 100 },
                },
              },
            },
          },
        },
      },
    },
  };
}

function pppoeReadinessSourceSchema(extraProperties = {}) {
  return {
    type: 'object',
    required: [
      'status', 'lastReceivedAt', 'events24h', 'detail', 'detailCode',
      'detailParams', ...Object.keys(extraProperties),
    ],
    additionalProperties: false,
    properties: {
      status: { type: 'string', enum: ['ready', 'waiting', 'not_configured', 'error'] },
      lastReceivedAt: { type: ['string', 'null'], format: 'date-time' },
      events24h: { type: 'integer', minimum: 0 },
      detail: { type: 'string' },
      detailCode: {
        type: 'string',
        description: 'Stable localization key for detail; clients may fall back to the English detail string.',
      },
      detailParams: {
        type: 'object',
        description: 'Interpolation values for detailCode (for example authPort, coveredNas, or totalNas).',
        additionalProperties: {
          oneOf: [{ type: 'string' }, { type: 'number' }],
        },
      },
      ...extraProperties,
    },
  };
}

function pppoeReadinessResponse() {
  return {
    200: {
      description: 'Readiness of authentication, RouterOS-event, and accounting telemetry',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            additionalProperties: false,
            properties: {
              data: {
                type: 'object',
                required: ['overall', 'sources'],
                additionalProperties: false,
                properties: {
                  overall: { type: 'string', enum: ['ready', 'partial', 'not_configured'] },
                  sources: {
                    type: 'object',
                    required: ['authentication', 'routerEvents', 'accounting'],
                    additionalProperties: false,
                    properties: {
                      authentication: pppoeReadinessSourceSchema(),
                      routerEvents: pppoeReadinessSourceSchema({
                        coveredNas: { type: 'integer', minimum: 0 },
                        totalNas: { type: 'integer', minimum: 0 },
                        maintenanceNas: {
                          type: 'integer',
                          minimum: 0,
                          description: 'Active MikroTik NAS devices excluded from automated RouterOS PPPoE diagnostics polling/readiness by maintenance mode.',
                        },
                      }),
                      accounting: pppoeReadinessSourceSchema(),
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

function pppoeEventIngestBody() {
  const common = {
    nas_id: { type: 'integer', minimum: 1 },
    logged_at: { type: 'string', format: 'date-time' },
  };
  return typedJsonBody({
    oneOf: [
      {
        type: 'object',
        required: ['nas_id', 'line'],
        additionalProperties: false,
        properties: {
          ...common,
          line: { type: 'string', minLength: 1, maxLength: 8192 },
        },
      },
      {
        type: 'object',
        required: ['nas_id', 'message'],
        additionalProperties: false,
        properties: {
          ...common,
          username: { type: 'string', minLength: 1, maxLength: 64 },
          mac: { type: 'string', pattern: '^[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}$' },
          stage: { type: 'string', enum: ['PADI', 'PADO', 'PADR', 'PADS', 'PADT', 'LCP', 'IPCP', 'IPV6CP', 'AUTH', 'OTHER'] },
          severity: { type: 'string', enum: ['info', 'warning', 'error'] },
          message: { type: 'string', minLength: 1, maxLength: 8192 },
          reason_code: { type: 'string', minLength: 1, maxLength: 50, pattern: '^[A-Za-z0-9_.:-]+$' },
        },
      },
    ],
  }, 'Raw RouterOS line or structured PPPoE event. Tenant ownership is derived from nas_id.');
}

function pppoeEventIngestResponse() {
  return {
    201: {
      description: 'Validated event accepted',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            additionalProperties: false,
            properties: { data: pppoeEventSchema() },
          },
        },
      },
    },
  };
}

function r200(desc) {
  return { 200: { description: desc, content: { 'application/json': { schema: { type: 'object' } } } } };
}

function snmpMetricValueSchema(description) {
  return {
    type: ['number', 'string', 'null'],
    ...(description ? { description } : {}),
  };
}

function snmpMetricRowSchema() {
  const metric = snmpMetricValueSchema;
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'ts', 'interface_id', 'if_in_octets', 'if_out_octets',
      'if_in_errors', 'if_out_errors', 'if_in_discards', 'if_out_discards',
      'cpu_usage', 'memory_usage', 'signal_strength', 'latency_ms',
      'noise_floor_dbm', 'air_util_pct', 'gps_sync_status', 'snr_db',
      'ccq_pct', 'tx_rate_mbps', 'rx_rate_mbps',
    ],
    properties: {
      ts: { type: 'string', format: 'date-time' },
      interface_id: { type: ['string', 'null'] },
      if_in_octets: metric('Cumulative inbound octets; Counter64-capable profiles may return this as a decimal string.'),
      if_out_octets: metric('Cumulative outbound octets; Counter64-capable profiles may return this as a decimal string.'),
      if_in_errors: metric(),
      if_out_errors: metric(),
      if_in_discards: metric(),
      if_out_discards: metric(),
      cpu_usage: metric(),
      memory_usage: metric(),
      signal_strength: metric('Received signal level in dBm.'),
      latency_ms: metric(),
      voltage_mv: metric(),
      temperature_c: metric(),
      fan_speed_rpm: metric(),
      sfp_tx_power_dbm: metric(),
      sfp_rx_power_dbm: metric(),
      sfp_temperature_c: metric(),
      ups_battery_pct: metric(),
      ups_runtime_min: metric(),
      poe_power_mw: metric(),
      humidity_pct: metric(),
      noise_floor_dbm: metric('RF noise floor in dBm.'),
      air_util_pct: metric('Airtime utilization percentage.'),
      gps_sync_status: metric('Raw samples are device status values; rollups expose the bucket average/sync ratio.'),
      snr_db: metric('Signal-to-noise ratio in dB.'),
      ccq_pct: metric('Client connection quality percentage.'),
      tx_rate_mbps: metric('Wireless transmit rate in Mbps.'),
      rx_rate_mbps: metric('Wireless receive rate in Mbps.'),
      uptime_ticks: metric('SNMP TimeTicks in hundredths of a second; raw resolution only.'),
      min_latency_ms: metric(),
      max_latency_ms: metric(),
      min_cpu_usage: metric(),
      max_cpu_usage: metric(),
      sample_count: { type: ['integer', 'null'], minimum: 0 },
    },
  };
}

function snmpMetricsResponses() {
  return {
    200: {
      description: 'Tenant-scoped SNMP time series with a resolution-independent metric shape.',
      content: { 'application/json': { schema: {
        type: 'object',
        additionalProperties: false,
        required: ['data', 'meta'],
        properties: {
          data: { type: 'array', items: { $ref: '#/components/schemas/SnmpMetricRow' } },
          meta: {
            type: 'object',
            additionalProperties: false,
            required: ['device_id', 'resolution', 'lookback_hours', 'interfaces', 'truncated'],
            properties: {
              device_id: { type: 'integer' },
              resolution: { type: 'string', enum: ['raw', '1hr', '1day'] },
              lookback_hours: { type: 'integer', minimum: 1, maximum: 8760 },
              interfaces: { type: 'array', items: { type: 'string' } },
              truncated: { type: 'boolean' },
            },
          },
        },
      } } },
    },
    404: errorResponse('Device not found in the caller organization'),
    422: errorResponse('Invalid or missing device_id'),
  };
}

function systemVersionSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'release_version', 'running_sha', 'latest_sha',
      'update_available', 'check_enabled', 'checked_at',
    ],
    properties: {
      release_version: { type: ['string', 'null'], description: 'Installed semantic release version.' },
      channel: { type: 'string', enum: ['stable', 'beta', 'alpha', 'main'], description: 'The channel redeploy follows (VIGABSS_CHANNEL): official releases only, also betas and release candidates, every release, or unreleased builds.' },
      channel_pending: { type: ['string', 'null'], enum: ['stable', 'beta', 'alpha', null], description: 'A channel asked for that the host agent has not written yet.' },
      no_release_on_channel: { type: 'boolean', description: 'The stable or beta channel has no release of its kind yet.' },
      running_sha: { type: ['string', 'null'], description: 'Commit baked into the running image, when built by CI.' },
      latest_sha: { type: ['string', 'null'], description: "Commit of the channel's newest build (newest v* tag, or main), when reachable." },
      latest_release: { type: ['string', 'null'], description: 'Newest v* release tag the channel allows.' },
      update_available: { type: 'boolean' },
      check_enabled: { type: 'boolean' },
      checked_at: { type: ['string', 'null'], format: 'date-time' },
      refreshing: { type: 'boolean', description: 'A background refresh is running; poll again shortly.' },
    },
  };
}

function dataResponses(componentName, status = 200) {
  return {
    [status]: {
      description: status === 201 ? 'Created' : (status === 202 ? 'Accepted' : 'Success'),
      content: { 'application/json': { schema: {
        type: 'object', additionalProperties: false, required: ['data'],
        properties: { data: { $ref: `#/components/schemas/${componentName}` } },
      } } },
    },
  };
}

function arrayDataResponses(componentName) {
  return {
    200: {
      description: 'Success',
      content: { 'application/json': { schema: {
        type: 'object', additionalProperties: false, required: ['data'],
        properties: {
          data: { type: 'array', items: { $ref: `#/components/schemas/${componentName}` } },
        },
      } } },
    },
  };
}

function trapForwardingRuleSafeSchema() {
  return {
    type: 'object', additionalProperties: false,
    required: ['id', 'name', 'is_active', 'target_type', 'target_display', 'target_display_code', 'target_needs_attention', 'configuration_reviewed', 'transform_supported'],
    properties: {
      id: { type: 'integer' }, organization_id: nullableInteger(), name: { type: 'string', maxLength: 200 },
      match_trap_type: nullableString(),
      match_source_ip: { oneOf: [{ type: 'string', format: 'ipv4', maxLength: 15 }, { type: 'null' }] },
      match_oid_prefix: nullableString(),
      is_active: { type: 'boolean' }, target_type: { type: ['string', 'null'], enum: ['url', 'email', 'webhook', null] },
      target_display: { type: ['string', 'null'] },
      target_display_code: { type: 'string', enum: ['direct_https_url', 'email_recipient', 'registered_webhook', 'review_destination'] },
      target_needs_attention: { type: 'boolean' },
      configuration_reviewed: { type: 'boolean' }, transform_supported: { type: 'boolean', const: false },
      last_delivery_status: { type: ['string', 'null'], enum: ['pending', 'processing', 'retrying', 'success', 'dead_letter', 'cancelled', null] },
      last_delivery_at: nullableString('date-time'), last_error: nullableString(), last_delivery_is_test: { type: 'boolean' },
      created_at: nullableString('date-time'), updated_at: nullableString('date-time'), deleted_at: nullableString('date-time'),
    },
  };
}

function trapForwardingEditableConfigurationSchema() {
  return {
    type: 'object', additionalProperties: false, required: ['id', 'forward_to_url', 'forward_to_email', 'forward_to_webhook_id'],
    properties: {
      id: { type: 'integer' }, forward_to_url: nullableString('uri'),
      forward_to_email: nullableString('email'), forward_to_webhook_id: nullableInteger(),
    },
  };
}

function trapForwardingDestinationSchema() {
  return {
    type: 'object', additionalProperties: false, required: ['id', 'label', 'url'],
    properties: { id: { type: 'integer' }, label: { type: 'string' }, url: { type: 'string', format: 'uri' } },
  };
}

function trapForwardingDeliverySchema() {
  return {
    type: 'object', additionalProperties: false,
    required: ['id', 'target_type', 'is_test', 'status', 'attempt_number', 'max_attempts'],
    properties: {
      id: { type: 'integer' }, trap_id: nullableInteger(), target_type: { type: 'string', enum: ['url', 'email', 'webhook'] },
      is_test: { type: 'boolean' }, status: { type: 'string', enum: ['pending', 'processing', 'retrying', 'success', 'dead_letter', 'cancelled'] },
      attempt_number: { type: 'integer', minimum: 0 }, max_attempts: { type: 'integer', minimum: 1, maximum: 11 },
      recovery_count: { type: 'integer', minimum: 0, maximum: 1 },
      http_status_code: nullableInteger(), response_time_ms: nullableInteger(), last_error: nullableString(),
      next_attempt_at: nullableString('date-time'), delivered_at: nullableString('date-time'),
      created_at: nullableString('date-time'), updated_at: nullableString('date-time'),
    },
  };
}

function trapForwardingTestDeliverySchema() {
  return {
    type: 'object', additionalProperties: false, required: ['id', 'status', 'is_test'],
    properties: { id: { type: 'integer' }, status: { type: 'string', enum: ['pending'] }, is_test: { type: 'boolean', const: true } },
  };
}

const ADDRESS_SOURCES = ['network', 'pool', 'device', 'nas', 'tunnel'];

function ipNetworkSchema() {
  return {
    type: 'object', required: ['id', 'cidr'],
    properties: { id: { type: 'integer' }, cidr: { type: 'string', example: '10.20.0.0/16' }, name: { type: ['string', 'null'] }, created_at: { type: 'string', format: 'date-time' } },
  };
}

function ownIpNetworksSchema() {
  return {
    type: 'object', required: ['networks', 'conflicts'],
    properties: {
      networks: { type: 'array', items: { $ref: '#/components/schemas/IpNetwork' } },
      conflicts: {
        type: 'array', description: 'Records of this organization whose addresses it does not hold: another organization had them first, or the install operator released them',
        items: {
          type: 'object', required: ['id', 'cidr', 'source', 'status'],
          properties: { id: { type: 'integer' }, cidr: { type: 'string' }, source: { type: 'string', enum: ADDRESS_SOURCES }, source_id: { type: ['integer', 'null'] }, status: { type: 'string', enum: ['duplicate', 'released'] } },
        },
      },
    },
  };
}

function addressRangesSchema() {
  const base = {
    id: { type: 'integer' }, cidr: { type: 'string' }, source: { type: 'string', enum: ADDRESS_SOURCES },
    organization_id: { type: 'integer' }, organization_name: { type: 'string' },
  };
  return {
    type: 'object', required: ['ranges', 'total', 'duplicates'],
    properties: {
      ranges: { type: 'array', description: 'Up to 200 ranges; those inside a larger one of the same organization are left out', items: { type: 'object', required: Object.keys(base), properties: { ...base, name: { type: ['string', 'null'] }, created_at: { type: 'string', format: 'date-time' } } } },
      total: { type: 'integer' },
      duplicates: { type: 'array', description: 'Records whose addresses another organization already had', items: { type: 'object', required: Object.keys(base), properties: { ...base, held_by: { type: ['string', 'null'] } } } },
    },
  };
}

function trapForwardingReadinessSchema() {
  return {
    type: 'object', additionalProperties: false, required: ['ready', 'status', 'reason', 'ingest'],
    properties: {
      ready: { type: 'boolean' }, status: { type: 'string', enum: ['ready', 'unavailable'] },
      reason: { type: ['string', 'null'], enum: ['primary_schema_unavailable', 'listener_not_ready', 'invalid_port', 'invalid_bind_ip', 'bind_failed', 'isolated_tenant_attribution_unsupported', 'source_attribution_unavailable', 'feature_disabled', null] },
      ingest: {
        oneOf: [{
          type: 'object', additionalProperties: false,
          required: ['usage_date', 'trap_count', 'trap_limit', 'varbind_bytes', 'varbind_byte_limit', 'delivery_count', 'delivery_limit', 'metadata_only_count', 'dropped_trap_count', 'forwarding_skipped_count'],
          properties: {
            usage_date: { type: ['string', 'null'], format: 'date' },
            trap_count: { type: 'integer', minimum: 0 }, trap_limit: { type: 'integer', minimum: 0 },
            varbind_bytes: { type: 'integer', minimum: 0 }, varbind_byte_limit: { type: 'integer', minimum: 0 },
            delivery_count: { type: 'integer', minimum: 0 }, delivery_limit: { type: 'integer', minimum: 0 },
            metadata_only_count: { type: 'integer', minimum: 0 },
            dropped_trap_count: { type: 'integer', minimum: 0 },
            forwarding_skipped_count: { type: 'integer', minimum: 0 },
          },
        }, { type: 'null' }],
      },
    },
  };
}

function webhookSafeSchema() {
  return {
    type: 'object', additionalProperties: false,
    required: ['id', 'is_active', 'has_secret', 'url_configured', 'target_display_code'],
    properties: {
      id: { type: 'integer' }, organization_id: nullableInteger(),
      events: { oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'string' }] },
      description: nullableString(), max_retries: nullableInteger(), timeout_seconds: nullableInteger(),
      is_active: { type: 'boolean' }, has_secret: { type: 'boolean' }, url_configured: { type: 'boolean' },
      target_display_code: { type: 'string', const: 'configured_https_endpoint' },
      created_at: nullableString('date-time'), updated_at: nullableString('date-time'), deleted_at: nullableString('date-time'),
    },
  };
}

function webhookEditableConfigurationSchema() {
  return {
    type: 'object', additionalProperties: false, required: ['id', 'url'],
    properties: { id: { type: 'integer' }, url: { type: 'string', format: 'uri', pattern: '^https://' } },
  };
}

function snmpTrapMetadataSchema() {
  return {
    type: 'object', additionalProperties: false, required: ['id', 'source_ip', 'trap_type'],
    properties: {
      id: { type: 'integer' }, organization_id: nullableInteger(), device_id: nullableInteger(), device_name: nullableString(),
      source_ip: { type: 'string' }, trap_type: { type: 'string' }, trap_oid: nullableString(), snmp_version: nullableInteger(),
      varbinds_truncated: { type: 'boolean' },
      varbinds_original_count: { type: 'integer', minimum: 0, maximum: 65535 },
      varbinds_truncation_reason: {
        type: ['string', 'null'],
        enum: ['count_limit', 'size_limit', 'count_and_size_limit', 'daily_byte_quota', null],
      },
      is_acknowledged: { type: 'boolean' }, acknowledged_by: nullableInteger(), acknowledged_by_name: nullableString(),
      acknowledged_at: nullableString('date-time'), received_at: nullableString('date-time'),
    },
  };
}

function snmpTrapDetailSchema() {
  const metadata = snmpTrapMetadataSchema();
  return {
    ...metadata,
    required: [
      ...metadata.required,
      'varbinds',
      'varbinds_truncated',
      'varbinds_original_count',
      'varbinds_truncation_reason',
    ],
    properties: {
      ...metadata.properties,
      varbinds: { type: 'array', maxItems: 64, items: {
        type: 'object', additionalProperties: false, required: ['oid', 'type', 'value'],
        properties: {
          oid: { type: 'string', maxLength: 255 },
          type: { oneOf: [{ type: 'integer' }, { type: 'string', maxLength: 32 }, { type: 'null' }] },
          value: { type: ['string', 'null'], maxLength: 512, description: 'At most 512 UTF-8 bytes when non-null.' },
          truncated: { type: 'boolean' },
        },
      } },
    },
  };
}

function snmpTrapAcknowledgementSchema() {
  return {
    type: 'object', additionalProperties: false, required: ['acknowledged'],
    properties: { acknowledged: { type: 'boolean' } },
  };
}
function mxContractEnvironmentResponse(includeActiveSource) {
  const properties = {
    contract_environment: { type: 'string', enum: ['sandbox', 'production'] },
  };
  if (includeActiveSource) {
    properties.active_contract_source_id = { type: 'integer', minimum: 1 };
  }
  return {
    200: {
      description: 'Current MX adhesion-contract environment',
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['data'],
            properties: {
              data: {
                type: 'object',
                required: Object.keys(properties),
                properties,
              },
            },
          },
        },
      },
    },
  };
}
function r201(desc) {
  return { 201: { description: desc, content: { 'application/json': { schema: { type: 'object' } } } } };
}
function r202(desc) {
  return { 202: { description: desc, content: { 'application/json': { schema: { type: 'object' } } } } };
}
function r204() {
  return { 204: { description: 'No content' } };
}
function r200File(mime) {
  return { 200: { description: 'File download', content: { [mime]: { schema: { type: 'string', format: 'binary' } } } } };
}
function gatewayIdParam() {
  return { name: 'gatewayId', in: 'path', required: true, schema: { type: 'integer' }, description: 'payment_gateways.id whose webhook secret verifies this event' };
}
// Error responses for the fail-closed payment-webhook receivers.
function webhookErrorResponses() {
  return {
    400: { description: 'Malformed webhook payload (WEBHOOK_INVALID_PAYLOAD)' },
    401: { description: 'Invalid webhook signature (WEBHOOK_SIGNATURE_INVALID)' },
    503: { description: 'Signature verification not configured (WEBHOOK_NOT_CONFIGURED)' },
  };
}
const AUDIT_ACTION_CATEGORIES = require('./auditActions').CATEGORIES.slice();
const LOGIN_IP_BLOCK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'ip_address', 'source', 'failures', 'refused_count', 'blocked_until', 'note', 'created_by', 'lifted_at', 'lifted_by', 'created_at', 'active'],
  properties: {
    id: { type: 'integer' },
    ip_address: { type: 'string' },
    source: { type: 'string', enum: ['auto', 'manual'] },
    failures: { type: 'integer' },
    refused_count: { type: 'integer' },
    blocked_until: { type: ['string', 'null'], format: 'date-time', description: 'null: until lifted' },
    note: { type: ['string', 'null'] },
    created_by: { type: ['integer', 'null'] },
    lifted_at: { type: ['string', 'null'], format: 'date-time' },
    lifted_by: { type: ['integer', 'null'] },
    created_at: { type: 'string', format: 'date-time' },
    active: { type: 'boolean' },
  },
};
function idParam() {
  return { name: 'id', in: 'path', required: true, schema: { type: 'integer' } };
}
function auditScopeParam() {
  return { name: 'scope', in: 'query', required: false, schema: { type: 'string', enum: ['organization', 'install'], default: 'organization' }, description: 'install: events with no organization (install operator only)' };
}
function searchParam() {
  return { name: 'search', in: 'query', required: false, schema: { type: 'string' }, description: 'Search filter' };
}
function localeParam() {
  return { name: 'locale', in: 'query', required: false, schema: { type: 'string', enum: ['en', 'es'], default: 'en' }, description: 'PDF language' };
}
function pageParam() {
  return { name: 'page', in: 'query', required: false, schema: { type: 'integer' } };
}
function limitParam() {
  return { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } };
}

/**
 * Generate standard CRUD paths for a resource.
 */
// Row schemas for the billing, ticket and contract reads (FE-23): the columns
// come from database/schema.sql (tableRowSchema), plus the fields the routes
// join in.
function billingRowSchemas() {
  const nullableString = { type: ['string', 'null'] };
  const withFields = (schema, properties) => ({ ...schema, properties: { ...schema.properties, ...properties } });
  return {
    Invoice: withFields(tableRowSchema('invoices'), {
      period_start: { type: ['string', 'null'], format: 'date-time', description: 'GET /invoices/{id}: the billing period the invoice was generated for' },
      period_end: { type: ['string', 'null'], format: 'date-time' },
    }),
    InvoiceItem: withFields(tableRowSchema('invoice_items'), {
      tax_rate: { type: ['string', 'null'], format: 'decimal', description: 'The line tax rate as a fraction (the line\'s tax_rates row, else the invoice rate)' },
    }),
    Payment: withFields(tableRowSchema('payments'), {
      reseller_name: { type: ['string', 'null'], description: 'List and get: the reseller that collected the payment in the reseller app (reseller_id)' },
    }),
    PaymentAllocation: withFields(tableRowSchema('payment_allocations'), {
      payment_amount: { type: 'string', format: 'decimal' },
      payment_method: nullableString,
      payment_date: { type: ['string', 'null'], format: 'date-time' },
    }),
    CreditNote: withFields(tableRowSchema('credit_notes'), {
      cfdi_document_id: { type: ['integer', 'null'], description: 'List only: the live CFDI of the note' },
      cfdi_uuid: nullableString,
      cfdi_sat_status: nullableString,
    }),
    Ticket: tableRowSchema('tickets'),
    Contract: tableRowSchema('contracts'),
  };
}

/** The `{ data, meta }` page every crudController-style list answers with. */
function listEnvelopeResponse(componentName) {
  return {
    description: 'Paginated result',
    content: { 'application/json': { schema: {
      type: 'object', required: ['data', 'meta'],
      properties: {
        data: { type: 'array', items: { $ref: `#/components/schemas/${componentName}` } },
        meta: {
          type: 'object', required: ['total', 'page', 'limit', 'totalPages'],
          properties: {
            total: { type: 'integer', minimum: 0 },
            page: { type: 'integer', minimum: 1 },
            limit: { type: 'integer', minimum: 1 },
            totalPages: { type: 'integer', minimum: 0 },
          },
        },
      },
    } } },
  };
}

/** Add query parameters to the list operation of a crudPaths() resource. */
/** ?date_from=&date_to= of a list: business days, both included (BaseModel.dateFilter). */
function dateRangeParams(what) {
  return [
    { name: 'date_from', in: 'query', required: false, schema: { type: 'string', format: 'date' }, description: `Only rows from this day on, by ${what}` },
    { name: 'date_to', in: 'query', required: false, schema: { type: 'string', format: 'date' }, description: `Only rows up to and including this day, by ${what}` },
  ];
}
const clientFilterParam = () => ({ name: 'client_id', in: 'query', required: false, schema: { type: 'integer' }, description: 'Only rows of this client' });

function withListParams(paths, params) {
  const [list] = Object.keys(paths);
  paths[list].get.parameters = [...(paths[list].get.parameters || []), ...params];
  return paths;
}

/** Type the list and get responses of a crudPaths() resource with its row schema. */
function withRowResponses(paths, componentName) {
  const [list, item] = Object.keys(paths);
  paths[list].get.responses = { 200: listEnvelopeResponse(componentName) };
  paths[item].get.responses = { 200: dataResponse(componentName) };
  return paths;
}

// Path-level override for the few endpoints served at the server root rather
// than under /api/v1 (Prometheus scrape, TR-069 ACS).
const ROOT_SERVERS = [{ url: '/', description: 'Served at the server root, outside /api/v1' }];

// `omit` drops operations the router deliberately does not serve, e.g. 'get'
// (the single-record read) or 'delete' for regulatory evidence that is never
// deleted. openapiOperationsServed.test.js fails on any documented operation
// Express does not serve.
function crudPaths(basePath, tag, modelName, requestSchemas = {}, { omit = [] } = {}) {
  const createBody = requestSchemas.create
    ? typedJsonBody({ $ref: `#/components/schemas/${requestSchemas.create}` }, `Create ${modelName}`)
    : jsonBody(modelName);
  const updateBody = requestSchemas.update
    ? typedJsonBody({ $ref: `#/components/schemas/${requestSchemas.update}` }, `Update ${modelName}`)
    : jsonBody(modelName);
  const paths = {
    [`/${basePath}`]: {
      get: { tags: [tag], summary: `List ${basePath}`, operationId: `list${modelName}s`, security: [{ bearerAuth: [] }], parameters: [pageParam(), limitParam()], responses: r200(`${modelName}[]`) },
      post: { tags: [tag], summary: `Create a ${modelName}`, operationId: `create${modelName}`, security: [{ bearerAuth: [] }], requestBody: createBody, responses: r201(modelName) },
    },
    [`/${basePath}/{id}`]: {
      get: { tags: [tag], summary: `Get a ${modelName}`, operationId: `get${modelName}`, security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r200(modelName) },
      put: { tags: [tag], summary: `Update a ${modelName}`, operationId: `update${modelName}`, security: [{ bearerAuth: [] }], parameters: [idParam()], requestBody: updateBody, responses: r200(modelName) },
      delete: { tags: [tag], summary: `Delete a ${modelName}`, operationId: `delete${modelName}`, security: [{ bearerAuth: [] }], parameters: [idParam()], responses: r204() },
    },
  };
  for (const method of omit) delete paths[`/${basePath}/{id}`][method];
  return paths;
}

/**
 * Convert a VigaBSS validation schema to OpenAPI schema format.
 */
function convertSchemaToOpenApi(schema) {
  const properties = {};
  const required = [];

  for (const [field, rules] of Object.entries(schema)) {
    const prop = {};

    switch (rules.type) {
      case 'number': prop.type = 'number'; break;
      case 'email': prop.type = 'string'; prop.format = 'email'; break;
      case 'boolean': prop.type = 'boolean'; break;
      case 'object': {
        prop.type = 'object';
        if (rules.properties) prop.properties = rules.properties;
        if (rules.requiredProperties) prop.required = rules.requiredProperties;
        break;
      }
      default: prop.type = 'string';
    }
    // A field validate() cannot type (it has no union type) documents its
    // accepted JSON types here; the route checks the shape.
    if (Array.isArray(rules.types)) prop.type = rules.types;

    if (rules.min !== undefined) prop.minimum = rules.min;
    if (rules.max !== undefined) prop.maximum = rules.max;
    if (rules.enum) prop.enum = rules.enum;
    if (rules.pattern) {
      prop.pattern = rules.pattern instanceof RegExp ? rules.pattern.source : rules.pattern;
    }
    if (rules.format) prop.format = rules.format;
    if (rules.nullable) prop.type = [prop.type, 'null'];
    if (rules.required) required.push(field);

    properties[field] = prop;
  }

  return {
    type: 'object',
    properties,
    ...(required.length > 0 && { required }),
  };
}

/**
 * Mount OpenAPI spec endpoint on an Express app.
 */
// Pinned: an unpinned @5 range would load whatever unpkg serves today.
const SWAGGER_UI_ORIGIN = 'https://unpkg.com';
const SWAGGER_UI_BASE = `${SWAGGER_UI_ORIGIN}/swagger-ui-dist@5.17.14`;

function mountApiDocs(app) {
  const spec = generateSpec();

  app.get('/api/docs/openapi.json', (_req, res) => {
    res.json(spec);
  });

  // The app-wide CSP (script-src 'self') blocked Swagger UI's unpkg assets and
  // its inline bootstrap, so /api/docs was blank (SEC-15). This page gets its
  // own policy: the pinned unpkg assets and the request nonce for the inline
  // script. Swagger UI sets inline styles, so styles allow 'unsafe-inline' here.
  app.get('/api/docs', (_req, res) => {
    const nonce = res.locals.cspNonce;
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      `script-src 'self' ${SWAGGER_UI_ORIGIN} 'nonce-${nonce}'`,
      `style-src 'self' ${SWAGGER_UI_ORIGIN} 'unsafe-inline'`,
      "img-src 'self' data:",
      "connect-src 'self'",
      "font-src 'self' data:",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '));
    res.send(`<!DOCTYPE html>
<html><head><title>${product.displayName} API Docs</title>
<link rel="stylesheet" href="${SWAGGER_UI_BASE}/swagger-ui.css" />
</head><body>
<div id="swagger-ui"></div>
<script src="${SWAGGER_UI_BASE}/swagger-ui-bundle.js"></script>
<script nonce="${nonce}">SwaggerUIBundle({ url: '/api/docs/openapi.json', dom_id: '#swagger-ui' });</script>
</body></html>`);
  });
}

module.exports = { generateSpec, convertSchemaToOpenApi, mountApiDocs };
