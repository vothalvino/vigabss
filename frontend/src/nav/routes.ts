// =============================================================================
// VigaBSS 5.0 — Navigation route registry ("Faro" nav)
// =============================================================================
// Single source of truth for where every routed page lives in the UI.
// Three consumers derive from this registry:
//   1. The sidebar rail (Layout.tsx → NavSection) — items with `rail: true`
//   2. The hub pages (/billing, /network, /admin → HubPage) — items with `card`
//   3. (PR-3) the command palette
//
// Invariants — enforced by src/test/navRegistry.test.ts:
//   • Every path routed in App.tsx appears exactly once here (hubs aside).
//   • Every entry is reachable: rail row and/or hub card.
//   • `guard` mirrors the PrivateRoute wrapper the path is declared under in
//     App.tsx — a row whose guard the user fails would render <NotAllowed/>,
//     so canSee() hides it.
//
// Visibility model — canSee():
//   • With the resolved permissions /auth/me returns, a row is visible when
//     they include one of its `viewPermissions` (the backend permission of the
//     page's list request), so custom groups and grants to built-in groups
//     show exactly what the backend allows (FE-25). PrivateRoute opens pages
//     by the same rule. The rules below are the fallback without permissions.
//   • `roles` is an explicit allowlist (set membership, NOT rank compare), so
//     the technician=billing rank tie in hasRole() is never consulted for nav.
//   • Legacy `admin` sees everything; `readonly` sees everything its route
//     guards allow except pages that explicitly require a resolved permission.
//   • Allowlists were audited against backend requirePermission slugs and
//     role_permissions seeds (migrations 119/194/197/199/298/365/377) so that
//     no visible row 403s — see PR description for the audit table.
// =============================================================================

import { hasRole } from '@/auth/roles';

export type Role = 'admin' | 'billing' | 'support' | 'technician' | 'readonly';

/** PrivateRoute wrapper tier in App.tsx that serves this path. */
export type Guard = 'any' | 'technician' | 'billing' | 'admin';

export type SectionId =
  | 'dashboard'
  | 'clients'
  | 'billing'
  | 'support'
  | 'fieldops'
  | 'network'
  | 'inventory'
  | 'compliance'
  | 'admin';

export interface RouteDef {
  /** Absolute path as routed in App.tsx. */
  path: string;
  /** i18n key for the label (reused by rail, hub cards and palette). */
  labelKey: string;
  /**
   * A shorter name for the page's tab, where its tab set already says the
   * rest ("OLT" under Equipment). The full label stays everywhere else:
   * search, the overview, setup cards, a person's own menu.
   */
  tabLabelKey?: string;
  section: SectionId;
  /** Must mirror the App.tsx PrivateRoute wrapper — tested. */
  guard: Guard;
  /** Rail subheading id (nav.subsections.<sub>); rail items only. Unused in a section with TABSETS. */
  sub?: string;
  /** Hub card id (nav.cards.<card>); hub sections only. Unused in a section with TABSETS. */
  card?: string;
  /** True = always-visible sidebar row. Card-only items live on the hub page. */
  rail?: boolean;
  /** Explicit allowlist. Omitted = any authenticated role (guard still applies). */
  roles?: Role[];
  /**
   * Permissions that open this page: the backend permission of its list
   * request (any one of its tabs' for a tabbed page). When the session has
   * resolved permissions they decide, instead of `guard` and `roles` (FE-25).
   */
  viewPermissions?: string[];
  /** At least one resolved backend permission is required for sensitive pages. */
  requiredAnyPermissions?: string[];
  /** Only shown when the active org's compliance locale matches. */
  requiredLocale?: 'MX';
  /** Install-wide infrastructure that tenant admins must not see or open. */
  installOperatorOnly?: boolean;
  /**
   * Extra command-palette search terms (untranslated: domain jargon and
   * Spanish synonyms operators actually type — "iva", "corte", "timbrado").
   */
  keywords?: string[];
}

export interface SectionDef {
  id: SectionId;
  labelKey: string;
  kind: 'link' | 'group' | 'hub';
  /** Direct target for kind 'link'. */
  path?: string;
  /** Overview page for kind 'hub' (also the "View all N →" target). */
  hubPath?: string;
  /** Guard of the hub route itself — gates the header link + View-all row. */
  hubGuard?: Guard;
  hubRoles?: Role[];
}

export const SECTIONS: SectionDef[] = [
  { id: 'dashboard', labelKey: 'nav.dashboard', kind: 'link', path: '/' },
  { id: 'clients', labelKey: 'nav.sections.clients', kind: 'group' },
  { id: 'billing', labelKey: 'nav.sections.billing', kind: 'hub', hubPath: '/billing', hubGuard: 'billing', hubRoles: ['billing'] },
  { id: 'support', labelKey: 'nav.sections.support', kind: 'group' },
  { id: 'fieldops', labelKey: 'nav.sections.fieldWork', kind: 'group' },
  { id: 'network', labelKey: 'nav.sections.network', kind: 'hub', hubPath: '/network', hubGuard: 'technician', hubRoles: ['technician'] },
  { id: 'inventory', labelKey: 'nav.sections.inventory', kind: 'group' },
  { id: 'compliance', labelKey: 'nav.sections.compliance', kind: 'group' },
  { id: 'admin', labelKey: 'nav.sections.admin', kind: 'hub', hubPath: '/admin', hubGuard: 'admin' },
];

/**
 * Navigation-focus presets — an admin/readonly convenience that puts one job's
 * sections first without touching permissions or removing any authorized
 * section ("admin, but doing billing today"). 'full' keeps canonical order.
 */
export interface WorkspaceDef {
  id: string;
  labelKey: string;
  /** Sections promoted ahead of the remaining authorized areas. */
  sections?: SectionId[];
}

export const WORKSPACES: WorkspaceDef[] = [
  { id: 'full', labelKey: 'nav.workspaces.full' },
  { id: 'billing', labelKey: 'nav.workspaces.billing', sections: ['clients', 'billing', 'support', 'compliance'] },
  { id: 'field', labelKey: 'nav.workspaces.field', sections: ['clients', 'support', 'fieldops', 'network', 'inventory'] },
  { id: 'support', labelKey: 'nav.workspaces.support', sections: ['clients', 'support', 'network'] },
  { id: 'noc', labelKey: 'nav.workspaces.noc', sections: ['network', 'fieldops'] },
];

/** Hub card ordering per hub section (card id → nav.cards.<id>). */
export const HUB_CARDS: Record<string, string[]> = {
};

