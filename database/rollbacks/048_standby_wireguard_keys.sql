-- Rollback 048 — the main server no longer records whether a standby holds
-- the WireGuard keys. The keys themselves stay on the standby.

ALTER TABLE standby_servers
  DROP COLUMN wireguard_keys_error,
  DROP COLUMN wireguard_keys,
  DROP COLUMN wireguard_keys_at;
