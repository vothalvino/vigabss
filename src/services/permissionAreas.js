// =============================================================================
// Permission areas — the map behind the simple user-group editor
// =============================================================================
// Every permission belongs to one AREA and, inside it, to one of:
//   see     — looking only
//   manage  — creating and changing
//   a SWITCH — a sensitive action that "Manage" never includes on its own
//              (deleting, exporting, approving, restarting equipment, the
//              audit log, the report on each technician's work)
// The simple editor (Settings → User groups) offers one row per area with
// No access / See / Manage plus the switches, and turns that choice into
// the exact permission list with expand(). describe() goes the other way:
// it reads a permission list back into a level per area, or 'custom' when
// the list matches no level (a group edited in the detailed view).
//
// A permission is classified by the first segment of its slug (PREFIX_AREA),
// with OVERRIDES for single slugs that belong elsewhere. A new permission
// whose prefix is not listed has NO area: tests/permissionAreas.test.js fails
// until it is added here, so nothing reaches a release unassigned.
//
// The area 'fenced' holds what the simple editor never touches: the reseller,
// collector and carrier apps (their groups are fenced logins, not staff
// roles) and a person's own passkeys. Those grants are carried through a
// save unchanged.
// =============================================================================
'use strict';

const AREAS = [
  'clients', 'billing', 'cashier', 'tickets', 'work_orders', 'devices',
  'network_security', 'monitoring', 'inventory', 'reports', 'resellers', 'settings',
];

const SWITCHES = ['delete', 'export', 'approve', 'restart', 'audit_log', 'technicians_report'];

const FENCED = 'fenced';

const words = (s) => s.trim().split(/\s+/);

const AREA_PREFIXES = {
  clients: words(`
    clients contracts contract_templates_mx leads quotes interactions follow_ups surveys winback
    lifecycle service_orders signed_documents document_templates identity_verification
    subscriber_consents dnd campaigns message_outbox sms portal_kb portal_push
    portal_service_requests service_modification_notices files churn_scores plans
    plan_access_windows`),
  billing: words(`
    billing billing_adjustments chargebacks invoices invoice_settings late_fees
    payment_plans payment_reminders payments payment_transactions
    refund_requests cfdi_documents credit_notes facturas_publicas recurring_payment_profiles
    tax_rates tax_rules suspension_rules promotions expenses revenue_summary data_packs
    data_pack_purchases data_rollover`),
  cashier: words('cash_reconciliation'),
  tickets: words(`
    tickets ticket_attachments ticket_relations ticket_time_logs support escalations
    billing_disputes sla_definitions ai`),
  work_orders: words(`
    work_orders work_order_attachments work_order_materials installations jobs
    technician_tracking speed_tests subscriber_speed_tests`),
  devices: words(`
    devices device_groups device_config_backups device_command_executions cpe_devices
    cpe_diagnostics cpe_firmware_campaigns cpe_firmware_versions cpe_lifecycle_history
    cpe_mappings cpe_parameters cpe_profiles cpe_session_logs cpe_tasks network nas
    dhcp_reservations dhcp_servers ip_pools ip_assignments nat_pools ptr_records ra_guard
    router_driver_configs transition_mechanisms ipv6 vlans pppoe pppoe_events
    pppoe_service_profiles radius radius_account_routes subscriber_certificates walled_garden
    bandwidth_test_servers dscp_marking_policies interface_qos_policies
    mpls_vlan_prioritization protocol_shaping_rules quality_classes queue_tree_nodes
    rate_limit_templates ap_channel_plans ap_commands ap_sectors link_failover link_planning
    ptp_links wireless_channels wireless_speed_profiles olt_management olt_ports olt_splitters
    onu_firmware_jobs onu_management onu_migration_jobs onu_omci_configs onu_profiles
    onu_whitelist odf_cross_connects odf_frames odf_ports otdr_tests sfp_inventory fiber_routes
    config_backup_schedules config_compliance config_deployments config_templates snmp_profiles
    sites service_areas coverage_zones network_links wireguard automation_rules
    automation_scripts batch_jobs provisioning_pipelines remediation_rules script_executions
    scheduled_tasks discovery_scans poller_nodes polling_configs trap_forwarding geofences
    rural_coverage numbering_blocks number_portability phone_number_inventory cgnat_attribution
    connection_logs ip_attribution`),
  network_security: words(`
    firewall_rules ddos_protection blackhole_routes dns_blocklists cpe_security_scans`),
  monitoring: words(`
    noc noc_ai network_health outages alert_channels alert_escalations alert_suppression
    maintenance_windows snmp_metrics snmp_traps topology poller_performance rf_metrics
    wireless_clients spectrum_scans analytics_anomalies mapping`),
  inventory: words('inventory assets purchase_orders vendors rma cpe_inventory'),
  reports: words(`
    reports custom_reports dashboard_widgets ift_statistical_reports snii_reporting
    regulatory_filings concession_titles uso_obligations gov_data_requests dsar_requests`),
  resellers: words(`
    resellers reseller_bandwidth_quotas reseller_billing_entities reseller_commissions
    reseller_ip_pool_allocations reseller_olt_port_assignments reseller_plan_prices
    reseller_ledger reseller_settlements cash_bags carriers point_logins`),
  settings: words(`
    settings email_settings backup_settings menu_templates users roles organizations
    admin_ip_allowlist api_key_rate_limits data_masking encryption_keys login_ip_blocks
    password_policy secure_deletion integration_connections integration_providers
    integration_sync_logs api_tokens webhooks pac_providers csd_certificates payment_gateways
    data_residency audit_export audit_logs report_access_logs`),
  [FENCED]: words('reseller_app reseller_portal carrier_app webauthn'),
};

