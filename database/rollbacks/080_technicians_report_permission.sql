-- Rollback 080 — removes reports.technicians and every grant of it. The
-- Technicians report opens with audit_logs.view again.
DELETE rp FROM role_permissions rp
  JOIN permissions p ON p.id = rp.permission_id
 WHERE p.name = 'reports.technicians';
DELETE FROM permissions WHERE name = 'reports.technicians';
