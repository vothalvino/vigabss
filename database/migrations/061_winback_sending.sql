-- =============================================================================
-- Migration 061 — win-back campaigns that can be sent
-- =============================================================================
-- A win-back campaign was a saved form with a preview list. It now keeps the
-- clients chosen for it, can name an install promotion as its offer, and is
-- sent through the message campaign queue: each send is a communication
-- campaign marked with the win-back campaign it belongs to, so consent, the
-- do-not-disturb list and delivery counts work as for any other campaign.
--
-- Safe to re-run: each column is added only when missing and the table is
-- created only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE winback_campaigns
     ADD COLUMN promotion_id BIGINT UNSIGNED NULL COMMENT ''The install promotion offered to a client who comes back (migration 061)'' AFTER discount_percent,
     ADD CONSTRAINT fk_winback_campaigns_promotion FOREIGN KEY (promotion_id) REFERENCES promotions (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'winback_campaigns' AND column_name = 'promotion_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE communication_campaigns
     ADD COLUMN winback_campaign_id BIGINT UNSIGNED NULL COMMENT ''Set when this send belongs to a win-back campaign: only its chosen clients receive it (migration 061)'' AFTER filter_tag,
     ADD CONSTRAINT fk_communication_campaigns_winback FOREIGN KEY (winback_campaign_id) REFERENCES winback_campaigns (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'communication_campaigns' AND column_name = 'winback_campaign_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS winback_campaign_recipients (
    campaign_id     BIGINT UNSIGNED NOT NULL,
    client_id       BIGINT UNSIGNED NOT NULL,
    organization_id BIGINT UNSIGNED NULL     COMMENT 'Owning tenant, the same as the campaign and the client',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (campaign_id, client_id),
    KEY idx_winback_campaign_recipients_client (client_id),
    KEY idx_winback_campaign_recipients_organization_id (organization_id),
    CONSTRAINT fk_winback_campaign_recipients_campaign FOREIGN KEY (campaign_id)
        REFERENCES winback_campaigns (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_winback_campaign_recipients_client FOREIGN KEY (client_id)
        REFERENCES clients (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_winback_campaign_recipients_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The clients chosen for a win-back campaign (migration 061)';
