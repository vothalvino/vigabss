-- Rollback 063 — the discount columns are dropped; discount lines stay as plain negative lines.
SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE quote_items DROP FOREIGN KEY fk_quote_items_discount_by, DROP COLUMN discount_by, DROP COLUMN discount_reason',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'quote_items' AND column_name = 'discount_reason');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE invoice_items DROP FOREIGN KEY fk_invoice_items_discount_by, DROP COLUMN discount_by, DROP COLUMN discount_reason',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'invoice_items' AND column_name = 'discount_reason');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

