-- =============================================================================
-- Migration 068 — the installation charge agreed on a service order
-- =============================================================================
-- The office can set, on a service order, the installation charge to invoice
-- when its service is activated. Whoever activates the service, including the
-- technician from the phone, then invoices exactly that amount without needing
-- the general permission to create invoices. Setting or changing the amount
-- needs invoices.create.
--
-- NULL = no charge agreed: activation invoices nothing unless the person
-- activating may create invoices and enters one.
--
-- Safe to re-run: the column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE service_orders
     ADD COLUMN installation_fee DECIMAL(12,2) NULL COMMENT ''Installation charge before tax to invoice at activation; NULL = none agreed (migration 068)'' AFTER notes',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'service_orders' AND column_name = 'installation_fee');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
