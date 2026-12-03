-- =============================================================================
-- Migration 049 — a DNS name of its own for the customer portal
-- =============================================================================
-- The install setting `portal_domain` holds a second name for this server
-- (for example portal.example.com). Under it the front page is the customer
-- portal's sign-in, and links sent to customers use it. Empty means the
-- portal is reached under the installation's own name, as before.
--
-- Safe to re-run: the row is added only when missing, and a value already set
-- is kept.
-- =============================================================================

INSERT INTO settings (setting_key, setting_value, description)
SELECT 'portal_domain', '',
       'A DNS name of its own for the customer portal, such as portal.example.com. Point the name at this server first, and the certificate is extended to it automatically. Empty: the portal is reached under the installation''s own name.'
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM settings WHERE setting_key = 'portal_domain');