const PREFIX_AREA = new Map();
for (const [area, prefixes] of Object.entries(AREA_PREFIXES)) {
  for (const prefix of prefixes) PREFIX_AREA.set(prefix, area);
}

// Single slugs that do not follow their prefix.
const OVERRIDES = {
  // Setting up the AI provider and its policy is system configuration; drafting
  // replies and saved phrases stay with tickets.
  'ai.providers.read': { area: 'settings', level: 'see' },
  'ai.providers.write': { area: 'settings', level: 'manage' },
  'ai.policy.read': { area: 'settings', level: 'see' },
  'ai.policy.write': { area: 'settings', level: 'manage' },
  // The WireGuard server itself is system configuration; peers are network work.
  'wireguard.peers.admin': { area: 'settings', level: 'manage' },
  'wireguard.assignments.manage': { area: 'settings', level: 'manage' },
  // Balances shown on a ticket are billing data.
  'tickets.view_billing': { area: 'billing', level: 'see' },
  // Sensitive actions that have their own switch.
  'devices.reboot': { area: 'devices', level: 'restart' },
  'audit_logs.view': { area: 'settings', level: 'audit_log' },
  'reports.technicians': { area: 'reports', level: 'technicians_report' },
  // Running a report is looking at data, not changing anything.
  'reports.generate': { area: 'reports', level: 'see' },
  'custom_reports.execute': { area: 'reports', level: 'see' },
};

// Final slug segments that only look.
const SEE_ACTIONS = new Set([
  'view', 'read', 'dashboard', 'summary', 'health', 'utilization', 'binding_report',
  'power_budget', 'interfaces', 'top_talkers', 'impact_analysis', 'customer_locations',
  'fiber_routes', 'infrastructure', 'layer_switch', 'feedback', 'diagnostics', 'tax_reports',
]);
const EXPORT_ACTIONS = new Set(['export', 'cdr_export', 'download']);
const APPROVE_ACTIONS = new Set(['approve', 'review', 'process']);

