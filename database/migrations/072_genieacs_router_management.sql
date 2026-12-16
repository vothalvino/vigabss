-- =============================================================================
-- Migration 072 — customer routers managed through GenieACS
-- =============================================================================
-- GenieACS runs as its own service beside VigaBSS and speaks TR-069 to the
-- customers' routers. VigaBSS stays in front of it:
--
--   cpe_acs_logins       the login an organization's routers use to check in.
--                        It decides which organization a new router belongs to.
--   cpe_devices.acs_device_id   the router's id inside GenieACS
--   cpe_tasks.acs_task_id       the GenieACS task that carries out this one
--
-- Safe to re-run: each column is added only when missing.
-- =============================================================================

CREATE TABLE IF NOT EXISTS cpe_acs_logins (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id     BIGINT UNSIGNED NOT NULL,
    username            VARCHAR(64)     NOT NULL COMMENT 'Typed into the router; unique over the whole installation',
    password_encrypted  TEXT            NOT NULL COMMENT 'AES-256-GCM (utils/encryption.js)',
    created_at          TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at          TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cpe_acs_logins_org (organization_id),
    UNIQUE KEY uq_cpe_acs_logins_username (username),
    CONSTRAINT fk_cpe_acs_logins_org FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='The login an organization''s routers use to check in over TR-069 (migration 072)';

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE cpe_devices
     ADD COLUMN acs_device_id VARCHAR(255) NULL COMMENT ''The router''''s id inside GenieACS, set at its first check-in (migration 072)'' AFTER acs_password_hash',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'cpe_devices' AND column_name = 'acs_device_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE cpe_tasks
     ADD COLUMN acs_task_id VARCHAR(64) NULL COMMENT ''The GenieACS task that carries out this one (migration 072)'' AFTER error_message',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'cpe_tasks' AND column_name = 'acs_task_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
