-- =============================================================================
-- Migration 071 — who receives a cashier's cash, and where it goes next
-- =============================================================================
-- Cash leaves a cashier only through a pickup. Until now any supervisor could
-- take one from any cashier, only a supervisor could start one, and nothing
-- recorded what happened to the cash afterwards.
--
--   cashier_receivers             the people named to receive the cash of one
--                                 person's cashier. A cashier with none keeps
--                                 the old rule (any supervisor).
--   cash_reconciliation_pickups   started_by: who recorded the pickup. NULL =
--                                 the person who took it (every pickup from
--                                 before this migration). When the cashier's
--                                 owner starts it, the receiver confirms it.
--   cash_deposits                 a bank deposit recorded by a person who
--                                 received cash. What a person still holds is
--                                 their confirmed pickups minus their deposits.
--
-- Safe to re-run: tables and the column are added only when missing.
-- =============================================================================

CREATE TABLE IF NOT EXISTS cashier_receivers (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id  BIGINT UNSIGNED NOT NULL COMMENT 'Owning tenant organisation',
    cashier_user_id  BIGINT UNSIGNED NOT NULL COMMENT 'The person whose cashier it is',
    receiver_user_id BIGINT UNSIGNED NOT NULL COMMENT 'A person named to receive that cashier''s cash',
    created_by       BIGINT UNSIGNED NULL,
    created_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_cashier_receivers (organization_id, cashier_user_id, receiver_user_id),
    KEY idx_cashier_receivers_cashier (cashier_user_id),
    KEY idx_cashier_receivers_receiver (receiver_user_id),
    CONSTRAINT fk_cashier_receivers_org FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_cashier_receivers_cashier FOREIGN KEY (cashier_user_id)
        REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_cashier_receivers_receiver FOREIGN KEY (receiver_user_id)
        REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_cashier_receivers_created_by FOREIGN KEY (created_by)
        REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The people named to receive the cash of one person''s cashier (migration 071)';

SET @add := (SELECT IF(COUNT(*) = 0,
  'ALTER TABLE cash_reconciliation_pickups
     ADD COLUMN started_by BIGINT UNSIGNED NULL COMMENT ''Who recorded the pickup: NULL = the person who took it; the cashier''''s owner when they started the hand-over, which the receiver then confirms (migration 071)'' AFTER taken_by,
     ADD KEY idx_cash_recon_pickups_taken_by (organization_id, taken_by, status)',
  'SELECT 1')
  FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'cash_reconciliation_pickups' AND column_name = 'started_by');
PREPARE stmt FROM @add;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS cash_deposits (
    id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id  BIGINT UNSIGNED NOT NULL COMMENT 'Owning tenant organisation',
    receiver_user_id BIGINT UNSIGNED NOT NULL COMMENT 'The person who held the cash and deposited it',
    amount           DECIMAL(12,2)   NOT NULL,
    deposited_on     DATE            NOT NULL COMMENT 'The day it went to the bank',
    reference        VARCHAR(200)    NOT NULL COMMENT 'Bank account, slip or reference number',
    note             VARCHAR(500)    NULL,
    created_at       TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    KEY idx_cash_deposits_receiver (organization_id, receiver_user_id),
    KEY idx_cash_deposits_user (receiver_user_id),
    CONSTRAINT fk_cash_deposits_org FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_cash_deposits_receiver FOREIGN KEY (receiver_user_id)
        REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT chk_cash_deposits_amount CHECK (amount > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Bank deposits of cash picked up from cashiers (migration 071)';
