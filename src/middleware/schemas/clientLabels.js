// =============================================================================
// VigaBSS 5.0 — client label validation schemas
// =============================================================================
const COLOR = /^#[0-9a-fA-F]{6}$/;

const createClientLabel = {
  name: { type: 'string', required: true, min: 1, max: 40 },
  color: { type: 'string', pattern: COLOR },
};

const updateClientLabel = {
  name: { type: 'string', min: 1, max: 40 },
  color: { type: 'string', pattern: COLOR },
};

// The whole set of labels a client carries.
const setClientLabels = {
  label_ids: { type: 'array', required: true },
};

module.exports = { createClientLabel, updateClientLabel, setClientLabels };
