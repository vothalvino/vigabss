-- =============================================================================
-- Migration 069 — the address of a standby's own page
-- =============================================================================
-- A standby is made the main server from its own status page, which is served
-- at the standby's own address. The main server only knew the IP address its
-- reports came from, so the Standby servers page could not link to that page.
-- The standby now reports its own address with every report.
--
-- Safe to re-run: the column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE standby_servers
     ADD COLUMN own_url VARCHAR(255) NULL COMMENT ''The standby''''s own https address, as it reports it; its status page is there (migration 069)'' AFTER last_address',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'standby_servers' AND column_name = 'own_url');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
