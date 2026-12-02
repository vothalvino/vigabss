-- Rollback 047 — the main server no longer watches its standby servers.

DELETE FROM scheduled_tasks WHERE task_name = 'standby_watch';
DELETE FROM ops_alert_deliveries WHERE alert_key LIKE 'standby:%';
