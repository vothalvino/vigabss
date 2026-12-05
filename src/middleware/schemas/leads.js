// =============================================================================
// VigaBSS 5.0 — Lead Validation Schemas (§1.2)
// =============================================================================

const SOURCES = ['website', 'referral', 'phone', 'walk_in', 'social', 'campaign', 'other'];
const STATUSES = ['new', 'contacted', 'qualified', 'proposal', 'won', 'lost'];
const { CLIENT_TYPES } = require('./clients');

const createLead = {
  name: { type: 'string', required: true, min: 1, max: 200 },
  email: { type: 'email' },
  phone: { type: 'string', max: 30 },
  company: { type: 'string', max: 200 },
  // Chosen at the first contact and copied to the client on conversion.
  client_type: { type: 'string', enum: CLIENT_TYPES },
  source: { type: 'string', enum: SOURCES },
  status: { type: 'string', enum: STATUSES },
  estimated_value: { type: 'number', min: 0 },
  currency: { type: 'string', min: 3, max: 3 },
  assigned_to: { type: 'number', min: 1 },
  address: { type: 'string', max: 500 },
  city: { type: 'string', max: 100 },
  state: { type: 'string', max: 100 },
  zip_code: { type: 'string', max: 20 },
  latitude: { type: 'number', min: -90, max: 90 },
  longitude: { type: 'number', min: -180, max: 180 },
  desired_plan_id: { type: 'number', min: 1 },
  // MX fiscal identity at intake (migration 446) — optional; copied into the
  // client fiscal profile on conversion when the org is MX-locale.
  rfc: { type: 'string', max: 13 },
  curp: { type: 'string', max: 18 },
  // Becomes the client's CFDI Nombre on conversion (CFD-12).
  // eslint-disable-next-line no-control-regex
  razon_social: { type: 'string', max: 254, pattern: /^[^|\u0000-\u001F\u007F]*$/ },
  regimen_fiscal: { type: 'string', max: 3 },
  codigo_postal_fiscal: { type: 'string', max: 5 },
  notes: { type: 'string', max: 65535 },
};

const updateLead = Object.fromEntries(
  Object.entries(createLead).map(([k, v]) => [k, { ...v, required: false }]),
);

const patchLead = updateLead;

const convertLead = {
  // Optional overrides when materialising the lead into a client record.
  client_type: { type: 'string', enum: CLIENT_TYPES },
};

// Optional overrides for POST /:id/geocode — omitted fields fall back to the
// stored lead address (mirrors clients' geocodeClient; leads have no country).
const geocodeLead = {
  address: { type: 'string', max: 500 },
  city: { type: 'string', max: 100 },
  state: { type: 'string', max: 100 },
  zip_code: { type: 'string', max: 20 },
};

module.exports = { createLead, updateLead, patchLead, convertLead, geocodeLead, SOURCES, STATUSES };
