// =============================================================================
// VigaBSS 5.0 — Promotion Validation Schemas
// =============================================================================

const DISCOUNT_TYPES = ['percentage', 'fixed_amount'];
const PROMOTION_TYPES = ['coupon', 'promotional', 'referral'];
const APPLIES_TO = ['contract', 'invoice', 'plan'];

const createPromotion = {
  name: { type: 'string', required: true, max: 150 },
  code: { type: 'string', max: 50 },
  description: { type: 'string', max: 5000 },
  discount_type: { type: 'string', enum: DISCOUNT_TYPES, nullable: true },
  discount_value: { type: 'number', min: 0, nullable: true },
  kind: { type: 'string', enum: ['install', 'product'] },
  install_discount_type: { type: 'string', enum: DISCOUNT_TYPES, nullable: true },
  install_discount_value: { type: 'number', min: 0, nullable: true },
  monthly_discount_type: { type: 'string', enum: DISCOUNT_TYPES, nullable: true },
  monthly_discount_value: { type: 'number', min: 0, nullable: true },
  monthly_discount_months: { type: 'number', min: 0, max: 255, nullable: true },
  inventory_item_id: { type: 'number', min: 1, nullable: true },
  promotion_type: { type: 'string', enum: PROMOTION_TYPES },
  applies_to: { type: 'string', enum: APPLIES_TO },
  max_uses: { type: 'number', min: 0 },
  max_uses_per_client: { type: 'number', min: 0 },
  min_order_value: { type: 'number', min: 0 },
  duration_months: { type: 'number', min: 0, max: 255 },
  starts_at: { type: 'string', timestamp: true },
  ends_at: { type: 'string', timestamp: true },
  is_active: { type: 'boolean' },
};

const updatePromotion = {
  name: { type: 'string', max: 150 },
  code: { type: 'string', max: 50 },
  description: { type: 'string', max: 5000 },
  discount_type: { type: 'string', enum: DISCOUNT_TYPES, nullable: true },
  discount_value: { type: 'number', min: 0, nullable: true },
  kind: { type: 'string', enum: ['install', 'product'] },
  install_discount_type: { type: 'string', enum: DISCOUNT_TYPES, nullable: true },
  install_discount_value: { type: 'number', min: 0, nullable: true },
  monthly_discount_type: { type: 'string', enum: DISCOUNT_TYPES, nullable: true },
  monthly_discount_value: { type: 'number', min: 0, nullable: true },
  monthly_discount_months: { type: 'number', min: 0, max: 255, nullable: true },
  inventory_item_id: { type: 'number', min: 1, nullable: true },
  promotion_type: { type: 'string', enum: PROMOTION_TYPES },
  applies_to: { type: 'string', enum: APPLIES_TO },
  max_uses: { type: 'number', min: 0 },
  max_uses_per_client: { type: 'number', min: 0 },
  min_order_value: { type: 'number', min: 0 },
  duration_months: { type: 'number', min: 0, max: 255 },
  starts_at: { type: 'string', timestamp: true },
  ends_at: { type: 'string', timestamp: true },
  is_active: { type: 'boolean' },
};

module.exports = { createPromotion, updatePromotion };
