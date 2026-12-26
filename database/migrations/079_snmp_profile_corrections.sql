-- =============================================================================
-- Migration 079 — MikroTik readings, a Mimosa C5x profile, 64-bit traffic
-- =============================================================================
-- 1. The system MikroTik profile asked for temperature, voltage, fan and
--    wireless values under entries that hold something else or that a single
--    read cannot reach, and divided the wireless rates with an expression the
--    poller does not know. Entries from MIKROTIK-MIB:
--      mtxrHealth       .1.1.3.8 voltage, .10 temperature (both in tenths),
--                       .17 fan speed 1
--      mtxrWlRtabTable  .1.1.1.2.1.3 signal, .8 / .9 rates in bit/s
--      mtxrWlApTable    .1.1.1.3.1.9 noise floor, .10 CCQ
--    The wireless ones are tables; the device-level value is their average.
--    RouterOS 7's own sensor and wifi tables are read by the poller itself
--    when these stay silent (src/services/snmpPoller.js, fillMikrotikGaps).
-- 2. Mimosa C5x gets its own system profile, with the entries of the C5c:
--    both are in the same MIB family.
-- 3. The poller now reads the 64-bit traffic counters wherever a profile names
--    the 32-bit ones. Today's readings of those devices are cleared, so that
--    the day's total does not mix the two. Earlier history is not touched.
-- =============================================================================

-- 1. CCQ moves first: the noise floor takes the entry it had.
UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.1.3.1.10', o.is_per_interface = 1, o.aggregate = 1
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'ccq_pct' AND o.oid = '1.3.6.1.4.1.14988.1.1.1.3.1.9' AND o.deleted_at IS NULL;

UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.1.3.1.9', o.is_per_interface = 1, o.aggregate = 1
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'noise_floor_dbm' AND o.oid = '1.3.6.1.4.1.14988.1.1.1.2.1.13' AND o.deleted_at IS NULL;

UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.is_per_interface = 1, o.aggregate = 1
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'signal_strength' AND o.oid = '1.3.6.1.4.1.14988.1.1.1.2.1.3' AND o.deleted_at IS NULL;

UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.is_per_interface = 1, o.aggregate = 1, o.transform = 'value / 1000000'
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.oid IN ('1.3.6.1.4.1.14988.1.1.1.2.1.8', '1.3.6.1.4.1.14988.1.1.1.2.1.9') AND o.deleted_at IS NULL;

UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.3.10.0', o.transform = 'value / 10'
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'temperature_c' AND o.oid = '1.3.6.1.4.1.14988.1.1.3.5' AND o.deleted_at IS NULL;

UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.3.8.0', o.transform = 'value * 100'
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'voltage_mv' AND o.oid = '1.3.6.1.4.1.14988.1.1.3.9' AND o.deleted_at IS NULL;

UPDATE snmp_profile_oids o
  JOIN snmp_profiles p ON p.id = o.profile_id
   SET o.oid = '1.3.6.1.4.1.14988.1.1.3.17.0'
 WHERE p.name = 'MikroTik RouterOS' AND p.is_system = 1 AND p.organization_id IS NULL
   AND o.metric_column = 'fan_speed_rpm' AND o.oid = '1.3.6.1.4.1.14988.1.1.3.11' AND o.deleted_at IS NULL;

-- 2. Mimosa C5x
INSERT INTO snmp_profiles
    (organization_id, is_system, name, manufacturer, model_pattern, device_type,
     snmp_version, poll_interval_sec, is_default, description)
SELECT NULL, 1, 'Mimosa C5x', 'Mimosa', '%C5x%', NULL, 'v2c', 60, 0,
       'Mimosa C5x radios, point-to-point or as a client. Same entries as the C5c profile (Mimosa product MIB plus IF-MIB/IF-X-MIB). Not yet confirmed on a C5x.'
  FROM DUAL
 WHERE NOT EXISTS (
    SELECT 1 FROM snmp_profiles
     WHERE organization_id IS NULL AND is_system = 1 AND name = 'Mimosa C5x' AND deleted_at IS NULL);

INSERT IGNORE INTO snmp_profile_oids
    (profile_id, oid, metric_column, label, oid_type, is_per_interface, aggregate, transform, sort_order)
SELECT c5x.id, o.oid, o.metric_column, o.label, o.oid_type, o.is_per_interface, o.aggregate, o.transform, o.sort_order
  FROM snmp_profiles c5x
  JOIN snmp_profiles c5c ON c5c.name = 'Mimosa C5c PTP' AND c5c.organization_id IS NULL AND c5c.is_system = 1 AND c5c.deleted_at IS NULL
  JOIN snmp_profile_oids o ON o.profile_id = c5c.id AND o.status = 'active' AND o.deleted_at IS NULL
 WHERE c5x.name = 'Mimosa C5x' AND c5x.organization_id IS NULL AND c5x.is_system = 1 AND c5x.deleted_at IS NULL;

-- 3. Today's traffic counters of the devices that change to 64-bit ones
UPDATE snmp_metrics m
  JOIN devices d ON d.id = m.device_id
   SET m.if_in_octets = NULL, m.if_out_octets = NULL
 WHERE m.polled_at >= UTC_DATE() AND m.interface_id IS NOT NULL
   AND EXISTS (SELECT 1 FROM snmp_profile_oids o
                WHERE o.profile_id = d.snmp_profile_id AND o.deleted_at IS NULL
                  AND o.oid IN ('1.3.6.1.2.1.2.2.1.10', '1.3.6.1.2.1.2.2.1.16'));

UPDATE snmp_metrics_1hr m
  JOIN devices d ON d.id = m.device_id
   SET m.avg_if_in_octets = NULL, m.min_if_in_octets = NULL, m.max_if_in_octets = NULL,
       m.avg_if_out_octets = NULL, m.min_if_out_octets = NULL, m.max_if_out_octets = NULL
 WHERE m.period_start >= UTC_DATE()
   AND EXISTS (SELECT 1 FROM snmp_profile_oids o
                WHERE o.profile_id = d.snmp_profile_id AND o.deleted_at IS NULL
                  AND o.oid IN ('1.3.6.1.2.1.2.2.1.10', '1.3.6.1.2.1.2.2.1.16'));
