-- =============================================================================
-- Migration 070 — the work order that carries out a portal visit request
-- =============================================================================
-- A client asks for a visit from the portal. Once staff approve it, the visit
-- is done as a work order. The request now records which work order that is,
-- so the Portal Requests page can show it.
--
-- Safe to re-run: the column and its index are added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE portal_service_requests
     ADD COLUMN work_order_id BIGINT UNSIGNED NULL COMMENT ''The work order created to carry out this request (visit requests; migration 070)'' AFTER contract_id,
     ADD KEY idx_psr_work_order (work_order_id)',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'portal_service_requests' AND column_name = 'work_order_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