/**
 * Pages that are shown together: a tab strip above each of the pages moves
 * between them, and every page keeps its own address. A section listed here
 * takes its sidebar rows and its hub cards from these sets, in this order,
 * instead of from `rail`, `sub` and `card`.
 *
 * A set is one of two kinds. An everyday set is a sidebar row: what people
 * open daily. A `setup` set holds what is configured once and rarely
 * revisited; it lives as a card on the section's setup page (SETUP_PAGES),
 * which has a single sidebar row. No set has more than MAX_TABS pages, so a
 * strip never needs an overflow menu.
 * (Not to be confused with WORKSPACES above, the navigation-focus presets.)
 */
export interface TabsetDef {
  id: string;
  section: SectionId;
  labelKey: string;
  /** The pages, in tab order. */
  paths: string[];
  /** A card on the section's setup page instead of a sidebar row. */
  setup?: boolean;
  /** One line on what the card is for (setup sets). */
  hintKey?: string;
}

export const MAX_TABS = 7;

export const TABSETS: TabsetDef[] = [
  // Billing, everyday: what is owed, what came in, chasing what did not, the
  // plans being sold, and how the business is doing.
  { id: 'invoicing', section: 'billing', labelKey: 'nav.tabsets.invoicing', paths: ['/invoices', '/credit-notes', '/cfdi', '/billing-adjustments'] },
  { id: 'paymentsIn', section: 'billing', labelKey: 'nav.tabsets.paymentsIn', paths: ['/payments', '/cash-reconciliation', '/money-tieout', '/payment-transactions', '/recurring-payment-profiles', '/payment-problems'] },
  { id: 'collections', section: 'billing', labelKey: 'nav.tabsets.collections', paths: ['/payment-plans', '/billing-disputes', '/refund-requests', '/chargebacks'] },
  { id: 'plans', section: 'billing', labelKey: 'nav.plans', paths: ['/plans'] },
  { id: 'billingReports', section: 'billing', labelKey: 'nav.tabsets.billingReports', paths: ['/reports', '/tax-reports', '/analytics-dashboard', '/expenses'] },
  // Billing, setup.
  { id: 'taxes', section: 'billing', setup: true, labelKey: 'nav.tabsets.taxes', hintKey: 'nav.setupHints.taxes', paths: ['/tax-rules', '/tax-rates'] },
  { id: 'invoiceLook', section: 'billing', setup: true, labelKey: 'nav.tabsets.invoiceLook', hintKey: 'nav.setupHints.invoiceLook', paths: ['/invoice-settings'] },
  { id: 'gateways', section: 'billing', setup: true, labelKey: 'nav.tabsets.gateways', hintKey: 'nav.setupHints.gateways', paths: ['/payment-gateways'] },
  { id: 'lateAndReminders', section: 'billing', setup: true, labelKey: 'nav.tabsets.lateAndReminders', hintKey: 'nav.setupHints.lateAndReminders', paths: ['/late-fee-rules', '/payment-reminder-settings'] },
  { id: 'importData', section: 'billing', setup: true, labelKey: 'nav.tabsets.importData', hintKey: 'nav.setupHints.importData', paths: ['/data-import'] },
  // Compliance (Mexico): three groups, all of them opened in the course of work.
  { id: 'cfdiSat', section: 'compliance', labelKey: 'nav.tabsets.cfdiSat', paths: ['/csd-certificates', '/pac-providers', '/sat-catalogs', '/facturas-publicas'] },
  { id: 'ift', section: 'compliance', labelKey: 'nav.tabsets.ift', paths: ['/regulatory-filings', '/concession-titles', '/ift-statistical-reports', '/snii-infrastructure'] },
  { id: 'consumer', section: 'compliance', labelKey: 'nav.tabsets.consumer', paths: ['/profeco-complaints', '/regulatory-compliance'] },
  // Administration, everyday: people, the organization, points of sale, and
  // the records kept about what happened.
  { id: 'peopleAccess', section: 'admin', labelKey: 'nav.tabsets.peopleAccess', paths: ['/users', '/roles', '/menu-templates', '/security-access-control', '/api-tokens', '/admin/user-tunnels'] },
  { id: 'organization', section: 'admin', labelKey: 'nav.tabsets.organization', paths: ['/organizations', '/settings', '/sla-definitions', '/document-templates'] },
  { id: 'pointsOfSale', section: 'admin', labelKey: 'nav.tabsets.pointsOfSale', paths: ['/resellers', '/cash-bags'] },
  { id: 'auditSafety', section: 'admin', labelKey: 'nav.tabsets.auditSafety', paths: ['/audit-logs', '/dsar', '/backups', '/dr-drill', '/standby-servers'] },
  // Administration, setup.
  { id: 'automation', section: 'admin', setup: true, labelKey: 'nav.tabsets.automation', hintKey: 'nav.setupHints.automation', paths: ['/automation', '/scheduled-tasks', '/queue-stats'] },
  { id: 'connections', section: 'admin', setup: true, labelKey: 'nav.tabsets.connections', hintKey: 'nav.setupHints.connections', paths: ['/integrations', '/webhooks', '/message-templates'] },
  { id: 'assistant', section: 'admin', setup: true, labelKey: 'nav.tabsets.assistant', hintKey: 'nav.setupHints.assistant', paths: ['/ai-support'] },
  // Network, everyday: watching the network, looking at a subscriber's
  // connection, working on equipment, handing out addresses.
  { id: 'monitor', section: 'network', labelKey: 'nav.tabsets.monitor', paths: ['/noc-dashboard', '/network-health', '/outages', '/speed-tests', '/noc-insights'] },
  { id: 'topology', section: 'network', labelKey: 'nav.topologyMap', paths: ['/topology-map'] },
  { id: 'subscribers', section: 'network', labelKey: 'nav.tabsets.subscribers', paths: ['/radius-sessions', '/connection-logs', '/pppoe-diagnostics', '/session-accounting', '/suspension-console'] },
  { id: 'equipment', section: 'network', labelKey: 'nav.tabsets.equipment', paths: ['/sites', '/devices', '/nas', '/olt-management', '/onu-management', '/wireless', '/cpe-management'] },
  { id: 'addresses', section: 'network', labelKey: 'nav.tabsets.addresses', paths: ['/ipam', '/ip-pools', '/ip-assignments', '/vlans', '/nat-management', '/ipv6-management'] },
  // Network, setup: configured once, then left alone.
  { id: 'polling', section: 'network', setup: true, labelKey: 'nav.tabsets.polling', hintKey: 'nav.setupHints.polling', paths: ['/snmp-profiles', '/device-polling-configs', '/poller-nodes', '/poller-performance', '/snmp-metrics', '/snmp-traps', '/trap-forwarding-rules'] },
  { id: 'alerts', section: 'network', setup: true, labelKey: 'nav.tabsets.alerts', hintKey: 'nav.setupHints.alerts', paths: ['/alert-channels', '/alert-escalation-chains', '/alert-suppression-rules'] },
  { id: 'deviceConfig', section: 'network', setup: true, labelKey: 'nav.tabsets.deviceConfig', hintKey: 'nav.setupHints.deviceConfig', paths: ['/device-config-backups', '/config-templates', '/config-backup-schedules', '/config-compliance-rules'] },
  { id: 'fibrePlant', section: 'network', setup: true, labelKey: 'nav.tabsets.fibrePlant', hintKey: 'nav.setupHints.fibrePlant', paths: ['/pon-port-management', '/fiber-plant-management'] },
  { id: 'cpeSetup', section: 'network', setup: true, labelKey: 'nav.tabsets.cpeSetup', hintKey: 'nav.setupHints.cpeSetup', paths: ['/cpe-profiles', '/cpe-diagnostics'] },
  { id: 'sessionsSpeed', section: 'network', setup: true, labelKey: 'nav.tabsets.sessionsSpeed', hintKey: 'nav.setupHints.sessionsSpeed', paths: ['/pppoe-service-profiles', '/subscriber-certificates', '/mac-move-events', '/qos-bandwidth', '/suspension-rules'] },
  { id: 'addressing', section: 'network', setup: true, labelKey: 'nav.tabsets.addressing', hintKey: 'nav.setupHints.addressing', paths: ['/dhcp-servers', '/ptr-records', '/transition-mechanisms', '/flow-collector'] },
  { id: 'equipmentTools', section: 'network', setup: true, labelKey: 'nav.tabsets.equipmentTools', hintKey: 'nav.setupHints.equipmentTools', paths: ['/device-groups', '/discovery-scans', '/device-import', '/wireless-metrics'] },
  { id: 'access', section: 'network', setup: true, labelKey: 'nav.tabsets.access', hintKey: 'nav.setupHints.access', paths: ['/wg-tunnels'] },
];

