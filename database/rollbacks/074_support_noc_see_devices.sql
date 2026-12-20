-- Rollback 074 — support and NOC operators can see devices
DELETE rp FROM role_permissions rp
  JOIN permissions p ON p.id = rp.permission_id
  JOIN roles r ON r.id = rp.role_id
 WHERE p.name = 'devices.view' AND r.name IN ('support', 'noc_operator') AND r.is_system = 1;
