// =============================================================================
// VigaBSS 5.0 — Billing Adjustment Validation Schemas
// =============================================================================

const ENTITY_TYPES = ['invoice', 'payment', 'credit_note', 'balance'];
const ADJUSTMENT_TYPES = ['late_fee_waiver', 'discount', 'correction', 'write_off', 'other', 'outage_credit'];

const createBillingAdjustmentSchema = {
  client_id:       { type: 'number', required: true },
  entity_type:     { type: 'string', required: true, enum: ENTITY_TYPES },
  // Not needed for 'balance': the account is the client's own.
  entity_id:       { type: 'number', required: false },
  adjustment_type: { type: 'string', required: true, enum: ADJUSTMENT_TYPES },
  amount_delta:    { type: 'number', required: true },
  reason:          { type: 'string', required: true, min: 1 },
};

module.exports = { createBillingAdjustmentSchema };
