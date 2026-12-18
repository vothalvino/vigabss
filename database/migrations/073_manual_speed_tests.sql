-- =============================================================================
-- Migration 073 — installation speed tests typed in by hand
-- =============================================================================
-- An installation's speed test is normally taken on the test line: the line is
-- switched on, the technician measures and types the result. When that is not
-- possible the technician can now type a result without the test line, with a
-- reason and, if they have one, a screenshot of the test.
--
-- A result typed in by hand is marked (entry_method = 'manual') and waits for
-- one person holding speed_tests.approve to review it. The installation is not
-- held back: the contract can be activated right away and stays flagged.
--   approved   the flag clears; who approved and when is kept
--   rejected   a work order for a measured speed test is opened; the flag
--              clears when that work order is completed
--
-- New permission speed_tests.approve, granted to admin and manager.
--
-- Safe to re-run: columns and keys are added only when missing, seeds INSERT
-- IGNORE.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE speed_tests
     ADD COLUMN entry_method ENUM(''measured'',''manual'') NOT NULL DEFAULT ''measured'' COMMENT ''manual = an installation result typed in without the test line; it waits for a review (migration 073)'' AFTER notes,
     ADD COLUMN manual_reason VARCHAR(500) NULL COMMENT ''Why the result was typed in by hand'' AFTER entry_method,
     ADD COLUMN manual_entered_by BIGINT UNSIGNED NULL COMMENT ''Who typed the result in'' AFTER manual_reason,
     ADD COLUMN manual_attachment_id BIGINT UNSIGNED NULL COMMENT ''work_order_attachments.id of the screenshot, when one was added'' AFTER manual_entered_by,
     ADD COLUMN review_status ENUM(''pending'',''approved'',''rejected'') NULL COMMENT ''Review of a manual result; NULL for a measured one'' AFTER manual_attachment_id,
     ADD COLUMN reviewed_by BIGINT UNSIGNED NULL COMMENT ''Who approved or rejected it'' AFTER review_status,
     ADD COLUMN reviewed_at DATETIME NULL AFTER reviewed_by,
     ADD COLUMN review_work_order_id BIGINT UNSIGNED NULL COMMENT ''work_orders.id opened for a measured test when the result was rejected'' AFTER reviewed_at,
     ADD KEY idx_speed_tests_review (organization_id, review_status),
     ADD CONSTRAINT fk_speed_tests_manual_entered_by FOREIGN KEY (manual_entered_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
     ADD CONSTRAINT fk_speed_tests_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'speed_tests' AND column_name = 'entry_method');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

INSERT IGNORE INTO permissions (name, description, module) VALUES
  ('speed_tests.approve', 'Review installation speed tests that were typed in by hand: approve them or ask for a measured test', 'speed_tests');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name = 'speed_tests.approve'
 WHERE r.name IN ('admin', 'manager')
   AND r.is_system = 1;
