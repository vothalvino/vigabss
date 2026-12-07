-- Rollback 055 — stored descriptions name the former regulator again.
UPDATE permissions
   SET description = REPLACE(description, 'CRT', 'IFT')
 WHERE (name LIKE 'ift\_statistical\_reports.%' OR name = 'concession_titles.view')
   AND description LIKE '%CRT%';

UPDATE permissions
   SET description = 'View IFT/CRT numbering block assignments'
 WHERE name = 'numbering_blocks.view' AND description = 'View CRT numbering block assignments';

UPDATE report_definitions
   SET description = 'Regulatory filing data export (IFT / authorities format)'
 WHERE name = 'regulatory-export' AND is_system = 1
   AND description = 'Regulatory filing data export (CRT / authorities format)';
