-- =============================================================================
-- Migration 048 — whether a standby server holds the WireGuard keys
-- =============================================================================
-- A standby copies the main server's WireGuard hub keys, so the routers keep
-- their tunnels after a switch-over. It tells the main server how that went
-- with each status report:
--
--   wireguard_keys_at     when it last asked for the keys and got an answer
--   wireguard_keys        'copied', or 'none' when the main server has no keys
--   wireguard_keys_error  why the last attempt failed, or NULL
--
-- Safe to re-run: each column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE standby_servers
     ADD COLUMN wireguard_keys_at DATETIME NULL COMMENT ''UTC time the standby last got an answer about the WireGuard keys'' AFTER last_files_error,
     ADD COLUMN wireguard_keys VARCHAR(10) NULL COMMENT ''copied, or none when the main server has no keys'' AFTER wireguard_keys_at,
     ADD COLUMN wireguard_keys_error VARCHAR(300) NULL COMMENT ''Why the standby''''s last copy of the WireGuard keys failed'' AFTER wireguard_keys',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'standby_servers' AND column_name = 'wireguard_keys_at');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
