-- Rollback 075 — Support lead and Technician lead groups
-- People in either group go back to the team's group first.
UPDATE users u
  JOIN roles ld ON ld.id = u.group_id AND ld.name = 'support_lead' AND ld.is_system = 1
  JOIN roles base ON base.name = 'support' AND base.is_system = 1
   SET u.group_id = base.id;
UPDATE users u
  JOIN roles ld ON ld.id = u.group_id AND ld.name = 'technician_lead' AND ld.is_system = 1
  JOIN roles base ON base.name = 'technician' AND base.is_system = 1
   SET u.group_id = base.id;
DELETE rp FROM role_permissions rp
  JOIN roles r ON r.id = rp.role_id
 WHERE r.name IN ('support_lead', 'technician_lead') AND r.is_system = 1;
DELETE FROM roles WHERE name IN ('support_lead', 'technician_lead') AND is_system = 1;
