-- =============================================================================
-- Migration 078 — an address belongs to one organization
-- =============================================================================
-- Organizations on one installation must not use the same addresses. This is
-- the register of who has what: one row per range an organization registered
-- by saving a pool, a device, a router, a tunnel's routed network, or a
-- network of its own. The first to register a range holds it
-- (src/services/addressRegistryService.js).
--
-- It lives in the primary database only, for every organization, including
-- those with their own database. The application fills it from the existing
-- records when it starts, oldest first; an existing record whose range
-- another organization already holds is kept and marked 'duplicate'.
-- =============================================================================

CREATE TABLE IF NOT EXISTS address_claims (
    id              BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    organization_id BIGINT UNSIGNED  NOT NULL,
    cidr            VARCHAR(50)      NOT NULL,
    first_ip        BINARY(16)       NOT NULL COMMENT 'IPv4 as ::ffff:a.b.c.d',
    last_ip         BINARY(16)       NOT NULL,
    source          ENUM('network','pool','device','nas','tunnel') NOT NULL
                                     COMMENT 'network = registered by hand; otherwise the kind of record using the range',
    source_id       BIGINT UNSIGNED  NULL COMMENT 'id of that record, in the organization''s own database; NULL for network',
    name            VARCHAR(100)     NULL COMMENT 'What a network registered by hand is for',
    status          ENUM('held','duplicate','released') NOT NULL DEFAULT 'held'
                                     COMMENT 'duplicate = another organization had it first; released = taken back by the install operator',
    created_by      BIGINT UNSIGNED  NULL,
    created_at      TIMESTAMP        NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    KEY idx_address_claims_range (first_ip, last_ip),
    KEY idx_address_claims_source (organization_id, source, source_id),
    KEY idx_address_claims_status (status),
    KEY idx_address_claims_created_by (created_by),
    CONSTRAINT fk_address_claims_org FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_address_claims_created_by FOREIGN KEY (created_by)
        REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Which organization has each address range (primary database only)';
