-- Rollback 050 — providers are no longer marked as accepting only registered
-- IP addresses.

ALTER TABLE payment_gateways DROP COLUMN ip_restricted;
ALTER TABLE pac_providers DROP COLUMN ip_restricted;
