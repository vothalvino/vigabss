'use strict';

// What an operator's public page has to show, held in VigaBSS: the tariff
// registration number of each plan and the links to the two published codes.

const fs = require('fs');
const path = require('path');
const { validate } = require('../src/middleware/validate');
const planSchemas = require('../src/middleware/schemas/plans');
const { updateOrgMxProfile } = require('../src/middleware/schemas/organizations');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

function run(schema, body) {
  const req = { body };
  let error = null;
  validate(schema, { strip: false })(req, {}, (err) => { error = err || null; });
  return error;
}

const PROFILE = { rfc: 'AAA010101AAA', razon_social: 'MX ISP SA de CV', regimen_fiscal: '601', codigo_postal_fiscal: '33980' };

describe('tariff registration number of a plan', () => {
  test('creating and changing a plan take it, up to 40 characters', () => {
    const withField = Object.values(planSchemas).filter(s => s && s.tariff_registration_number);
    expect(withField).toHaveLength(3); // create, replace and partial update
    for (const s of withField) expect(s.tariff_registration_number).toMatchObject({ type: 'string', max: 40 });
  });

  test('the model stores it', () => {
    expect(read('src', 'models', 'Plan.js')).toMatch(/'tariff_registration_number'/);
  });

  test('a contract can print it', () => {
    expect(read('src', 'services', 'legalDocumentService.js')).toMatch(/'plan\.tariff_registration_number'/);
    expect(read('frontend', 'src', 'legalDocumentPlaceholders.ts')).toMatch(/'plan\.tariff_registration_number'/);
  });
});

describe('links to the two published codes', () => {
  test('web addresses are taken, and an empty value clears one', () => {
    expect(run(updateOrgMxProfile, { ...PROFILE, codigo_practicas_url: 'https://isp.example/practicas', codigo_etica_url: '' })).toBeNull();
  });

  test.each(['javascript:alert(1)', 'ftp://isp.example/x', 'isp.example/practicas'])('%s is refused', (value) => {
    expect(run(updateOrgMxProfile, { ...PROFILE, codigo_practicas_url: value })).not.toBeNull();
    expect(run(updateOrgMxProfile, { ...PROFILE, codigo_etica_url: value })).not.toBeNull();
  });

  test('the profile routes read and write both', () => {
    const routes = read('src', 'routes', 'organizations.js');
    expect(routes.match(/carta_derechos_url, codigo_practicas_url, codigo_etica_url/g).length).toBeGreaterThanOrEqual(4);
    expect(routes).toMatch(/'carta_derechos_url', 'codigo_practicas_url', 'codigo_etica_url'\]/);
  });
});

test('migration 056, its rollback and schema.sql agree', () => {
  const migration = read('database', 'migrations', '056_public_page_data.sql');
  const schema = read('database', 'schema.sql');
  for (const column of ['tariff_registration_number', 'codigo_practicas_url', 'codigo_etica_url']) {
    expect(migration).toMatch(new RegExp(`ADD COLUMN ${column} `));
    expect(schema).toMatch(new RegExp(`\\n\\s+${column}\\s+VARCHAR`));
    expect(read('database', 'rollbacks', '056_public_page_data.sql')).toMatch(new RegExp(`DROP COLUMN ${column}`));
  }
});
