// =============================================================================
// VigaBSS 5.0 — Organization Validation Schemas
// =============================================================================

const createOrganization = {
  name: { type: 'string', required: true, min: 1, max: 255 },
  legal_name: { type: 'string', max: 255 },
  email: { type: 'email' },
  phone: { type: 'string', max: 30 },
  website: { type: 'string', max: 255 },
  address: { type: 'string', max: 255 },
  city: { type: 'string', max: 100 },
  state: { type: 'string', max: 100 },
  zip_code: { type: 'string', max: 20 },
  country: { type: 'string', max: 100 },
  currency: { type: 'string', min: 3, max: 3 },
  locale: { type: 'string', enum: ['global', 'MX'] },
  tax_id: { type: 'string', max: 50 },
  logo_url: { type: 'string', max: 500 },
  status: { type: 'string', enum: ['active', 'inactive'] },
  // Subscriber-facing privacy notice (markdown). Empty string clears back to
  // the bundled template. 200k cap ≪ MEDIUMTEXT but far above any real aviso.
  privacy_notice: { type: 'string', max: 200000 },
  privacy_notice_version: { type: 'string', max: 20 },
};

const updateOrganization = {
  name: { type: 'string', min: 1, max: 255 },
  legal_name: { type: 'string', max: 255 },
  email: { type: 'email' },
  phone: { type: 'string', max: 30 },
  website: { type: 'string', max: 255 },
  address: { type: 'string', max: 255 },
  city: { type: 'string', max: 100 },
  state: { type: 'string', max: 100 },
  zip_code: { type: 'string', max: 20 },
  country: { type: 'string', max: 100 },
  currency: { type: 'string', min: 3, max: 3 },
  locale: { type: 'string', enum: ['global', 'MX'] },
  tax_id: { type: 'string', max: 50 },
  logo_url: { type: 'string', max: 500 },
  status: { type: 'string', enum: ['active', 'inactive'] },
  privacy_notice: { type: 'string', max: 200000 },
  privacy_notice_version: { type: 'string', max: 20 },
};

const updateSetting = {
  value: { type: 'string', required: true, max: 5000 },
};

const patchOrganization = Object.fromEntries(
  Object.entries(updateOrganization).map(([k, v]) => [k, { ...v, required: false }]),
);

// MX fiscal identity (emisor) — mirrors the client-level updateMxProfile
// shape; regimen_fiscal is the 3-digit SAT régimen code (601, 612, 626, …).
const updateOrgMxProfile = {
  rfc: { type: 'string', required: true, min: 12, max: 13 },
  // CFDI 4.0 Nombre: at most 254 characters, no '|' or control characters (CFD-12).
  // eslint-disable-next-line no-control-regex
  razon_social: { type: 'string', required: true, min: 1, max: 254, pattern: /^[^|\u0000-\u001F\u007F]+$/ },
  regimen_fiscal: { type: 'string', required: true, min: 3, max: 3 },
  codigo_postal_fiscal: { type: 'string', required: true, min: 5, max: 5 },
  colonia: { type: 'string', max: 150 },
  municipio: { type: 'string', max: 150 },
  exterior_number: { type: 'string', max: 20 },
  interior_number: { type: 'string', max: 20 },
  cfdi_serie_ingreso: { type: 'string', max: 10 },
  cfdi_serie_egreso: { type: 'string', max: 10 },
  cfdi_serie_pago: { type: 'string', max: 10 },
  profeco_registro: { type: 'string', max: 50 },
  carta_derechos_url: { type: 'string', max: 500 },
  // Shown as links to clients, so only web addresses are taken.
  codigo_practicas_url: { type: 'string', max: 500, pattern: /^(https?:\/\/\S+)?$/i },
  codigo_etica_url: { type: 'string', max: 500, pattern: /^(https?:\/\/\S+)?$/i },
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const WEB_ADDRESS = /^(https?:\/\/\S+)?$/i;

// Branches and notices kept for the organization's own website (migration 058).
const createBranch = {
  name: { type: 'string', required: true, min: 1, max: 150 },
  address: { type: 'string', max: 255 },
  city: { type: 'string', max: 100 },
  state: { type: 'string', max: 100 },
  zip_code: { type: 'string', max: 20 },
  phone: { type: 'string', max: 30 },
  opening_hours: { type: 'string', max: 500 },
  map_url: { type: 'string', max: 500, pattern: WEB_ADDRESS },
  show_on_website: { type: 'boolean' },
  sort_order: { type: 'number', min: -100000, max: 100000 },
};
const updateBranch = Object.fromEntries(Object.entries(createBranch).map(([k, v]) => [k, { ...v, required: false }]));

const createNotice = {
  title: { type: 'string', required: true, min: 1, max: 200 },
  body: { type: 'string', max: 10000 },
  published_on: { type: 'string', required: true, pattern: DATE },
  expires_on: { type: 'string', pattern: /^(\d{4}-\d{2}-\d{2})?$/ },
  show_on_website: { type: 'boolean' },
};
const updateNotice = Object.fromEntries(Object.entries(createNotice).map(([k, v]) => [k, { ...v, required: false }]));

module.exports = {
  createBranch, updateBranch, createNotice, updateNotice,
  createOrganization, updateOrganization, patchOrganization, updateSetting, updateOrgMxProfile,
};
