-- Rollback 073 — installation speed tests typed in by hand
DELETE rp FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE p.name = 'speed_tests.approve';
DELETE FROM permissions WHERE name = 'speed_tests.approve';

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE speed_tests
     DROP FOREIGN KEY fk_speed_tests_manual_entered_by,
     DROP FOREIGN KEY fk_speed_tests_reviewed_by,
     DROP KEY idx_speed_tests_review,
     DROP COLUMN review_work_order_id, DROP COLUMN reviewed_at, DROP COLUMN reviewed_by,
     DROP COLUMN review_status, DROP COLUMN manual_attachment_id, DROP COLUMN manual_entered_by,
     DROP COLUMN manual_reason, DROP COLUMN entry_method',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'speed_tests' AND column_name = 'entry_method');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