/** The setup page of each section that has setup sets: its address and its sidebar label. */
export const SETUP_PAGES: Partial<Record<SectionId, { path: string; labelKey: string }>> = {
  admin: { path: '/admin/setup', labelKey: 'nav.setup.admin.title' },
  billing: { path: '/billing/setup', labelKey: 'nav.setup.billing.title' },
  network: { path: '/network/setup', labelKey: 'nav.setup.network.title' },
};

export const ROUTES: RouteDef[] = [
  // --- Clients ---------------------------------------------------------------
  { path: '/clients', labelKey: 'nav.clients', section: 'clients', guard: 'any', sub: 'directory', rail: true, viewPermissions: ['clients.view'] },
  { path: '/client-groups', labelKey: 'nav.clientGroups', section: 'clients', guard: 'any', sub: 'directory', rail: true, viewPermissions: ['clients.view'] },
  // technician lacks leads.view / surveys.view / tickets.view (mig 194/197/119) — audited
  { path: '/leads', labelKey: 'nav.leads', section: 'clients', guard: 'any', sub: 'sales', rail: true, roles: ['support', 'billing'], viewPermissions: ['leads.view'] },
  { path: '/quotes', labelKey: 'nav.quotes', section: 'clients', guard: 'billing', sub: 'sales', rail: true, roles: ['billing'], viewPermissions: ['quotes.view'] },
  { path: '/service-orders', labelKey: 'nav.serviceOrders', section: 'clients', guard: 'any', sub: 'sales', rail: true, viewPermissions: ['service_orders.view'] },
  { path: '/contracts', labelKey: 'nav.contracts', section: 'clients', guard: 'any', sub: 'sales', rail: true, viewPermissions: ['contracts.view'] },
  { path: '/promotions', labelKey: 'nav.promotions', section: 'clients', guard: 'billing', sub: 'retention', rail: true, roles: ['billing'], viewPermissions: ['promotions.view'] },
  { path: '/winback-campaigns', labelKey: 'nav.winbackCampaigns', section: 'clients', guard: 'billing', sub: 'retention', rail: true, roles: ['billing'], viewPermissions: ['winback.view'] },
  { path: '/churn-analytics', labelKey: 'nav.churnAnalytics', section: 'clients', guard: 'billing', sub: 'retention', rail: true, roles: ['billing'], viewPermissions: ['lifecycle.view'] },

  // --- Billing (hub: /billing) ------------------------------------------------
  { path: '/invoices', keywords: ['facturas', 'cobro'], labelKey: 'nav.invoices', section: 'billing', guard: 'any', roles: ['billing'], viewPermissions: ['invoices.view'] },
  { path: '/payments', keywords: ['pagos', 'abonos'], labelKey: 'nav.payments', section: 'billing', guard: 'any', roles: ['billing'], viewPermissions: ['payments.view'] },
  { path: '/cfdi', keywords: ['sat', 'timbrado', 'stamp', 'factura'], labelKey: 'nav.cfdi', section: 'billing', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['cfdi_documents.view'] },
  { path: '/credit-notes', labelKey: 'nav.creditNotes', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['credit_notes.view'] },
  { path: '/cash-reconciliation', keywords: ['corte', 'caja'], labelKey: 'nav.cashReconciliation', tabLabelKey: 'nav.tabNames.cash', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['cash_reconciliation.view'] },
  { path: '/money-tieout', keywords: ['cuadre', 'banco', 'deposito', 'safe', 'bank', 'deposit', 'tie'], labelKey: 'nav.moneyTieOut', tabLabelKey: 'nav.tabNames.tieOut', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['cash_reconciliation.approve'] },
  { path: '/plans', labelKey: 'nav.plans', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['plans.view'] },
  { path: '/billing-disputes', labelKey: 'nav.billingDisputes', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['billing_disputes.view'] },
  { path: '/reports', labelKey: 'nav.reports', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['invoices.view', 'clients.view', 'ift_statistical_reports.view'] },
  { path: '/billing-adjustments', labelKey: 'nav.billingAdjustments', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['billing_adjustments.view'] },
  { path: '/expenses', labelKey: 'nav.expenses', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['expenses.view'] },
  { path: '/payment-plans', keywords: ['morosos', 'convenio'], labelKey: 'nav.paymentPlans', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['payment_plans.view'] },
  { path: '/refund-requests', labelKey: 'nav.refundRequests', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['refund_requests.view'] },
  { path: '/chargebacks', labelKey: 'nav.chargebacks', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['chargebacks.view'] },
  { path: '/payment-gateways', labelKey: 'nav.paymentGateways', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['payment_gateways.view'] },
  { path: '/payment-problems', keywords: ['webhooks', 'conciliacion', 'pagos', 'reembolsos', 'rep'], labelKey: 'nav.paymentProblems', tabLabelKey: 'nav.tabNames.problems', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['payment_gateways.view'] },
  { path: '/payment-transactions', labelKey: 'nav.paymentTransactions', tabLabelKey: 'nav.tabNames.transactions', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['payment_transactions.view'] },
  { path: '/recurring-payment-profiles', labelKey: 'nav.recurringPaymentProfiles', tabLabelKey: 'nav.tabNames.recurring', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['recurring_payment_profiles.view'] },
  { path: '/tax-reports', keywords: ['iva', 'impuestos', 'fiscal'], labelKey: 'nav.taxReports', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['billing.tax_reports'] },
  { path: '/analytics-dashboard', labelKey: 'nav.analyticsDashboard', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['invoices.view', 'clients.view', 'reports.view'] },
  { path: '/tax-rules', keywords: ['iva', 'impuestos'], labelKey: 'nav.taxRules', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['tax_rules.view'] },
  { path: '/tax-rates', keywords: ['iva', 'impuestos'], labelKey: 'nav.taxRates', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['tax_rates.view'] },
  { path: '/invoice-settings', labelKey: 'nav.invoiceSettings', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['invoice_settings.view'] },
  // Day-one migration off the previous billing system. Billing rather than
  // Administration because the backend guards each importer on the ENTITY's own
  // create permission (invoices.create, payments.create, ...), not on an admin
  // slug — a nav home implying admin-only would misdescribe who can use it.
  { path: '/data-import', keywords: ['csv', 'importar', 'migracion', 'migration'], labelKey: 'nav.dataImport', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['clients.create', 'devices.create', 'contracts.create', 'invoices.create'] },
  { path: '/late-fee-rules', keywords: ['mora', 'morosos', 'recargos'], labelKey: 'nav.lateFeeRules', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['late_fees.view'] },
  { path: '/payment-reminder-settings', labelKey: 'nav.paymentReminderSettings', section: 'billing', guard: 'billing', roles: ['billing'], viewPermissions: ['payment_reminders.view'] },

  // --- Support -----------------------------------------------------------------
  // tickets.view: support (119) + technician (394; sees all categories except
  // billing — tickets.view_billing gates those). Billing still lacks tickets.view.
  { path: '/tickets', keywords: ['soporte', 'casos'], labelKey: 'nav.tickets', section: 'support', guard: 'any', rail: true, roles: ['support', 'technician'], viewPermissions: ['tickets.view'] },
  // escalations.view: technician+support (197) + billing (394)
  { path: '/escalations', labelKey: 'nav.escalations', section: 'support', guard: 'any', rail: true, roles: ['technician', 'support', 'billing'], viewPermissions: ['escalations.view'] },
  { path: '/self-service-requests', keywords: ['solicitudes', 'portal', 'autoservicio'], labelKey: 'nav.portalServiceRequests', section: 'support', guard: 'any', rail: true, roles: ['technician'], viewPermissions: ['portal_service_requests.view'] },
  { path: '/follow-up-reminders', labelKey: 'nav.followUps', section: 'support', guard: 'any', rail: true, roles: ['technician', 'support', 'billing'], viewPermissions: ['follow_ups.view'] },
  { path: '/communication-campaigns', labelKey: 'nav.communicationCampaigns', section: 'support', guard: 'any', rail: true, roles: ['technician', 'support', 'billing'], viewPermissions: ['campaigns.view'] },
  // message_outbox.view: admin, support, billing, noc_operator, auditor (511)
  { path: '/message-outbox', keywords: ['correo', 'envios', 'mensajes', 'rebotes'], labelKey: 'nav.messageOutbox', section: 'support', guard: 'any', rail: true, roles: ['support', 'billing'], viewPermissions: ['message_outbox.view'] },
  { path: '/satisfaction-surveys', labelKey: 'nav.surveys', section: 'support', guard: 'any', rail: true, roles: ['support', 'billing'], viewPermissions: ['surveys.view'] },

  // --- Field Ops -----------------------------------------------------------------
  { path: '/work-orders', keywords: ['visita', 'instalacion'], labelKey: 'nav.workOrders', section: 'fieldops', guard: 'technician', rail: true, roles: ['technician'], viewPermissions: ['work_orders.view'] },
  { path: '/maintenance-windows', labelKey: 'nav.maintenanceWindows', section: 'fieldops', guard: 'technician', rail: true, roles: ['technician'], viewPermissions: ['maintenance_windows.view'] },
  // A site (tower, POP, node) is where network equipment lives, so it is listed
  // with the equipment, first: devices, pools and VLANs are attached to one.
  { path: '/sites', keywords: ['tower', 'torre', 'pop', 'nodo', 'node', 'sitio'], labelKey: 'nav.sites', tabLabelKey: 'nav.tabNames.sites', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['sites.view'] },
  { path: '/coverage-zones', labelKey: 'nav.coverageZones', section: 'fieldops', guard: 'technician', rail: true, roles: ['technician'], viewPermissions: ['coverage_zones.view'] },
  { path: '/service-areas', labelKey: 'nav.serviceAreas', section: 'fieldops', guard: 'technician', rail: true, roles: ['technician'], viewPermissions: ['service_areas.view'] },

  // --- Network (hub: /network) ---------------------------------------------------
  // noc.view: admin/support/readonly (298) + technician (394); support/readonly
  // still fail the technician route guard
  { path: '/noc-dashboard', labelKey: 'nav.nocDashboard', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['noc.view'] },
  // support lacks devices.view (deliberately — see mig 383 notes) — audited
  { path: '/devices', labelKey: 'nav.devices', section: 'network', guard: 'any', roles: ['technician'], viewPermissions: ['devices.view'] },
  // any-auth guard + support in the allowlist: support has network_health.view /
  // outages.view via mig 377 — the "is it down?" subset
  { path: '/network-health', labelKey: 'nav.networkHealth', section: 'network', guard: 'any', roles: ['technician', 'support'], viewPermissions: ['network_health.view'] },
  { path: '/outages', keywords: ['down', 'caida', 'fuera de servicio'], labelKey: 'nav.outages', section: 'network', guard: 'any', roles: ['technician', 'support'], viewPermissions: ['outages.view'] },
  { path: '/radius-sessions', keywords: ['pppoe', 'sesiones', 'online'], labelKey: 'nav.radiusSessions', tabLabelKey: 'nav.tabNames.sessions', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['connection_logs.view', 'connection_logs.summary'] },
  { path: '/nas', keywords: ['mikrotik', 'router', 'bras'], labelKey: 'nav.nas', tabLabelKey: 'nav.tabNames.nas', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['devices.view'] },
  { path: '/ipam', keywords: ['ipam', 'ipv4', 'ipv6', 'direcciones'], labelKey: 'nav.ipam', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['ip_pools.utilization'] },
  { path: '/ip-pools', labelKey: 'nav.ipPools', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['ip_pools.view'] },
  { path: '/wg-tunnels', keywords: ['wireguard', 'vpn'], labelKey: 'nav.myWgTunnels', section: 'network', guard: 'any', viewPermissions: ['wireguard.peers.view'] },
  { path: '/speed-tests', labelKey: 'nav.speedTests', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['speed_tests.view'] },
  { path: '/connection-logs', labelKey: 'nav.connectionLogs', tabLabelKey: 'nav.tabNames.evidence', section: 'network', guard: 'any', roles: ['technician', 'support'], viewPermissions: ['connection_logs.view'] },
  { path: '/topology-map', labelKey: 'nav.topologyMap', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['topology.view', 'mapping.customer_locations', 'mapping.infrastructure', 'mapping.fiber_routes'] },
  { path: '/snmp-metrics', labelKey: 'nav.snmpMetrics', tabLabelKey: 'nav.tabNames.metrics', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['devices.view'] },
  { path: '/snmp-traps', labelKey: 'nav.snmpTraps', tabLabelKey: 'nav.tabNames.traps', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['devices.view'] },
  { path: '/session-accounting', labelKey: 'nav.sessionAccounting', tabLabelKey: 'nav.tabNames.accounting', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['connection_logs.view'] },
  { path: '/subscriber-certificates', labelKey: 'nav.subscriberCertificates', tabLabelKey: 'nav.tabNames.certificates', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['subscriber_certificates.view'] },
  { path: '/mac-move-events', labelKey: 'nav.macMoveEvents', tabLabelKey: 'nav.tabNames.macMoves', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['radius.mac_move_events.view'] },
  { path: '/pppoe-service-profiles', labelKey: 'nav.pppoeServiceProfiles', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['pppoe_service_profiles.view'] },
  { path: '/pppoe-diagnostics', labelKey: 'nav.pppoeDiagnostics', tabLabelKey: 'nav.tabNames.diagnostics', section: 'network', guard: 'any', roles: ['technician', 'support', 'readonly'], viewPermissions: ['pppoe.diagnostics'] },
  { path: '/ip-assignments', labelKey: 'nav.ipAssignments', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['ip_assignments.view'] },
  { path: '/vlans', labelKey: 'nav.vlans', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['vlans.view'] },
  { path: '/dhcp-servers', labelKey: 'nav.dhcpServers', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['dhcp_servers.view'] },
  { path: '/nat-management', labelKey: 'nav.natManagement', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['nat_pools.view'] },
  { path: '/flow-collector', keywords: ['vigaflow', 'cgnat', 'nat', 'collector', 'colector', 'registros'], labelKey: 'nav.flowCollector', section: 'network', guard: 'technician', installOperatorOnly: true, viewPermissions: ['settings.view'] },
  { path: '/ptr-records', labelKey: 'nav.ptrRecords', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['ptr_records.view'] },
  { path: '/ipv6-management', labelKey: 'nav.ipv6Management', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['ra_guard.view', 'ipv6.management'] },
  { path: '/transition-mechanisms', labelKey: 'nav.transitionMechanisms', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['transition_mechanisms.view'] },
  { path: '/device-groups', labelKey: 'nav.deviceGroups', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['device_groups.view'] },
  { path: '/discovery-scans', labelKey: 'nav.discoveryScans', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['discovery_scans.view'] },
  { path: '/device-import', labelKey: 'nav.deviceImport', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['devices.create'] },
  { path: '/snmp-profiles', labelKey: 'nav.snmpProfiles', tabLabelKey: 'nav.tabNames.profiles', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['snmp_profiles.view'] },
  { path: '/device-config-backups', labelKey: 'nav.deviceConfigBackups', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['device_config_backups.view'] },
  { path: '/config-templates', labelKey: 'nav.configTemplates', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['config_templates.view'] },
  { path: '/config-backup-schedules', labelKey: 'nav.configBackupSchedules', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['config_backup_schedules.view'] },
  { path: '/config-compliance-rules', labelKey: 'nav.configComplianceRules', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['config_compliance.view'] },
  { path: '/poller-nodes', labelKey: 'nav.pollerNodes', tabLabelKey: 'nav.tabNames.nodes', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['poller_nodes.view'] },
  { path: '/device-polling-configs', labelKey: 'nav.devicePollingConfigs', tabLabelKey: 'nav.tabNames.polling', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['polling_configs.view'] },
  { path: '/poller-performance', labelKey: 'nav.pollerPerformance', tabLabelKey: 'nav.tabNames.performance', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['poller_performance.view'] },
  { path: '/trap-forwarding-rules', labelKey: 'nav.trapForwardingRules', tabLabelKey: 'nav.tabNames.trapForwarding', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['trap_forwarding.view'] },
  { path: '/alert-channels', labelKey: 'nav.alertChannels', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['alert_channels.view'] },
  { path: '/alert-escalation-chains', labelKey: 'nav.alertEscalationChains', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['alert_escalations.view'] },
  { path: '/alert-suppression-rules', labelKey: 'nav.alertSuppressionRules', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['alert_suppression.view'] },
  { path: '/olt-management', labelKey: 'nav.oltManagement', tabLabelKey: 'nav.tabNames.olt', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['olt_ports.view', 'olt_splitters.view'] },
  { path: '/onu-management', keywords: ['ftth', 'fibra', 'provision'], labelKey: 'nav.onuManagement', tabLabelKey: 'nav.tabNames.onu', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['onu_management.view', 'onu_profiles.view', 'onu_whitelist.view'] },
  { path: '/pon-port-management', labelKey: 'nav.ponPortManagement', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['olt_ports.utilization', 'onu_migration_jobs.view'] },
  { path: '/fiber-plant-management', labelKey: 'nav.fiberPlantManagement', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['fiber_routes.view', 'odf_frames.view', 'otdr_tests.view'] },
  { path: '/cpe-management', labelKey: 'nav.cpeManagement', tabLabelKey: 'nav.tabNames.cpe', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['cpe_devices.view', 'cpe_firmware_versions.view', 'cpe_firmware_campaigns.view'] },
  // cpe_profiles.view is admin-only (mig 276; 391's CPE grants to technician
  // cover devices/inventory/lifecycle, not profiles)
  { path: '/cpe-profiles', labelKey: 'nav.cpeProfiles', section: 'network', guard: 'technician', roles: ['admin'], viewPermissions: ['cpe_profiles.view'] },
  { path: '/cpe-diagnostics', labelKey: 'nav.cpeDiagnostics', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['cpe_devices.view', 'cpe_diagnostics.view', 'cpe_session_logs.view'] },
  { path: '/wireless', labelKey: 'nav.wireless', tabLabelKey: 'nav.tabNames.wireless', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['ap_sectors.view', 'wireless_clients.view'] },
  { path: '/wireless-metrics', labelKey: 'nav.wirelessMetrics', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['rf_metrics.view', 'link_planning.view'] },
  { path: '/qos-bandwidth', labelKey: 'nav.qosBandwidth', tabLabelKey: 'nav.tabNames.qos', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['quality_classes.view', 'queue_tree_nodes.view', 'rate_limit_templates.view'] },
  { path: '/suspension-rules', labelKey: 'nav.suspensionRules', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['suspension_rules.view'] },
  // The OPERATIONS side of the same feature: preview who a rule would hit, run
  // it on demand, and see what it did. Sits beside the rule authoring page.
  // roles mirrors suspension-rules exactly — evaluate needs contracts.view,
  // which technician holds; the run button is separately gated on
  // contracts.update inside the page.
  { path: '/suspension-console', keywords: ['suspension', 'corte', 'suspender', 'reconectar'], labelKey: 'nav.suspensionConsole', tabLabelKey: 'nav.tabNames.suspension', section: 'network', guard: 'technician', roles: ['technician'], viewPermissions: ['contracts.view'] },
  // Both halves of GPS tracking: dispatch sees positions, the technician posts
  // them from browser geolocation. technician holds BOTH .view and .ingest
  // (migration 298); support holds .view only, so the share button is gated
  // separately inside the page.
  { path: '/technician-map', keywords: ['gps', 'mapa', 'tecnicos', 'ubicacion', 'dispatch'], labelKey: 'nav.technicianMap', section: 'fieldops', guard: 'technician', rail: true, roles: ['technician'], viewPermissions: ['technician_tracking.view'] },

  // --- Inventory ---------------------------------------------------------------
  { path: '/inventory', labelKey: 'nav.inventory', section: 'inventory', guard: 'technician', sub: 'stock', rail: true, roles: ['technician'], viewPermissions: ['inventory.view'] },
  { path: '/inventory-management', labelKey: 'nav.inventoryManagement', section: 'inventory', guard: 'technician', sub: 'stock', rail: true, roles: ['technician'], viewPermissions: ['inventory.view', 'assets.view', 'vendors.view', 'purchase_orders.view'] },
  { path: '/warehouses', labelKey: 'nav.warehouses', section: 'inventory', guard: 'technician', sub: 'stock', rail: true, roles: ['technician'], viewPermissions: ['inventory.view'] },
  { path: '/cpe-inventory', labelKey: 'nav.cpeInventory', section: 'inventory', guard: 'technician', sub: 'stock', rail: true, roles: ['technician'], viewPermissions: ['cpe_devices.view', 'cpe_lifecycle_history.view', 'cpe_inventory.view'] },
  { path: '/vendors', labelKey: 'nav.vendors', section: 'inventory', guard: 'technician', sub: 'purchasing', rail: true, roles: ['technician'], viewPermissions: ['vendors.view'] },
  { path: '/purchase-orders', labelKey: 'nav.purchaseOrders', section: 'inventory', guard: 'technician', sub: 'purchasing', rail: true, roles: ['technician'], viewPermissions: ['purchase_orders.view'] },

  // --- Compliance -----------------------------------------------------------------
  { path: '/csd-certificates', labelKey: 'nav.csdCertificates', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['csd_certificates.view'] },
  { path: '/pac-providers', labelKey: 'nav.pacProviders', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['pac_providers.view'] },
  { path: '/sat-catalogs', labelKey: 'nav.satCatalogs', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['cfdi_documents.view'] },
  { path: '/facturas-publicas', labelKey: 'nav.facturasPublicas', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['facturas_publicas.view'] },
  { path: '/regulatory-filings', labelKey: 'nav.regulatoryFilings', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['regulatory_filings.view'] },
  { path: '/concession-titles', labelKey: 'nav.concessionTitles', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['concession_titles.view'] },
  { path: '/ift-statistical-reports', labelKey: 'nav.iftStatisticalReports', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['ift_statistical_reports.view'] },
  { path: '/profeco-complaints', labelKey: 'nav.profecoComplaints', section: 'compliance', guard: 'billing', roles: ['billing'], requiredLocale: 'MX', viewPermissions: ['tickets.view'] },
  {
    path: '/snii-infrastructure',
    labelKey: 'nav.sniiInfrastructure',
    section: 'compliance',
    guard: 'any',
    requiredLocale: 'MX',
    requiredAnyPermissions: ['snii_reporting.view'],
    keywords: ['snii', 'crt', 'torres', 'infraestructura', 'fiber', 'towers'],
  },
  // deliberately NOT MX-gated — Compliance still renders for non-Mexico orgs
  {
    path: '/regulatory-compliance', labelKey: 'nav.regulatoryCompliance', section: 'compliance', guard: 'any',
    requiredAnyPermissions: [
      'subscriber_consents.view', 'dsar_requests.view', 'gov_data_requests.view',
      'identity_verification.view', 'phone_number_inventory.view', 'uso_obligations.view',
      'service_modification_notices.view', 'contract_templates_mx.view',
      'data_residency.view', 'report_access_logs.view', 'audit_export.view',
    ],
  },

  // --- Admin (hub: /admin) ---------------------------------------------------------
  { path: '/users', labelKey: 'nav.users', section: 'admin', guard: 'admin', viewPermissions: ['users.view'] },
  { path: '/roles', labelKey: 'nav.roles', section: 'admin', guard: 'admin', viewPermissions: ['roles.view'] },
  // Arranges sidebars only: a template shows each person just the pages their own permissions open.
  { path: '/menu-templates', keywords: ['menu', 'sidebar', 'plantilla', 'pin'], labelKey: 'nav.menuTemplates', section: 'admin', guard: 'admin', viewPermissions: ['menu_templates.manage'] },
  { path: '/organizations', labelKey: 'nav.organizations', section: 'admin', guard: 'admin', viewPermissions: ['organizations.view'] },
  { path: '/settings', labelKey: 'nav.settings', section: 'admin', guard: 'admin', viewPermissions: ['settings.view'] },
  { path: '/automation', labelKey: 'nav.automation', section: 'admin', guard: 'admin', viewPermissions: ['automation_rules.view', 'batch_jobs.view', 'provisioning_pipelines.view'] },
  { path: '/audit-logs', labelKey: 'nav.auditLogs', section: 'admin', guard: 'admin', viewPermissions: ['audit_logs.view'] },
  { path: '/security-access-control', labelKey: 'nav.securityAccessControl', tabLabelKey: 'nav.tabNames.security', section: 'admin', guard: 'admin', viewPermissions: ['webauthn.view', 'password_policy.view', 'admin_ip_allowlist.view'] },
  { path: '/api-tokens', labelKey: 'nav.apiTokens', section: 'admin', guard: 'admin', viewPermissions: ['api_tokens.view'] },
  { path: '/resellers', labelKey: 'nav.resellers', section: 'admin', guard: 'admin', viewPermissions: ['resellers.view'] },
  { path: '/cash-bags', keywords: ['bolsas', 'efectivo', 'transportista', 'recoleccion'], labelKey: 'nav.cashBags', section: 'admin', guard: 'admin', viewPermissions: ['cash_bags.view', 'carriers.manage'] },
  { path: '/sla-definitions', labelKey: 'nav.slaDefinitions', section: 'admin', guard: 'admin', viewPermissions: ['sla_definitions.view'] },
  { path: '/scheduled-tasks', labelKey: 'nav.scheduledTasks', section: 'admin', guard: 'admin', viewPermissions: ['scheduled_tasks.view'] },
  { path: '/queue-stats', labelKey: 'nav.queueStats', section: 'admin', guard: 'admin', viewPermissions: ['settings.view'] },
  { path: '/webhooks', labelKey: 'nav.webhooks', section: 'admin', guard: 'admin', viewPermissions: ['webhooks.view'] },
  { path: '/integrations', labelKey: 'nav.integrations', section: 'admin', guard: 'admin', viewPermissions: ['integration_connections.view', 'integration_providers.view', 'integration_sync_logs.view'] },
  { path: '/message-templates', labelKey: 'nav.messageTemplates', section: 'admin', guard: 'admin', viewPermissions: ['settings.view'] },
  { path: '/document-templates', keywords: ['contrato', 'adhesion', 'firma', 'legal'], labelKey: 'nav.documentTemplates', section: 'admin', guard: 'admin', requiredLocale: 'MX', viewPermissions: ['document_templates.view'] },
  { path: '/ai-support', keywords: ['assistant', 'asistente', 'chatbot', 'claude', 'llm'], labelKey: 'nav.aiSupport', section: 'admin', guard: 'admin', viewPermissions: ['support.conversations.view', 'support.kb.view', 'ai.policy.read', 'ai.providers.read'] },
  { path: '/noc-insights', labelKey: 'nav.nocInsights', section: 'network', guard: 'admin', viewPermissions: ['noc_ai.read'] },
  { path: '/dsar', labelKey: 'nav.dsar', section: 'admin', guard: 'admin', viewPermissions: ['clients.view', 'dsar_requests.manage', 'connection_logs.export'] },
  { path: '/dr-drill', labelKey: 'nav.drDrill', section: 'admin', guard: 'admin', installOperatorOnly: true, viewPermissions: ['settings.view'] },
  { path: '/backups', labelKey: 'nav.backups', section: 'admin', guard: 'admin', installOperatorOnly: true, viewPermissions: ['backup_settings.view'] },
  { path: '/standby-servers', keywords: ['replica', 'failover', 'respaldo', 'reserva'], labelKey: 'nav.standbyServers', section: 'admin', guard: 'admin', installOperatorOnly: true, viewPermissions: ['settings.view'] },
  { path: '/admin/user-tunnels', labelKey: 'nav.adminUserTunnels', tabLabelKey: 'nav.tabNames.tunnels', section: 'admin', guard: 'admin', viewPermissions: ['wireguard.peers.admin'] },
];

