-- Rollback 064 — the charges the migration restored are removed again.
DELETE FROM client_balance_ledger
 WHERE reference_type = 'invoice' AND entry_type = 'debit' AND description LIKE 'Invoice % (charge restored)';
