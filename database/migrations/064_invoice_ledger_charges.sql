-- =============================================================================
-- Migration 064 — charge the client ledger for invoices that never were
-- =============================================================================
-- An invoice created directly as issued, or made from a quote, was written
-- without its ledger charge, so a client's ledger and account balance differed
-- by that invoice. This appends the missing part of the charge for every
-- issued, sent, overdue or paid invoice, dated as the invoice so the running
-- balance reads in order.
--
-- Safe to re-run: an invoice whose ledger charge equals its total gets nothing,
-- and an invoice gets a restored charge only once.
-- =============================================================================

INSERT INTO client_balance_ledger
  (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date, created_at)
SELECT i.client_id, i.organization_id, 'debit', i.total - COALESCE(l.net, 0), i.currency, 'invoice', i.id,
       CONCAT('Invoice ', i.invoice_number, ' (charge restored)'), i.issue_date, i.created_at
  FROM invoices i
  LEFT JOIN (
    SELECT reference_id, client_id,
           SUM((CASE WHEN entry_type IN ('invoice','usage_deduction','debit') THEN amount ELSE -amount END) + debit - credit) AS net
      FROM client_balance_ledger
     WHERE reference_type = 'invoice'
     GROUP BY reference_id, client_id
  ) l ON l.reference_id = i.id AND l.client_id = i.client_id
 WHERE NOT EXISTS (
         SELECT 1 FROM client_balance_ledger x
          WHERE x.reference_type = 'invoice' AND x.reference_id = i.id
            AND x.description = CONCAT('Invoice ', i.invoice_number, ' (charge restored)'))
   AND i.deleted_at IS NULL
   AND i.status IN ('issued', 'sent', 'overdue', 'paid')
   AND i.client_id IS NOT NULL
   AND i.total - COALESCE(l.net, 0) > 0.005;
