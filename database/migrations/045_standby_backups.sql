-- =============================================================================
-- Migration 045 — the backups a standby server keeps
-- =============================================================================
-- A standby takes a daily backup of its copy of the database and keeps it on
-- its own disk. It tells the main server about the newest one with each
-- status report:
--
--   last_backup_at     when the newest backup on the standby was taken
--   last_backup_bytes  its size
--   last_backup_error  why the last attempt failed, or NULL
--
-- Safe to re-run: each column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE standby_servers
     ADD COLUMN last_backup_at DATETIME NULL COMMENT ''UTC time of the newest backup kept on the standby'' AFTER standby_version,
     ADD COLUMN last_backup_bytes BIGINT UNSIGNED NULL COMMENT ''Size of that backup'' AFTER last_backup_at,
     ADD COLUMN last_backup_error VARCHAR(300) NULL COMMENT ''Why the standby''''s last backup attempt failed'' AFTER last_backup_bytes',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'standby_servers' AND column_name = 'last_backup_at');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