// =============================================================================
// Visibility + tree helpers
// =============================================================================

export interface NavUser {
  role: string;
  organization_locale?: string;
  permissions?: string[];
  is_install_operator?: boolean;
}

type Visibility = {
  guard?: Guard; roles?: Role[]; requiredLocale?: 'MX'; requiredAnyPermissions?: string[];
  viewPermissions?: string[]; installOperatorOnly?: boolean;
};

/**
 * Whether the session's resolved permissions open a page, or null when the
 * session has none (then the role tiers decide). Custom groups and grants to
 * built-in groups count exactly as the backend counts them (FE-25).
 */
export function permitsByPermissions(user: NavUser, node: Visibility): boolean | null {
  if (!Array.isArray(user.permissions)) return null;
  const needed = node.viewPermissions ?? node.requiredAnyPermissions;
  if (!needed) return null;
  return needed.some(permission => user.permissions!.includes(permission));
}

export function canSee(user: NavUser, node: Visibility): boolean {
  if (node.requiredLocale && user.organization_locale !== node.requiredLocale) return false;
  if (node.installOperatorOnly && user.is_install_operator !== true) return false;
  if (user.role === 'admin') return true;
  const byPermissions = permitsByPermissions(user, node);
  if (byPermissions !== null) return byPermissions;
  if (node.requiredAnyPermissions
      && !node.requiredAnyPermissions.some(permission => user.permissions?.includes(permission))) return false;
  // A row whose route guard the user fails would render <NotAllowed/> — hide it.
  if (node.guard && node.guard !== 'any' && !hasRole(user.role, node.guard)) return false;
  // readonly sees everything its guards allow after any explicit permission gate.
  if (user.role === 'readonly') return true;
  return !node.roles || node.roles.includes(user.role as Role);
}

