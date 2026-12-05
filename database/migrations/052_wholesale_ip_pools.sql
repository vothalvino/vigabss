-- =============================================================================
-- Migration 052 — an IP pool can be reserved for wholesale clients
-- =============================================================================
-- A pool already says which kind of client it serves (residential, business,
-- corporate, government, or mixed). Wholesale was the one client type without
-- a pool of its own. A new contract now takes a pool of its client's type, so
-- the list has to cover all five.
--
-- Safe to re-run: the column is widened only while it does not list wholesale.
-- =============================================================================

SET @widen := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE ip_pools
     MODIFY COLUMN service_type ENUM(''residential'', ''business'', ''corporate'', ''government'', ''wholesale'', ''mixed'')
       NULL DEFAULT ''mixed'' COMMENT ''Subscriber class this pool is intended to serve''',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'ip_pools' AND column_name = 'service_type'
    AND column_type NOT LIKE '%wholesale%');
PREPARE stmt FROM @widen;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
