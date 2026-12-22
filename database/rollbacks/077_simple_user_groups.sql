-- Rollback 077 — built-in staff groups rebuilt on the permission areas
-- Honest limits: the hand-ticked permission lists the eight groups had before
-- are NOT rebuilt (the migration replaced them and kept no copy), and the
-- descriptions stay. This undoes what can be undone exactly: people moved
-- out of auditor go back to it as their main group, and the two decisions
-- that changed what a group may do are reversed (Support and Support lead
-- lose the equipment restart, Read only gets the audit log back).
UPDATE users u
  JOIN roles ro ON ro.id = u.group_id AND ro.name = 'readonly' AND ro.is_system = 1
  JOIN roles a ON a.name = 'auditor' AND a.is_system = 1
  JOIN user_extra_groups xg ON xg.user_id = u.id AND xg.role_id = a.id
   SET u.group_id = a.id;
DELETE xg FROM user_extra_groups xg
  JOIN users u ON u.id = xg.user_id AND u.group_id = xg.role_id;
DELETE rp FROM role_permissions rp
  JOIN roles r ON r.id = rp.role_id AND r.name IN ('support', 'support_lead') AND r.is_system = 1
  JOIN permissions p ON p.id = rp.permission_id AND p.name = 'devices.reboot';
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name = 'audit_logs.view'
 WHERE r.name = 'readonly' AND r.is_system = 1;
