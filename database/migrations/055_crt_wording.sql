-- =============================================================================
-- Migration 055 — the Mexican regulator is named CRT in stored descriptions
-- =============================================================================
-- Permission descriptions and one built-in report description still named the
-- former regulator. They are shown on the Roles and Reports screens.
--
-- Safe to re-run: a description already changed has nothing left to replace.
-- =============================================================================

UPDATE permissions
   SET description = REPLACE(REPLACE(description, 'IFT/CRT', 'CRT'), 'IFT', 'CRT')
 WHERE (name LIKE 'ift\_statistical\_reports.%' OR name IN ('concession_titles.view', 'numbering_blocks.view'))
   AND description LIKE '%IFT%';

UPDATE report_definitions
   SET description = 'Regulatory filing data export (CRT / authorities format)'
 WHERE name = 'regulatory-export' AND is_system = 1
   AND description = 'Regulatory filing data export (IFT / authorities format)';
