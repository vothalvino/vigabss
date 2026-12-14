-- Rollback 066 — the links to the issued documents are dropped (the credit notes
-- and invoices stay), and outage credits become 'other'.
UPDATE billing_adjustments SET adjustment_type = 'other' WHERE adjustment_type = 'outage_credit';
SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE billing_adjustments
     MODIFY COLUMN adjustment_type ENUM(''late_fee_waiver'',''discount'',''correction'',''write_off'',''other'') NOT NULL',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'billing_adjustments' AND column_name = 'adjustment_type'
    AND column_type LIKE '%outage_credit%');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @drop := (SELECT IF(COUNT(*) = 1,
  'ALTER TABLE billing_adjustments
     DROP FOREIGN KEY fk_billing_adjustments_credit_note, DROP FOREIGN KEY fk_billing_adjustments_invoice,
     DROP KEY idx_billing_adjustments_credit_note, DROP KEY idx_billing_adjustments_invoice,
     DROP COLUMN credit_note_id, DROP COLUMN invoice_id',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'billing_adjustments' AND column_name = 'credit_note_id');
PREPARE stmt FROM @drop;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
