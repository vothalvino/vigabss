-- Rollback 057 — the website feed is gone: no organization has a feed address
-- and no plan is marked for the website.
ALTER TABLE organizations DROP INDEX uq_organizations_website_feed_key, DROP COLUMN website_feed_key;
ALTER TABLE plans DROP COLUMN show_on_website;
