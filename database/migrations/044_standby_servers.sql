-- =============================================================================
-- Migration 044 — standby servers
-- =============================================================================
-- A standby is a second server that holds a live copy of this installation's
-- database and can be made the main server when this one is lost. This table
-- is the main server's list of them:
--
--   pairing_code_hash   a one-time code the operator gives the new server's
--                       installer; only its hash is kept, and only until used
--   link_token_hash     what the paired standby signs in with afterwards
--   io_running ...      what the standby last reported about its copy
--
-- The table belongs to the installation, not to an organization.
-- Safe to re-run: the table is created only when missing.
-- =============================================================================

CREATE TABLE IF NOT EXISTS standby_servers (
    id                 BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name               VARCHAR(100)    NOT NULL COMMENT 'What the operator calls this server',
    status             ENUM('pending','paired','revoked') NOT NULL DEFAULT 'pending',
    pairing_code_hash  CHAR(64)        NULL     COMMENT 'SHA-256 of the one-time pairing secret; cleared once used',
    pairing_expires_at DATETIME        NULL     COMMENT 'UTC; the pairing code is refused after this',
    link_token_hash    CHAR(64)        NULL     COMMENT 'SHA-256 of the token the standby signs in with; cleared when revoked',
    paired_at          DATETIME        NULL,
    last_seen_at       DATETIME        NULL     COMMENT 'UTC time of the last report from the standby',
    last_address       VARCHAR(45)     NULL     COMMENT 'Address the last report came from',
    io_running         TINYINT(1)      NULL     COMMENT 'The standby is receiving changes',
    sql_running        TINYINT(1)      NULL     COMMENT 'The standby is applying changes',
    seconds_behind     INT UNSIGNED    NULL     COMMENT 'How far the standby is behind, in seconds',
    last_error         VARCHAR(500)    NULL     COMMENT 'The replication error the standby last reported',
    standby_version    VARCHAR(40)     NULL,
    created_by         BIGINT UNSIGNED NULL,
    created_at         TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    revoked_at         DATETIME        NULL,

    PRIMARY KEY (id),
    UNIQUE KEY uq_standby_servers_link_token (link_token_hash),
    KEY idx_standby_servers_pairing (pairing_code_hash),
    CONSTRAINT fk_standby_servers_created_by FOREIGN KEY (created_by)
        REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Standby servers paired with this installation (migration 044)';
