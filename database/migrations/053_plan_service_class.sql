-- =============================================================================
-- Migration 053 — a plan is shared or dedicated
-- =============================================================================
-- A dedicated plan is a service with its own capacity and addresses (a
-- company or government line, a wholesale feed). A shared plan is the ordinary
-- home or small-business service. The class decides which address pool a
-- contract takes: a company or government client on a shared plan is served
-- from the business pool like any small business, and only on a dedicated plan
-- from the pool set aside for its type. A wholesale client can only be put on
-- a dedicated plan.
--
-- Every existing plan is shared. Safe to re-run: the column is added only
-- when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE plans
     ADD COLUMN service_class ENUM(''shared'', ''dedicated'') NOT NULL DEFAULT ''shared''
       COMMENT ''shared = ordinary home or business service; dedicated = own capacity and addresses (migration 053)'' AFTER access_technology',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'plans' AND column_name = 'service_class');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
