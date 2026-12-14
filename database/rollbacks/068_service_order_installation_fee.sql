-- Rollback for migration 068 — drop service_orders.installation_fee.
SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE service_orders DROP COLUMN installation_fee',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'service_orders' AND column_name = 'installation_fee');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
