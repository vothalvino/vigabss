-- Rollback 059 — promotions go back to a saved form nothing reads.
DROP TABLE IF EXISTS contract_promotions;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN inventory_item_id', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'inventory_item_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN monthly_discount_months', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'monthly_discount_months');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN monthly_discount_value', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'monthly_discount_value');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN monthly_discount_type', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'monthly_discount_type');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN install_discount_value', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'install_discount_value');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN install_discount_type', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'install_discount_type');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1, 'ALTER TABLE promotions DROP COLUMN kind', 'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'kind');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

