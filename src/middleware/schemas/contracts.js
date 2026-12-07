// =============================================================================
// VigaBSS 5.0 — Contract Validation Schemas
// =============================================================================

const createContract = {
  client_id: { type: 'number', required: true, min: 1 },
  // An install promotion in force; its terms are copied onto the contract (migration 059).
  promotion_id: { type: 'number', min: 1 },
  plan_id: { type: 'number', required: true, min: 1 },
  contract_template_mx_id: { type: 'number', min: 1 },
  // Technology transition: the contract this one takes over from (migration 021).
  replaces_contract_id: { type: 'number', min: 1 },
  connection_type: { type: 'string', enum: ['pppoe', 'pppoe_dual', 'static', 'dual'] },
  // null = as the plan says (migration 018).
  access_technology: { type: 'string', enum: ['wisp', 'ftth'] },
  start_date: { type: 'string', required: true },
  billing_day: { type: 'number', min: 1, max: 28 },
  price_override: { type: 'number', min: 0 },
  ip_address: { type: 'string', max: 45 },
  // Direct creation always begins pending/offline. Permanent activation is a
  // separate evidence-gated lifecycle action, never an insert-time choice.
  status: { type: 'string', enum: ['pending'] },
  facturar: { type: 'boolean' },
  escalation_enabled: { type: 'boolean' },
  escalate_on_disconnect: { type: 'boolean' },
  optical_min_dbm: { type: 'number', min: -100, max: 0 },
  wireless_signal_min_dbm: { type: 'number', min: -100, max: 0 },
  wireless_link_capacity_min_mbps: { type: 'number', min: 0.1, max: 10000 },
};

const updateContract = {
  client_id: { type: 'number', min: 1 },
  plan_id: { type: 'number', min: 1 },
  // With a plan_id change: bill the rest of an invoiced period at the new
  // price (default true); not a contract column.
  prorate: { type: 'boolean' },
  contract_template_mx_id: { type: 'number', min: 1 },
  connection_type: { type: 'string', enum: ['pppoe', 'pppoe_dual', 'static', 'dual'] },
  // null = as the plan says (migration 018).
  access_technology: { type: 'string', enum: ['wisp', 'ftth'] },
  start_date: { type: 'string' },
  end_date: { type: 'string' },
  billing_day: { type: 'number', min: 1, max: 28 },
  price_override: { type: 'number', min: 0 },
  ip_address: { type: 'string', max: 45 },
  status: { type: 'string', enum: ['pending', 'active', 'suspended', 'cancelled', 'terminated'] },
  facturar: { type: 'boolean' },
  escalation_enabled: { type: 'boolean' },
  escalate_on_disconnect: { type: 'boolean' },
  optical_min_dbm: { type: 'number', min: -100, max: 0 },
  wireless_signal_min_dbm: { type: 'number', min: -100, max: 0 },
  wireless_link_capacity_min_mbps: { type: 'number', min: 0.1, max: 10000 },
};

const createContractAddon = {
  plan_addon_id: { type: 'number', required: true, min: 1 },
  quantity: { type: 'number', min: 1 },
  // Omitted: the catalog add-on's price, and today.
  unit_price: { type: 'number', min: 0 },
  start_date: { type: 'string', pattern: /^\d{4}-\d{2}-\d{2}$/ },
  end_date: { type: 'string', pattern: /^\d{4}-\d{2}-\d{2}$/ },
};

// Changing an assignment: what it costs and until when. Start date and catalog
// entry are fixed once created; cancel and re-add to change them.
const updateContractAddon = {
  quantity: { type: 'number', min: 1 },
  unit_price: { type: 'number', min: 0 },
  end_date: { type: 'string', format: 'date' },
  notes: { type: 'string', max: 5000 },
};

const prepareContractActivation = {
  assigned_to: { type: 'number', min: 1 },
};

const activateContract = {
  billing: { type: 'string', required: true, enum: ['already_paid', 'create_invoice'] },
  installation_fee: { type: 'number', min: 0.01 },
  description: { type: 'string', max: 255 },
};

const patchContract = Object.fromEntries(
  Object.entries(updateContract).map(([k, v]) => [k, { ...v, required: false }]),
);

module.exports = {
  createContract, updateContract, patchContract, createContractAddon, updateContractAddon,
  prepareContractActivation, activateContract,
};
