-- Rollback for migration 069 — drop standby_servers.own_url.

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE standby_servers DROP COLUMN own_url',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'standby_servers' AND column_name = 'own_url');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
