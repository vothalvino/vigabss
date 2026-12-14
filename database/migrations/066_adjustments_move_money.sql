-- =============================================================================
-- Migration 066 — billing adjustments that change what the client owes
-- =============================================================================
-- An adjustment used to be a note only. A credit now issues a credit note and a
-- charge issues an invoice; the adjustment keeps which one it made. A credit
-- for time without service gets its own type.
--
-- Safe to re-run: the columns are added only when missing, and the type list
-- is widened only when it lacks the new value.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE billing_adjustments
     ADD COLUMN credit_note_id BIGINT UNSIGNED NULL COMMENT ''The credit note a credit adjustment issued (migration 066)'',
     ADD COLUMN invoice_id BIGINT UNSIGNED NULL COMMENT ''The invoice a charge adjustment issued (migration 066)'',
     ADD KEY idx_billing_adjustments_credit_note (credit_note_id),
     ADD KEY idx_billing_adjustments_invoice (invoice_id),
     ADD CONSTRAINT fk_billing_adjustments_credit_note FOREIGN KEY (credit_note_id) REFERENCES credit_notes (id) ON DELETE SET NULL ON UPDATE CASCADE,
     ADD CONSTRAINT fk_billing_adjustments_invoice FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'billing_adjustments' AND column_name = 'credit_note_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE billing_adjustments
     MODIFY COLUMN adjustment_type ENUM(''late_fee_waiver'',''discount'',''correction'',''write_off'',''other'',''outage_credit'') NOT NULL',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'billing_adjustments' AND column_name = 'adjustment_type'
    AND column_type LIKE '%outage_credit%');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
