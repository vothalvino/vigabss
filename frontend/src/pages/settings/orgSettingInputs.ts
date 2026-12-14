// =============================================================================
// Settings → Org Config: how each known key is edited and named
// =============================================================================
// The keys themselves come from the server's settings catalog
// (src/services/settingsCatalog.js); this only matches an input to the legal
// values and gives a translated name to keys an operator would not recognise
// from the raw key. The backend validates regardless.
// =============================================================================

/** Keys with a fixed set of values get a select. */
export const SETTING_ENUM_OPTIONS: Record<string, string[]> = {
  mab_password_mode: ['auth_type_accept', 'cleartext'],
  wireguard_server_enabled: ['false', 'true'],
  referrals_enabled: ['false', 'true'],
  adjustment_stamp_egreso: ['true', 'false'],
  adjustment_stamp_write_off: ['false', 'true'],
};

/** Numeric keys get a number input with this minimum and step. */
export const SETTING_NUMBER_INPUTS: Record<string, { min: number; step?: string }> = {
  pppoe_auth_failure_threshold: { min: 1 },
  // The cash a reseller may hold before handing it in, unless its own limit is set.
  reseller_default_credit_limit: { min: 0, step: '0.01' },
  // The cashier: how large a difference still matches, and how long one may stay open.
  cashier_match_tolerance: { min: 0, step: '0.01' },
  cashier_max_open_hours: { min: 1 },
  cashier_pickup_threshold: { min: 0, step: '0.01' },
  // The credit a client gets for each referred client who pays.
  referral_reward_amount: { min: 0, step: '0.01' },
  // The percentage added to a credit for time without service.
  outage_credit_bonus_percent: { min: 0, step: '0.01' },
};

/** i18n keys of the translated names shown above the raw setting key. */
export const SETTING_LABEL_KEYS: Record<string, string> = {
  portal_domain: 'settingsPage.keyLabels.portalDomain',
  reseller_default_credit_limit: 'settingsPage.keyLabels.resellerDefaultCreditLimit',
  cashier_match_tolerance: 'settingsPage.keyLabels.cashierMatchTolerance',
  cashier_max_open_hours: 'settingsPage.keyLabels.cashierMaxOpenHours',
  cashier_pickup_threshold: 'settingsPage.keyLabels.cashierPickupThreshold',
  cashier_pickup_strict: 'settingsPage.keyLabels.cashierPickupStrict',
  referrals_enabled: 'settingsPage.keyLabels.referralsEnabled',
  referral_reward_amount: 'settingsPage.keyLabels.referralRewardAmount',
  adjustment_stamp_egreso: 'settingsPage.keyLabels.adjustmentStampEgreso',
  adjustment_stamp_write_off: 'settingsPage.keyLabels.adjustmentStampWriteOff',
  adjustment_egreso_forma_pago: 'settingsPage.keyLabels.adjustmentEgresoFormaPago',
  outage_credit_bonus_percent: 'settingsPage.keyLabels.outageCreditBonusPercent',
};
