-- =============================================================================
-- Migration 047 — the scheduled task that watches the standby servers
-- =============================================================================
-- Every five minutes the main server looks at its standby servers and tells
-- the install operator when one disconnects, stops following the database,
-- falls behind or fails its backup, and again when it is back to normal.
--
-- Safe to re-run: the task is added only when missing.
-- =============================================================================

INSERT INTO scheduled_tasks
    (organization_id, task_name, task_type, description, cron_expression,
     priority, is_enabled)
SELECT NULL,
       'standby_watch',
       'maintenance',
       'Tell the install operator when a standby server disconnects, stops following, falls behind or fails its backup',
       '*/5 * * * *',
       'normal',
       TRUE
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM scheduled_tasks WHERE task_name = 'standby_watch');
