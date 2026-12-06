-- Rollback 053 — plans lose their class; every plan is treated as shared again.
ALTER TABLE plans DROP COLUMN service_class;
