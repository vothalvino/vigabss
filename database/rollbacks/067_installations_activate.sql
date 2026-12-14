-- Rollback for migration 067 — remove installations.activate.
DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.name = 'installations.activate';
DELETE FROM permissions WHERE name = 'installations.activate';
