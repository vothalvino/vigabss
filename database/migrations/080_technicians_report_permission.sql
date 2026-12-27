-- =============================================================================
-- Migration 080 — the Technicians report has a permission of its own
-- =============================================================================
-- The report opened only for people who may read the audit log. It now also
-- opens with reports.technicians, which the technician_lead group gets, so a
-- field team's lead can see the team's work without being given the audit log.
-- Whoever reads the audit log keeps the report. admin and manager, who already
-- open it that way, get the permission too, as with every new one.
-- Safe to run again: nothing is added twice.
-- =============================================================================

INSERT IGNORE INTO permissions (name, description, module) VALUES
  ('reports.technicians', 'Open the Technicians report: jobs assigned, completed and cancelled per technician, and how long they took', 'reports');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name = 'reports.technicians'
 WHERE r.name IN ('admin', 'manager', 'technician_lead')
   AND r.is_system = 1;
