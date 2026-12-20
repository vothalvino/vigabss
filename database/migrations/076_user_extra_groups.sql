-- =============================================================================
-- Migration 076 — a person can hold more than one user group
-- =============================================================================
-- A user had exactly one group (users.group_id). Someone who runs two teams,
-- say support and the field technicians, needs what both groups allow.
--
--   user_extra_groups   the groups a person holds on top of their main one.
--
-- users.group_id stays the main group: it still decides what kind of account
-- this is (an administrator, a carrier, a collection point's login). The extra
-- groups only ADD permissions; nothing here can take one away. Like
-- users.group_id the rows are install-wide, not per organisation.
--
-- Safe to re-run: the table is created only when missing.
-- =============================================================================

CREATE TABLE IF NOT EXISTS user_extra_groups (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id     BIGINT UNSIGNED NOT NULL COMMENT 'The person',
    role_id     BIGINT UNSIGNED NOT NULL COMMENT 'roles.id: a group held on top of users.group_id',
    created_by  BIGINT UNSIGNED NULL,
    created_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_user_extra_groups (user_id, role_id),
    KEY idx_user_extra_groups_role (role_id),
    KEY idx_user_extra_groups_created_by (created_by),
    CONSTRAINT fk_user_extra_groups_user FOREIGN KEY (user_id)
        REFERENCES users (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_user_extra_groups_role FOREIGN KEY (role_id)
        REFERENCES roles (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_user_extra_groups_created_by FOREIGN KEY (created_by)
        REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Groups a user holds on top of users.group_id; their permissions add up';
