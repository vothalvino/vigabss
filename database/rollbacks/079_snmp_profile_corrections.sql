-- Rollback 079 — MikroTik readings, Mimosa C5x profile
-- Puts the MikroTik entries back as they were and removes the C5x profile.
-- Honest limits: the traffic counters cleared for the day of the upgrade are
-- not restored, and devices set to the C5x profile are left without one.
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.1.2.1.13', o.is_per_interface = 0, o.aggregate = 0
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'noise_floor_dbm' AND o.oid = '1.3.6.1.4.1.14988.1.1.1.3.1.9' AND o.deleted_at IS NULL;
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.1.3.1.9', o.is_per_interface = 0, o.aggregate = 0
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'ccq_pct' AND o.oid = '1.3.6.1.4.1.14988.1.1.1.3.1.10' AND o.deleted_at IS NULL;
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.is_per_interface = 0, o.aggregate = 0
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.oid = '1.3.6.1.4.1.14988.1.1.1.2.1.3' AND o.deleted_at IS NULL;
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.is_per_interface = 0, o.aggregate = 0, o.transform = 'divide1000000'
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.oid IN ('1.3.6.1.4.1.14988.1.1.1.2.1.8', '1.3.6.1.4.1.14988.1.1.1.2.1.9') AND o.deleted_at IS NULL;
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.3.5', o.transform = NULL
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.oid = '1.3.6.1.4.1.14988.1.1.3.10.0' AND o.deleted_at IS NULL;
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.3.9', o.transform = NULL
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.oid = '1.3.6.1.4.1.14988.1.1.3.8.0' AND o.deleted_at IS NULL;
UPDATE snmp_profile_oids o JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.3.11'
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.oid = '1.3.6.1.4.1.14988.1.1.3.17.0' AND o.deleted_at IS NULL;
UPDATE devices d JOIN snmp_profiles p ON p.id = d.snmp_profile_id
   SET d.snmp_profile_id = NULL
 WHERE p.name = 'Mimosa C5x' AND p.is_system = 1 AND p.organization_id IS NULL;
DELETE FROM snmp_profiles WHERE name = 'Mimosa C5x' AND is_system = 1 AND organization_id IS NULL;
