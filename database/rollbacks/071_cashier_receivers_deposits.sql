-- Rollback for migration 071 — drop cash_deposits, cashier_receivers and
-- cash_reconciliation_pickups.started_by.

DROP TABLE IF EXISTS cash_deposits;
DROP TABLE IF EXISTS cashier_receivers;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE cash_reconciliation_pickups DROP KEY idx_cash_recon_pickups_taken_by, DROP COLUMN started_by',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'cash_reconciliation_pickups' AND column_name = 'started_by');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
