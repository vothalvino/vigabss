-- =============================================================================
-- Migration 063 — discounts on invoices and quotes
-- =============================================================================
-- A discount is a line of the document with a negative price. It carries why
-- it was given and who gave it, which is what marks it as a discount.
--
-- Safe to re-run: the columns are added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE invoice_items
     ADD COLUMN discount_reason VARCHAR(255) NULL COMMENT ''Set on a discount line: why the discount was given. NULL = an ordinary line (migration 063)'',
     ADD COLUMN discount_by BIGINT UNSIGNED NULL COMMENT ''The user who gave the discount (migration 063)'',
     ADD CONSTRAINT fk_invoice_items_discount_by FOREIGN KEY (discount_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'invoice_items' AND column_name = 'discount_reason');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE quote_items
     ADD COLUMN discount_reason VARCHAR(255) NULL COMMENT ''Set on a discount line: why the discount was given. NULL = an ordinary line (migration 063)'',
     ADD COLUMN discount_by BIGINT UNSIGNED NULL COMMENT ''The user who gave the discount (migration 063)'',
     ADD CONSTRAINT fk_quote_items_discount_by FOREIGN KEY (discount_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'quote_items' AND column_name = 'discount_reason');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

