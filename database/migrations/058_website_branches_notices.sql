-- =============================================================================
-- Migration 058 — branches and notices for the operator's own website
-- =============================================================================
-- Two lists an organization keeps for its public page: its branches (where a
-- client can go, and when they are open) and its notices (a change of plans
-- or prices, a promotion). Both go out in the website feed of migration 057;
-- neither holds anything about a client.
--
-- Safe to re-run: each table is created only when missing.
-- =============================================================================

CREATE TABLE IF NOT EXISTS organization_branches (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id BIGINT UNSIGNED NOT NULL,
    name            VARCHAR(150)    NOT NULL,
    address         VARCHAR(255)    NULL,
    city            VARCHAR(100)    NULL,
    state           VARCHAR(100)    NULL,
    zip_code        VARCHAR(20)     NULL,
    phone           VARCHAR(30)     NULL,
    opening_hours   VARCHAR(500)    NULL COMMENT 'As it should read on the website, for example Monday to Friday 9 am - 6 pm',
    map_url         VARCHAR(500)    NULL,
    show_on_website TINYINT(1)      NOT NULL DEFAULT 1,
    sort_order      INT             NOT NULL DEFAULT 0 COMMENT 'Lower comes first',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at      DATETIME        DEFAULT NULL,

    PRIMARY KEY (id),
    KEY idx_organization_branches_org (organization_id, deleted_at),
    CONSTRAINT fk_organization_branches_org FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS organization_notices (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id BIGINT UNSIGNED NOT NULL,
    title           VARCHAR(200)    NOT NULL,
    body            TEXT            NULL,
    published_on    DATE            NOT NULL COMMENT 'First day the notice is shown',
    expires_on      DATE            NULL COMMENT 'Last day the notice is shown; NULL = until removed',
    show_on_website TINYINT(1)      NOT NULL DEFAULT 1,
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at      DATETIME        DEFAULT NULL,

    PRIMARY KEY (id),
    KEY idx_organization_notices_org (organization_id, deleted_at, published_on),
    CONSTRAINT fk_organization_notices_org FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
