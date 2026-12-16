-- Rollback 072 — customer routers managed through GenieACS
DROP TABLE IF EXISTS cpe_acs_logins;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE cpe_devices DROP COLUMN acs_device_id', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'cpe_devices' AND column_name = 'acs_device_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE cpe_tasks DROP COLUMN acs_task_id', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'cpe_tasks' AND column_name = 'acs_task_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
