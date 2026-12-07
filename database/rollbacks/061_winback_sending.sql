-- Rollback 061 — win-back sending: the chosen clients and the two links are dropped.
DROP TABLE IF EXISTS winback_campaign_recipients;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE communication_campaigns DROP FOREIGN KEY fk_communication_campaigns_winback, DROP COLUMN winback_campaign_id',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'communication_campaigns' AND column_name = 'winback_campaign_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE winback_campaigns DROP FOREIGN KEY fk_winback_campaigns_promotion, DROP COLUMN promotion_id',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'winback_campaigns' AND column_name = 'promotion_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