/** Rail rows of a section in registry order. A section with TABSETS has none: see visibleRailRows. */
export function visibleRailItems(user: NavUser, sectionId: SectionId): RouteDef[] {
  return ROUTES.filter(r => r.section === sectionId && r.rail && canSee(user, r));
}

/** The pages of a tab set this user can open, in tab order. */
export function visibleTabs(user: NavUser, tabset: TabsetDef): RouteDef[] {
  return tabset.paths.flatMap(path => {
    const route = ROUTES.find(r => r.path === path);
    return route && canSee(user, route) ? [route] : [];
  });
}

/** The tab set a pathname belongs to (a detail page belongs with its list). */
export function tabsetForPath(pathname: string): TabsetDef | null {
  const route = routeForPath(pathname);
  return route ? TABSETS.find(set => set.paths.includes(route.path)) ?? null : null;
}

/** One row of the sidebar: a page, or a tab set standing for several pages. */
export interface RailRow {
  key: string;
  labelKey: string;
  /** Where the row leads when no page of it was opened before. */
  to: string;
  /** Every page the row stands for; the row is current on any of them. */
  paths: string[];
  /** Set for a tab set: the id under which its last-opened page is remembered. */
  tabset?: string;
  sub?: string;
}

/** The sidebar rows of a section: its tab sets where it has them, else its rail pages. */
export function visibleRailRows(user: NavUser, sectionId: SectionId): RailRow[] {
  const sets = TABSETS.filter(set => set.section === sectionId);
  if (sets.length === 0) {
    return visibleRailItems(user, sectionId).map(r => ({ key: r.path, labelKey: r.labelKey, to: r.path, paths: [r.path], sub: r.sub }));
  }
  return sets.filter(set => !set.setup).flatMap((set): RailRow[] => {
    const tabs = visibleTabs(user, set);
    if (tabs.length === 0) return [];
    // Someone who can open only one page of a set sees that page by its own name.
    const labelKey = tabs.length === 1 ? tabs[0].labelKey : set.labelKey;
    return [{ key: set.id, labelKey, to: tabs[0].path, paths: tabs.map(tab => tab.path), tabset: set.id }];
  }).concat(setupRow(user, sectionId));
}

