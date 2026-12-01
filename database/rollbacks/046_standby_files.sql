-- Rollback 046 — the main server no longer records a standby's copy of the
-- uploaded files. The files themselves stay on the standby.

ALTER TABLE standby_servers
  DROP COLUMN last_files_error,
  DROP COLUMN last_files_count,
  DROP COLUMN last_files_at;
