// The tabs of the Reports page and who may see each.

export const ALL_TABS = ['dashboard', 'revenue', 'growth', 'aging', 'technicians', 'exports', 'network', 'compliance', 'scheduled', 'custom', 'widgets'] as const;
export type Tab = typeof ALL_TABS[number];

// What each tab's own requests ask for on the server; any one of them is
// enough. Widgets belong to the person who made them, so the dashboard is only
// of use to someone who may make them.
export const TAB_PERMISSIONS: Record<Tab, readonly string[]> = {
  dashboard: ['dashboard_widgets.manage'],
  revenue: ['invoices.view'],
  growth: ['clients.view'],
  aging: ['invoices.view'],
  technicians: ['reports.technicians', 'audit_logs.view'],
  exports: ['clients.export', 'contracts.export', 'invoices.export', 'payments.export'],
  network: ['reports.view'],
  compliance: ['reports.view'],
  scheduled: ['reports.schedule'],
  custom: ['custom_reports.view'],
  widgets: ['dashboard_widgets.manage'],
};