/** The setup cards of a section this user has anything in. */
export function visibleSetupCards(user: NavUser, sectionId: SectionId): { set: TabsetDef; items: RouteDef[] }[] {
  return TABSETS.filter(set => set.section === sectionId && set.setup)
    .map(set => ({ set, items: visibleTabs(user, set) }))
    .filter(card => card.items.length > 0);
}

/** The one sidebar row standing for a section's setup page and everything on it. */
function setupRow(user: NavUser, sectionId: SectionId): RailRow[] {
  const page = SETUP_PAGES[sectionId];
  const pages = visibleSetupCards(user, sectionId).flatMap(card => card.items);
  if (!page || pages.length === 0) return [];
  // One setup page only: the row is that page, by its own name.
  if (pages.length === 1) return [{ key: 'setup', labelKey: pages[0].labelKey, to: pages[0].path, paths: [pages[0].path] }];
  return [{ key: 'setup', labelKey: page.labelKey, to: page.path, paths: [page.path, ...pages.map(r => r.path)] }];
}

/** Where the "back to setup" link of a setup page leads, or null when the person has only that one. */
export function setupPageFor(user: NavUser, tabset: TabsetDef): { path: string; labelKey: string } | null {
  const page = SETUP_PAGES[tabset.section];
  if (!tabset.setup || !page) return null;
  return visibleSetupCards(user, tabset.section).flatMap(card => card.items).length > 1 ? page : null;
}

