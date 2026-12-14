-- =============================================================================
-- Migration 067 — a technician can activate the service they installed
-- =============================================================================
-- Completing a new-installation order is what turns the service on for good.
-- Until now that needed contracts.update, which also lets its holder edit any
-- contract, so the office had to finish every installation.
--
-- New permission installations.activate (module lifecycle): complete a
-- new-installation order and so activate its contract. It opens nothing else.
-- Every check on the activation itself is unchanged: the visit completed, the
-- acceptance reading, the technician's speed test, the test line closed and
-- the client's signed documents.
--
-- Granted to admin and manager (who can already do it through
-- contracts.update) and to technician.
--
-- Safe to re-run: the seeds INSERT IGNORE.
-- =============================================================================

INSERT IGNORE INTO permissions (name, description, module) VALUES
  ('installations.activate', 'Complete a new installation and activate its service, once the visit, the speed test and the signed documents are in place', 'lifecycle');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name = 'installations.activate'
 WHERE r.name IN ('admin', 'manager', 'technician')
   AND r.is_system = 1;
