-- =============================================================================
-- Migration 075 — Support lead and Technician lead groups
-- =============================================================================
-- Two built-in groups for the person who runs a team:
--
--   support_lead     everything the support group holds, plus the team's
--                    reports (generate, export) and removing a ticket attachment.
--   technician_lead  everything the technician group holds, plus opening and
--                    removing work orders and what is attached to them, starting
--                    an installation, the team's reports, and reviewing an
--                    installation speed test that was typed in by hand.
--
-- Both can see devices. Each group starts as a copy of its team's group as it
-- is when this runs, and every grant is an ordinary one that an administrator
-- can untick. Safe to run again: nothing is added twice, and a grant that was
-- unticked comes back only if the migration itself is re-run.
-- =============================================================================

INSERT INTO roles (name, description, kind, is_system)
SELECT 'support_lead', 'Support lead — everything support can do, plus the team''s reports', 'support', 1
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'support_lead');

INSERT INTO roles (name, description, kind, is_system)
SELECT 'technician_lead', 'Technician lead — everything a technician can do, plus assigning work orders and reviewing speed tests', 'technician', 1
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = 'technician_lead');

-- Start each lead from its team's group.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT ld.id, rp.permission_id
  FROM roles ld
  JOIN roles base ON base.name = 'support' AND base.is_system = 1 AND base.deleted_at IS NULL
  JOIN role_permissions rp ON rp.role_id = base.id
 WHERE ld.name = 'support_lead' AND ld.is_system = 1;

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT ld.id, rp.permission_id
  FROM roles ld
  JOIN roles base ON base.name = 'technician' AND base.is_system = 1 AND base.deleted_at IS NULL
  JOIN role_permissions rp ON rp.role_id = base.id
 WHERE ld.name = 'technician_lead' AND ld.is_system = 1;

-- What a lead holds on top of the team.
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name IN (
    'devices.view', 'reports.generate', 'reports.export', 'ticket_attachments.delete')
 WHERE r.name = 'support_lead' AND r.is_system = 1;

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name IN (
    'devices.view', 'reports.generate', 'reports.export',
    'work_orders.create', 'work_orders.delete',
    'work_order_attachments.delete', 'work_order_materials.delete',
    'installations.start', 'speed_tests.approve')
 WHERE r.name = 'technician_lead' AND r.is_system = 1;
