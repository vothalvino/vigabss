-- =============================================================================
-- Migration 050 — providers that only accept registered IP addresses
-- =============================================================================
-- Some payment gateways and PAC providers accept calls only from IP addresses
-- registered with them. `ip_restricted` marks such a provider, so the pages
-- can show which addresses to register: this server's, and each standby
-- server's, which calls the provider after a switch-over.
--
-- Safe to re-run: each column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE payment_gateways
     ADD COLUMN ip_restricted TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''TRUE = the provider only accepts calls from registered IP addresses'' AFTER status',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'payment_gateways' AND column_name = 'ip_restricted');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE pac_providers
     ADD COLUMN ip_restricted TINYINT(1) NOT NULL DEFAULT 0 COMMENT ''TRUE = the provider only accepts calls from registered IP addresses'' AFTER status',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'pac_providers' AND column_name = 'ip_restricted');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
