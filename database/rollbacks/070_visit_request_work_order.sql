-- Rollback for migration 070 — drop portal_service_requests.work_order_id.

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE portal_service_requests DROP KEY idx_psr_work_order, DROP COLUMN work_order_id',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'portal_service_requests' AND column_name = 'work_order_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