/** Everything reachable in a section (rail + hub cards) — the "View all N" count. */
export function visibleSectionCount(user: NavUser, sectionId: SectionId): number {
  return ROUTES.filter(r => r.section === sectionId && canSee(user, r)).length;
}

/** Whether the hub header link / "View all" row may be shown. */
export function canSeeHub(user: NavUser, section: SectionDef): boolean {
  if (section.kind !== 'hub' || !section.hubPath) return false;
  // With resolved permissions, a hub is worth opening when it has a card to show.
  if (Array.isArray(user.permissions) && user.role !== 'admin') return visibleSectionCount(user, section.id) > 0;
  return canSee(user, { guard: section.hubGuard, roles: section.hubRoles });
}

/** Hub card contents for HubPage, keyed by card id in HUB_CARDS order. */
export function visibleHubCards(user: NavUser, sectionId: SectionId): { card: string; labelKey: string; items: RouteDef[] }[] {
  const sets = TABSETS.filter(set => set.section === sectionId);
  if (sets.length > 0) {
    // One grouping, not two: the hub shows the same sets as the sidebar.
    return sets
      .map(set => ({ card: set.id, labelKey: set.labelKey, items: visibleTabs(user, set) }))
      .filter(c => c.items.length > 0);
  }
  const order = HUB_CARDS[sectionId] ?? [];
  return order
    .map(card => ({
      card,
      labelKey: `nav.cards.${card}`,
      items: ROUTES.filter(r => r.section === sectionId && r.card === card && canSee(user, r)),
    }))
    .filter(c => c.items.length > 0);
}

