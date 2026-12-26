-- =============================================================================
-- Migration 078 — which organization a trap's source network belongs to
-- =============================================================================
-- Several organizations may use the same private addresses, and each edits its
-- own device records, so an address alone does not say whose device sent a
-- trap. The install operator can say it: a trap from a network listed here
-- only ever goes to that organization. The narrowest network wins. A source in
-- no listed network is matched by the device's own SNMP credential
-- (src/services/tenantDeviceResolverService.js).
--
-- first_ip and last_ip are the network's bounds as INET_ATON numbers.
-- =============================================================================

CREATE TABLE IF NOT EXISTS snmp_trap_source_networks (
    id              BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    organization_id BIGINT UNSIGNED  NOT NULL COMMENT 'The organization whose devices send from this network',
    cidr            VARCHAR(18)      NOT NULL COMMENT 'IPv4 network, host bits zero',
    first_ip        INT UNSIGNED     NOT NULL,
    last_ip         INT UNSIGNED     NOT NULL,
    prefix_length   TINYINT UNSIGNED NOT NULL,
    created_by      BIGINT UNSIGNED  NULL,
    created_at      TIMESTAMP        NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_snmp_trap_source_networks_cidr (cidr),
    KEY idx_snmp_trap_source_networks_org (organization_id),
    KEY idx_snmp_trap_source_networks_range (first_ip, last_ip),
    KEY idx_snmp_trap_source_networks_created_by (created_by),
    CONSTRAINT fk_snmp_trap_source_networks_org FOREIGN KEY (organization_id)
        REFERENCES organizations (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_snmp_trap_source_networks_created_by FOREIGN KEY (created_by)
        REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Install operator: which organization owns the traps of a source network';
