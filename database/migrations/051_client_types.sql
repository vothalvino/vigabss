-- =============================================================================
-- Migration 051 — five client types, chosen on the lead
-- =============================================================================
-- A client is one of five kinds: residential (a home), business (a shop or
-- small office), corporate (a company), government, or wholesale (another
-- provider buying to resell). The two older names, personal and company, meant
-- the same as residential and business and are folded into them.
--
-- A lead now carries the type too, so it is chosen once, at the first contact,
-- and copied to the client when the lead is converted.
--
-- Safe to re-run: the updates match nothing the second time, the client column
-- is narrowed only while it still lists the older names, and the lead column
-- is added only when missing.
-- =============================================================================

UPDATE clients SET client_type = 'residential' WHERE client_type = 'personal';
UPDATE clients SET client_type = 'business' WHERE client_type = 'company';

SET @narrow := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE clients
     MODIFY COLUMN client_type ENUM(''residential'', ''business'', ''corporate'', ''government'', ''wholesale'')
       NOT NULL DEFAULT ''residential''',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'clients' AND column_name = 'client_type'
    AND column_type LIKE '%personal%');
PREPARE stmt FROM @narrow;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE leads
     ADD COLUMN client_type ENUM(''residential'', ''business'', ''corporate'', ''government'', ''wholesale'')
       NOT NULL DEFAULT ''residential'' COMMENT ''Kind of client this prospect would be; copied to the client on conversion'' AFTER company',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'leads' AND column_name = 'client_type');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- A lead that named a company was converted to a business client before this
-- column existed; keep that for the leads already captured. It runs only while
-- every lead is still on the default, so a re-run does not undo a type chosen
-- later.
SET @fill := (SELECT IF(COUNT(*) = 0,
  'UPDATE leads SET client_type = ''business'' WHERE company IS NOT NULL AND TRIM(company) <> ''''',
  'SELECT 1')
  FROM leads WHERE client_type <> 'residential');
PREPARE stmt FROM @fill;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