/**
 * Where a permission sits: { area, level } with level one of
 * 'see' | 'manage' | a SWITCHES key, or null when its prefix is not mapped.
 */
function classify(slug) {
  if (OVERRIDES[slug]) return { ...OVERRIDES[slug] };
  const dot = slug.indexOf('.');
  const prefix = dot === -1 ? slug : slug.slice(0, dot);
  const area = PREFIX_AREA.get(prefix);
  if (!area) return null;
  const action = slug.slice(slug.lastIndexOf('.') + 1);
  let level = 'manage';
  if (SEE_ACTIONS.has(action)) level = 'see';
  else if (action === 'delete') level = 'delete';
  else if (EXPORT_ACTIONS.has(action)) level = 'export';
  else if (APPROVE_ACTIONS.has(action)) level = 'approve';
  return { area, level };
}

// What an area brings along from OTHER areas, by level. "see" entries are
// what its pages need to load at all (a group with the monitoring pages but
// no device list sees empty screens); "manage" entries are the everyday
// actions of that job that live in a neighbouring area (support staff log
// calls and correct a customer's phone number without managing contracts).
// Never a delete, export or approve action: those stay behind the switches.
const EXTRAS = {
  clients: { see: [], manage: [] },
  billing: { see: ['clients.view', 'contracts.view'], manage: [] },
  cashier: { see: ['clients.view', 'invoices.view', 'payments.view'], manage: [] },
  tickets: {
    see: ['clients.view', 'contracts.view'],
    manage: [
      'clients.update', 'leads.view', 'leads.create', 'leads.update',
      'service_orders.view', 'service_orders.create', 'service_orders.update',
      'interactions.view', 'interactions.create', 'interactions.update',
      'follow_ups.view', 'follow_ups.create', 'follow_ups.update',
      'surveys.view', 'surveys.create', 'surveys.update', 'dnd.view', 'dnd.update',
      'files.view', 'files.create', 'sms.view', 'sms.send',
      'work_orders.view', 'work_orders.create', 'work_orders.update',
      'work_order_attachments.view', 'work_order_attachments.create',
      'work_order_materials.view', 'work_order_materials.create',
    ],
  },
  work_orders: {
    see: ['clients.view', 'contracts.view', 'devices.view'],
    manage: [
      'tickets.view', 'tickets.comment', 'ticket_attachments.view', 'ticket_attachments.create',
      'ticket_time_logs.view', 'ticket_time_logs.manage',
      'signed_documents.view', 'signed_documents.create', 'signed_documents.sign',
      'files.view', 'files.create', 'service_orders.view', 'service_orders.update',
      'follow_ups.view', 'follow_ups.update',
      'portal_service_requests.view', 'portal_service_requests.update',
    ],
  },
  devices: { see: ['clients.view', 'contracts.view'], manage: [] },
  network_security: { see: [], manage: [] },
  monitoring: { see: ['devices.view', 'device_groups.view', 'sites.view', 'network_links.view'], manage: [] },
  inventory: { see: [], manage: [] },
  reports: { see: [], manage: [] },
  resellers: { see: [], manage: [] },
  settings: { see: [], manage: [] },
};

// Held by every staff group the simple editor saves, whatever its rows say:
// the staff list for assigning tickets and work orders, and the dashboard.
const ALWAYS = ['users.view', 'dashboard_widgets.view'];

// The delete, export and approve switches reach only the areas the group can
// already work in: delete and approve where it has Manage, export where it
// has See or Manage.
const SWITCH_NEEDS = { delete: 'manage', export: 'see', approve: 'manage' };
const SCOPED = Object.keys(SWITCH_NEEDS);
const SINGLE = SWITCHES.filter((k) => !SCOPED.includes(k));

const RANK = { none: 0, see: 1, manage: 2 };

