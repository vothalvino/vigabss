-- =============================================================================
-- Migration 062 — referrals through a personal link
-- =============================================================================
-- When an organization turns referrals on, each client has a personal link in
-- the portal. Someone who fills the form behind it becomes a lead marked with
-- the client who referred them; the mark follows the lead onto the client it
-- becomes. When that new client pays an invoice, the referrer gets a credit,
-- once: referral_rewards has one row per new client.
--
-- Safe to re-run: each column is added only when missing and the table is
-- created only when missing.
-- =============================================================================

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE clients
     ADD COLUMN referral_code VARCHAR(16) NULL COMMENT ''The code in this client''''s personal referral link; made the first time the client opens it (migration 062)'',
     ADD COLUMN referred_by_client_id BIGINT UNSIGNED NULL COMMENT ''The client whose referral link brought this one in (migration 062)'',
     ADD UNIQUE KEY uq_clients_referral_code (referral_code),
     ADD CONSTRAINT fk_clients_referred_by FOREIGN KEY (referred_by_client_id) REFERENCES clients (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'clients' AND column_name = 'referral_code');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE leads
     ADD COLUMN referred_by_client_id BIGINT UNSIGNED NULL COMMENT ''The client whose referral link this prospect came through; copied to the client on conversion (migration 062)'',
     ADD CONSTRAINT fk_leads_referred_by FOREIGN KEY (referred_by_client_id) REFERENCES clients (id) ON DELETE SET NULL ON UPDATE CASCADE',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'leads' AND column_name = 'referred_by_client_id');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS referral_rewards (
    id                  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id     BIGINT UNSIGNED NULL     COMMENT 'Owning tenant; NULL = single-tenant deployment',
    referrer_client_id  BIGINT UNSIGNED NOT NULL COMMENT 'The client who shared the link and gets the credit',
    referred_client_id  BIGINT UNSIGNED NOT NULL COMMENT 'The new client; one reward per new client, ever',
    invoice_id          BIGINT UNSIGNED NULL     COMMENT 'The new client''s paid invoice that earned the reward',
    credit_note_id      BIGINT UNSIGNED NULL     COMMENT 'The credit note that carries the reward; NULL = the credit still has to be issued',
    amount              DECIMAL(10, 2)  NOT NULL COMMENT 'The credit given, tax included',
    currency            VARCHAR(3)      NULL,
    created_at          TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_referral_rewards_referred (referred_client_id),
    KEY idx_referral_rewards_referrer (referrer_client_id),
    KEY idx_referral_rewards_organization_id (organization_id),
    CONSTRAINT fk_referral_rewards_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_referral_rewards_referrer FOREIGN KEY (referrer_client_id)
        REFERENCES clients (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_referral_rewards_referred FOREIGN KEY (referred_client_id)
        REFERENCES clients (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_referral_rewards_invoice FOREIGN KEY (invoice_id)
        REFERENCES invoices (id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_referral_rewards_credit_note FOREIGN KEY (credit_note_id)
        REFERENCES credit_notes (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Credit given to a client for a referred client who paid (migration 062)';
