-- Rollback of migration 049: remove the customer portal's own name.
DELETE FROM settings WHERE setting_key = 'portal_domain';
