-- Rollback 065 — the billing, support and read-only roles lose the churn
-- scores again. Admin and the NOC operator held them before the migration.
DELETE rp FROM role_permissions rp
  JOIN roles r ON r.id = rp.role_id AND r.is_system = 1 AND r.name IN ('billing', 'support', 'readonly')
  JOIN permissions p ON p.id = rp.permission_id AND p.name = 'churn_scores.view';
