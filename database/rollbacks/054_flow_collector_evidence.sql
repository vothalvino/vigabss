-- Rollback 054 — case evidence loses the record collector type. Refused by the
-- database while evidence of that type is held.
ALTER TABLE ip_attribution_case_evidence
  MODIFY COLUMN evidence_type ENUM('cgnat_binding','direct_public_assignment','direct_ipv6_assignment') NOT NULL;
