-- Rollback 056 — plans lose their tariff registration number and the Mexican
-- profile loses the links to the two codes.
ALTER TABLE plans DROP COLUMN tariff_registration_number;
ALTER TABLE organization_mx_profiles DROP COLUMN codigo_practicas_url, DROP COLUMN codigo_etica_url;
