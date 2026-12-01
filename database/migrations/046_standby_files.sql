-- =============================================================================
-- Migration 046 — the uploaded files a standby server copies
-- =============================================================================
-- A standby also copies the main server's uploaded documents (storage/, except
-- backups). It tells the main server how that went with each status report:
--
--   last_files_at     when its copy of the files was last brought up to date
--   last_files_count  how many files that was
--   last_files_error  why the last attempt failed, or NULL
--
-- Safe to re-run: each column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE standby_servers
     ADD COLUMN last_files_at DATETIME NULL COMMENT ''UTC time the standby last finished copying the uploaded files'' AFTER last_backup_error,
     ADD COLUMN last_files_count INT UNSIGNED NULL COMMENT ''How many uploaded files the standby holds'' AFTER last_files_at,
     ADD COLUMN last_files_error VARCHAR(300) NULL COMMENT ''Why the standby''''s last copy of the files failed'' AFTER last_files_count',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'standby_servers' AND column_name = 'last_files_at');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