const HUB_PATHS: Record<string, SectionId> = { '/billing': 'billing', '/network': 'network', '/admin': 'admin', '/network/setup': 'network', '/billing/setup': 'billing', '/admin/setup': 'admin' };

/** Owning section for a pathname (active trail) — longest-prefix match. */
export function sectionForPath(pathname: string): SectionId | null {
  if (pathname === '/') return 'dashboard';
  const candidates: { path: string; section: SectionId }[] = [
    ...ROUTES.map(r => ({ path: r.path, section: r.section })),
    ...Object.entries(HUB_PATHS).map(([path, section]) => ({ path, section })),
  ];
  let best: { path: string; section: SectionId } | null = null;
  for (const c of candidates) {
    if (pathname === c.path || pathname.startsWith(`${c.path}/`)) {
      if (!best || c.path.length > best.path.length) best = c;
    }
  }
  return best?.section ?? null;
}

/** Best matching registered route for a pathname (detail pages inherit their list label). */
export function routeForPath(pathname: string): RouteDef | null {
  let best: RouteDef | null = null;
  for (const route of ROUTES) {
    if (pathname === route.path || pathname.startsWith(`${route.path}/`)) {
      if (!best || route.path.length > best.path.length) best = route;
    }
  }
  return best;
}

/** Section auto-opened on first load, per persona. */
export function defaultExpandedSection(role: string): SectionId | null {
  switch (role) {
    case 'technician': return 'fieldops';
    case 'billing': return 'billing';
    case 'support': return 'support';
    case 'readonly': return null;
    default: return 'clients'; // admin
  }
}
