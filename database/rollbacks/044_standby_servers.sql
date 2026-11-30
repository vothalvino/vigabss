-- Rollback 044 — drops the list of standby servers. A paired standby can no
-- longer sign in and stops receiving changes.

DROP TABLE IF EXISTS standby_servers;
