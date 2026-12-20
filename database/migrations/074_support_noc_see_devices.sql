-- =============================================================================
-- Migration 074 — support and NOC operators can see devices
-- =============================================================================
-- The support and noc_operator roles could open the NOC dashboard, the
-- topology and the outage list, but not the device list or a device's own page:
-- neither held devices.view. Someone troubleshooting a customer's service needs
-- to see the equipment behind it.
--
-- This is an ordinary grant. An administrator who does not want it can untick
-- it on the role; the migration runs once and does not put it back.
-- =============================================================================

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
  FROM roles r
  JOIN permissions p ON p.name = 'devices.view'
 WHERE r.name IN ('support', 'noc_operator')
   AND r.is_system = 1;
