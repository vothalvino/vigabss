-- Rollback 051 — the lead loses its type; clients accept the two older names
-- again. Clients moved to residential or business keep those names.
ALTER TABLE leads DROP COLUMN client_type;
ALTER TABLE clients
  MODIFY COLUMN client_type ENUM('personal', 'company', 'residential', 'business', 'corporate', 'government', 'wholesale')
    NOT NULL DEFAULT 'personal';
