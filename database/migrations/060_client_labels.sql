-- =============================================================================
-- Migration 060 — labels for clients
-- =============================================================================
-- An organization makes up its own labels (a name and a colour) and puts any
-- number of them on a client. The client list can be filtered by one.
--
-- Safe to re-run: both tables are created only when missing.
-- =============================================================================

CREATE TABLE IF NOT EXISTS client_labels (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    organization_id BIGINT UNSIGNED NULL     COMMENT 'Owning tenant; NULL = single-tenant deployment',
    name            VARCHAR(40)     NOT NULL COMMENT 'The words on the label',
    color           CHAR(7)         NOT NULL DEFAULT '#64748b' COMMENT 'Label colour as #rrggbb',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_client_labels_org_name (organization_id, name),
    CONSTRAINT fk_client_labels_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Labels an organization makes up to mark its clients (migration 060)';

CREATE TABLE IF NOT EXISTS client_label_assignments (
    client_id       BIGINT UNSIGNED NOT NULL,
    label_id        BIGINT UNSIGNED NOT NULL,
    organization_id BIGINT UNSIGNED NULL     COMMENT 'Owning tenant, the same as the client and the label',
    created_at      TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (client_id, label_id),
    KEY idx_client_label_assignments_label (label_id),
    KEY idx_client_label_assignments_organization_id (organization_id),
    CONSTRAINT fk_client_label_assignments_client FOREIGN KEY (client_id)
        REFERENCES clients (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_client_label_assignments_label FOREIGN KEY (label_id)
        REFERENCES client_labels (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_client_label_assignments_organization FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Which labels a client carries (migration 060)';
