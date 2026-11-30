-- Rollback 045 — the main server no longer records the backups a standby keeps.
-- The backups themselves stay on the standby.

ALTER TABLE standby_servers
  DROP COLUMN last_backup_error,
  DROP COLUMN last_backup_bytes,
  DROP COLUMN last_backup_at;