/** The slugs areas at these levels bring along from other areas. */
function broughtAlong(areas) {
  const out = new Set();
  for (const area of AREAS) {
    const rank = RANK[areas[area]] || 0;
    if (rank >= 1) for (const s of EXTRAS[area].see) out.add(s);
    if (rank >= 2) for (const s of EXTRAS[area].manage) out.add(s);
  }
  return out;
}

/**
 * The permission list a simple choice stands for.
 * @param {{areas: Object<string,'none'|'see'|'manage'|'custom'>, switches: Object<string,boolean|null>}} choice
 * @param {string[]} catalogue every permission slug that exists
 * @param {string[]} [keep] the group's current slugs; its fenced ones are carried over
 */
function expand(choice, catalogue, keep = []) {
  const areas = choice.areas || {};
  const switches = choice.switches || {};
  const out = new Set();
  const known = new Set(catalogue);
  const kept = new Set(keep);
  for (const slug of catalogue) {
    const c = classify(slug);
    if (!c || c.area === FENCED) continue;
    if (SINGLE.includes(c.level)) {
      // A single action, on or off whatever the rows say.
      if (switches[c.level]) out.add(slug);
      continue;
    }
    // A row left at "custom" keeps exactly what the group holds there.
    if (areas[c.area] === 'custom') {
      if (kept.has(slug)) out.add(slug);
      continue;
    }
    const rank = RANK[areas[c.area]] || 0;
    if (rank === 0) continue;
    if (c.level === 'see') out.add(slug);
    else if (c.level === 'manage') { if (rank === 2) out.add(slug); }
    else if (rank >= RANK[SWITCH_NEEDS[c.level]]) {
      // A switch left undecided (null) keeps what the group holds of it.
      if (switches[c.level] === true || (switches[c.level] === null && kept.has(slug))) out.add(slug);
    }
  }
  for (const slug of broughtAlong(areas)) if (known.has(slug)) out.add(slug);
  if (out.size > 0) for (const slug of ALWAYS) if (known.has(slug)) out.add(slug);
  for (const slug of keep) {
    const c = classify(slug);
    if (known.has(slug) && (!c || c.area === FENCED)) out.add(slug);
  }
  return [...out].sort();
}

/**
 * Read a permission list back into the simple choice. An area is 'custom'
 * when the list matches none of its levels; a scoped switch is null when
 * only some of what it covers is held.
 */
function describe(held, catalogue) {
  const have = new Set(held);
  const blank = () => ({ see: [], manage: [], delete: [], export: [], approve: [] });
  const byArea = Object.fromEntries(AREAS.map((a) => [a, blank()]));
  const single = Object.fromEntries(SINGLE.map((k) => [k, []]));
  for (const slug of catalogue) {
    const c = classify(slug);
    if (!c || c.area === FENCED) continue;
    if (SINGLE.includes(c.level)) single[c.level].push(slug);
    else byArea[c.area][c.level].push(slug);
  }

  // An area's level is judged on its own slugs, leaving out what the other
  // areas brought along — which depends on their levels, so settle it in
  // rounds (it is stable after two or three).
  let areas = Object.fromEntries(AREAS.map((a) => [a, 'none']));
  for (let round = 0; round < 6; round += 1) {
    const implied = new Set(ALWAYS);
    for (const area of AREAS) {
      const others = { ...areas, [area]: 'none' };
      for (const s of broughtAlong(others)) implied.add(`${area}\u0000${s}`);
    }
    const next = {};
    for (const area of AREAS) {
      const g = byArea[area];
      const extra = (s) => implied.has(s) || implied.has(`${area}\u0000${s}`);
      const heldManage = g.manage.filter((s) => have.has(s));
      const heldOwn = [...g.see, ...g.manage, ...g.delete, ...g.export, ...g.approve]
        .filter((s) => have.has(s) && !extra(s));
      const allSee = g.see.every((s) => have.has(s));
      if (heldOwn.length === 0) next[area] = 'none';
      else if (allSee && heldManage.length === g.manage.length && g.manage.length > 0) next[area] = 'manage';
      else if (allSee && g.see.length > 0 && heldManage.every(extra)) next[area] = 'see';
      else next[area] = 'custom';
    }
    const same = AREAS.every((a) => next[a] === areas[a]);
    areas = next;
    if (same) break;
  }

  const switches = {};
  for (const key of SCOPED) {
    const need = RANK[SWITCH_NEEDS[key]];
    const inScope = [];
    let stray = false;
    for (const area of AREAS) {
      const list = byArea[area][key];
      if (areas[area] === 'custom') continue;
      if (RANK[areas[area]] >= need) inScope.push(...list);
      else if (list.some((s) => have.has(s))) stray = true;
    }
    const heldCount = inScope.filter((s) => have.has(s)).length;
    if (stray) switches[key] = null;
    else if (heldCount === 0) switches[key] = false;
    else if (heldCount === inScope.length) switches[key] = true;
    else switches[key] = null;
  }
  for (const key of SINGLE) {
    switches[key] = single[key].length > 0 && single[key].every((s) => have.has(s));
  }
  return { areas, switches };
}

