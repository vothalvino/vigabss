-- =============================================================================
-- Migration 056 — what an operator's public page has to show
-- =============================================================================
-- A plan carries the number its tariff was registered under, and the Mexican
-- profile of an organization carries where its code of commercial practices
-- and its code of ethics are published. The plan's number can be printed on
-- the contract; the two links appear in the client portal's footer.
--
-- Safe to re-run: each column is added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE plans
     ADD COLUMN tariff_registration_number VARCHAR(40) NULL
       COMMENT ''Number the regulator registered this plan''''s tariff under; NULL = none recorded (migration 056)'' AFTER service_class',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'plans' AND column_name = 'tariff_registration_number');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE organization_mx_profiles
     ADD COLUMN codigo_practicas_url VARCHAR(500) NULL
       COMMENT ''URL of the published Codigo de Practicas Comerciales; NULL = none (migration 056)'' AFTER carta_derechos_url',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'organization_mx_profiles' AND column_name = 'codigo_practicas_url');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE organization_mx_profiles
     ADD COLUMN codigo_etica_url VARCHAR(500) NULL
       COMMENT ''URL of the published Codigo de Etica; NULL = none (migration 056)'' AFTER codigo_practicas_url',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'organization_mx_profiles' AND column_name = 'codigo_etica_url');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
