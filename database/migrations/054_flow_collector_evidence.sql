-- =============================================================================
-- Migration 054 — case evidence from the record collector
-- =============================================================================
-- An IP attribution can now be made through the record collector: it says
-- which private address the router gave a public address and port, and the
-- access session says who held that private address. Evidence pinned for such
-- a match is of its own type.
--
-- Safe to re-run: the column is changed only while the type is missing.
-- =============================================================================

SET @change := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE ip_attribution_case_evidence
     MODIFY COLUMN evidence_type ENUM(''cgnat_binding'',''direct_public_assignment'',''direct_ipv6_assignment'',''flow_collector_mapping'') NOT NULL',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'ip_attribution_case_evidence'
    AND column_name = 'evidence_type' AND column_type LIKE '%flow_collector_mapping%');
PREPARE stmt FROM @change;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
