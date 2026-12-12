-- =============================================================================
-- Migration 065 — whoever opens Churn Analytics can read the churn scores
-- =============================================================================
-- Churn Analytics ranks clients by the stored churn score now. The page is
-- opened with lifecycle.view, but the scores are read with churn_scores.view,
-- which only admin and the NOC operator held. Every system role that holds
-- lifecycle.view gets churn_scores.view. Computing the scores stays as it was.
--
-- Safe to re-run: INSERT IGNORE adds nothing the second time.
-- =============================================================================
INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT rp.role_id, target.id
  FROM role_permissions rp
  JOIN roles r ON r.id = rp.role_id AND r.is_system = 1
  JOIN permissions held ON held.id = rp.permission_id AND held.name = 'lifecycle.view'
  JOIN permissions target ON target.name = 'churn_scores.view';