// The built-in staff groups, as simple choices. Migration 077 sets each
// group to exactly expand(PRESETS[name]) (tests/permissionAreas.test.js
// checks the migration against this), so they open in the simple editor with
// a level on every row. An install may change them afterwards; nothing
// re-applies a preset on its own. The Technicians report came later (080).
const off = { delete: false, export: false, approve: false, restart: false, audit_log: false, technicians_report: false };
const PRESETS = {
  // Office: front desk and billing in one group.
  billing: {
    areas: { clients: 'manage', billing: 'manage', cashier: 'manage', tickets: 'manage', work_orders: 'see', devices: 'see', monitoring: 'see', reports: 'manage' },
    switches: { ...off, export: true },
  },
  support: {
    areas: { clients: 'see', billing: 'see', cashier: 'see', tickets: 'manage', work_orders: 'see', devices: 'see', monitoring: 'see' },
    switches: { ...off, restart: true },
  },
  support_lead: {
    areas: { clients: 'see', billing: 'see', cashier: 'see', tickets: 'manage', work_orders: 'see', devices: 'see', monitoring: 'see', reports: 'see' },
    switches: { ...off, restart: true, delete: true, export: true },
  },
  // Technicians see no invoices, payments or balances: billing and cashier
  // stay at "No access".
  technician: {
    areas: { clients: 'see', tickets: 'see', work_orders: 'manage', devices: 'manage', network_security: 'see', monitoring: 'manage', inventory: 'manage' },
    switches: { ...off, restart: true },
  },
  technician_lead: {
    areas: { clients: 'see', tickets: 'see', work_orders: 'manage', devices: 'manage', network_security: 'see', monitoring: 'manage', inventory: 'manage', reports: 'see' },
    switches: { ...off, restart: true, delete: true, export: true, approve: true, technicians_report: true },
  },
  // Network.
  noc_operator: {
    areas: { clients: 'see', tickets: 'see', work_orders: 'see', devices: 'manage', network_security: 'manage', monitoring: 'manage' },
    switches: { ...off, restart: true },
  },
  // Read only: everything except Settings, and no audit log unless a person
  // is also given the audit-log group.
  readonly: {
    areas: { clients: 'see', billing: 'see', cashier: 'see', tickets: 'see', work_orders: 'see', devices: 'see', network_security: 'see', monitoring: 'see', inventory: 'see', reports: 'see', resellers: 'see' },
    switches: { ...off, export: true },
  },
  // Audit log access: nothing but the audit log. Meant as an additional
  // group beside a person's main one (the old Auditor group, folded into
  // Read only).
  auditor: { areas: {}, switches: { ...off, audit_log: true } },
};

module.exports = {
  AREAS, SWITCHES, FENCED, EXTRAS, ALWAYS, SWITCH_NEEDS, classify, expand, describe, PRESETS,
};
