-- =============================================================================
-- Migration 057 — a read-only feed for the operator's own website
-- =============================================================================
-- An organization can be given a feed address. Its website loads the plans
-- marked for the website (with their tariff registration numbers), the
-- organization's contact details and its legal links from that address, so
-- nothing has to be typed twice. The address holds a random key; without a
-- key there is no feed. No plan is on the website until it is marked.
--
-- Safe to re-run: each column and the index are added only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE organizations
     ADD COLUMN website_feed_key CHAR(43) CHARACTER SET ascii COLLATE ascii_bin NULL
       COMMENT ''Random key of the website feed address; NULL = the feed is off (migration 057)'' AFTER website',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'organizations' AND column_name = 'website_feed_key');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE organizations ADD UNIQUE KEY uq_organizations_website_feed_key (website_feed_key)',
  'SELECT 1')
  FROM information_schema.statistics
  WHERE table_schema = DATABASE() AND table_name = 'organizations' AND index_name = 'uq_organizations_website_feed_key');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE plans
     ADD COLUMN show_on_website TINYINT(1) NOT NULL DEFAULT 0
       COMMENT ''1 = listed in the organization''''s website feed (migration 057)'' AFTER tariff_registration_number',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'plans' AND column_name = 'show_on_website');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
