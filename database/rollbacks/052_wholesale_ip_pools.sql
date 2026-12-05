-- Rollback 052 — pools reserved for wholesale become mixed, then the name goes.
UPDATE ip_pools SET service_type = 'mixed' WHERE service_type = 'wholesale';
ALTER TABLE ip_pools
  MODIFY COLUMN service_type ENUM('residential', 'business', 'corporate', 'government', 'mixed')
    NULL DEFAULT 'mixed' COMMENT 'Subscriber class this pool is intended to serve';
