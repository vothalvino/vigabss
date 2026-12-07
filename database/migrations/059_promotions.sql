-- =============================================================================
-- Migration 059 — promotions that do something
-- =============================================================================
-- A promotion was a saved form nothing read. It is now one of two things: an
-- install promotion, chosen on a new contract, which lowers the installation
-- charge, the monthly price of the first invoices, or both; or a product
-- promotion, which lowers the price of one inventory product.
--
-- contract_promotions keeps the terms a contract was given, copied at the
-- time, so editing or ending a promotion never changes a contract that
-- already has it. It also counts how many invoices have carried the discount.
--
-- Safe to re-run: each column is added only when missing, the old discount is
-- relaxed only while it is still required, and the table is created only when
-- missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN kind ENUM(''install'',''product'') NOT NULL DEFAULT ''install'' COMMENT ''install = offered on a new contract; product = a lower price on one inventory product (migration 059)'' AFTER is_active',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'kind');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN install_discount_type ENUM(''percentage'',''fixed_amount'') NULL COMMENT ''How the installation charge is lowered; NULL = it is not (migration 059)'' AFTER kind',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'install_discount_type');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN install_discount_value DECIMAL(10,2) NULL COMMENT ''Percent (0-100) or amount taken off the installation charge (migration 059)'' AFTER install_discount_type',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'install_discount_value');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN monthly_discount_type ENUM(''percentage'',''fixed_amount'') NULL COMMENT ''How the monthly price is lowered in the first months; NULL = it is not (migration 059)'' AFTER install_discount_value',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'monthly_discount_type');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN monthly_discount_value DECIMAL(10,2) NULL COMMENT ''Percent (0-100) or amount taken off the monthly price (migration 059)'' AFTER monthly_discount_type',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'monthly_discount_value');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN monthly_discount_months TINYINT UNSIGNED NULL COMMENT ''How many first invoices carry the monthly discount (migration 059)'' AFTER monthly_discount_value',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'monthly_discount_months');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE promotions
     ADD COLUMN inventory_item_id BIGINT UNSIGNED NULL COMMENT ''The product a product promotion lowers the price of (migration 059)'' AFTER monthly_discount_months',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'inventory_item_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- The old single discount is now the product promotion's; an install
-- promotion leaves it empty.
SET @relax := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE promotions
     MODIFY COLUMN discount_type ENUM(''percentage'', ''fixed_amount'') NULL DEFAULT NULL
       COMMENT ''Product promotion: percentage = % off the product price; fixed_amount = amount off. NULL on an install promotion'',
     MODIFY COLUMN discount_value DECIMAL(10, 2) NULL
       COMMENT ''Product promotion: percent (0.00-100.00) or amount. NULL on an install promotion''',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'promotions' AND column_name = 'discount_value' AND is_nullable = 'NO');
PREPARE stmt FROM @relax;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS contract_promotions (
    id                      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id         BIGINT UNSIGNED NULL     COMMENT 'Owning tenant; NULL = single-tenant deployment',
    contract_id             BIGINT UNSIGNED NOT NULL COMMENT 'The contract that was given the promotion; one per contract',
    promotion_id            BIGINT UNSIGNED NULL     COMMENT 'The promotion the terms were copied from; NULL once it is gone',
    name                    VARCHAR(150)    NOT NULL COMMENT 'The promotion''s name when it was given',
    install_discount_type   ENUM('percentage','fixed_amount') NULL,
    install_discount_value  DECIMAL(10,2)   NULL,
    install_discount_amount DECIMAL(10,2)   NULL     COMMENT 'What was taken off the installation charge; NULL until the installation is invoiced',
    monthly_discount_type   ENUM('percentage','fixed_amount') NULL,
    monthly_discount_value  DECIMAL(10,2)   NULL,
    monthly_discount_months TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'How many invoices carry the monthly discount',
    months_applied          TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'How many invoices have carried it so far',
    created_by              BIGINT UNSIGNED NULL,
    created_at              TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at              TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_contract_promotions_contract (contract_id),
    KEY idx_contract_promotions_organization_id (organization_id),
    KEY idx_contract_promotions_promotion_id (promotion_id),
    CONSTRAINT fk_contract_promotions_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_contract_promotions_contract FOREIGN KEY (contract_id)
        REFERENCES contracts (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_contract_promotions_promotion FOREIGN KEY (promotion_id)
        REFERENCES promotions (id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_contract_promotions_created_by FOREIGN KEY (created_by)
        REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The promotion terms a contract was given, and how much of them is used (migration 059)';
