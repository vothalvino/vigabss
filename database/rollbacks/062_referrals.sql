-- Rollback 062 — referrals: the rewards table and the referral marks are dropped.
DROP TABLE IF EXISTS referral_rewards;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE leads DROP FOREIGN KEY fk_leads_referred_by, DROP COLUMN referred_by_client_id',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'leads' AND column_name = 'referred_by_client_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE clients DROP FOREIGN KEY fk_clients_referred_by, DROP INDEX uq_clients_referral_code, DROP COLUMN referred_by_client_id, DROP COLUMN referral_code',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'clients' AND column_name = 'referral_code');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
