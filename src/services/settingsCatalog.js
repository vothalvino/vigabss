// =============================================================================
// VigaBSS 5.0 — Settings catalog (j56)
// =============================================================================
// Single source of truth for which setting keys exist and where each one
// lives. Two scopes, split by migration 443:
//
//   INSTALL — rows in the global `settings` table. One value for the whole
//   deployment, so only the install operator (legacy users.role='admin') may
//   write them; every org may read them. Exposing these through per-org
//   routes as writable was the j56 cross-tenant hole: any tenant admin could
//   redirect ops_alert_email or repoint every tenant's map tiles.
//
//   ORG — rows in `organization_settings`, one per org per key, editable by
//   that org's admins. Values are validated here; the old routes upserted
//   arbitrary keys with arbitrary values, which is how a global table
//   accumulated 23 dead keys nothing ever read.
//
// Adding a key: add it here (with default/description/validate for org keys;
// seed migration + this list for install keys) — routes, both settings
// surfaces and the frontend render from this catalog.
// =============================================================================

/** Install-wide keys, seeded with descriptions by migrations. */
const INSTALL_SETTING_DEFS = {
  ops_alert_email: {},
  map_tile_url: {},
  map_tile_attribution: {},
  // The customer portal's own DNS name (services/portalDomain.js).
  portal_domain: {
    validate(value) { return require('./portalDomain').problemWith(value); },
  },
  wireguard_server_enabled: {
    validate(value) {
      return ['true', 'false'].includes(value)
        ? null
        : "must be 'true' or 'false'";
    },
  },
};
const INSTALL_SETTING_KEYS = Object.keys(INSTALL_SETTING_DEFS);

/**
 * Per-org keys. `validate` returns null when the value is acceptable, or a
 * human-readable problem string for a 422. Values are stored as strings
 * (TEXT column), so defaults are strings too.
 */
const ORG_SETTING_DEFS = {
  mab_password_mode: {
    default: 'auth_type_accept',
    description: "How MAC-auth-bypass credentials are written to radcheck: 'auth_type_accept' (Auth-Type := Accept) or 'cleartext' (Cleartext-Password := the normalized MAC).",
    validate(value) {
      return ['auth_type_accept', 'cleartext'].includes(value)
        ? null
        : "must be 'auth_type_accept' or 'cleartext'";
    },
  },
  pppoe_auth_failure_threshold: {
    default: '5',
    description: 'RADIUS auth failures per 15-minute window before a pppoe.auth_failures event is raised for an account.',
    validate(value) {
      const n = Number(value);
      return Number.isInteger(n) && n > 0 ? null : 'must be a positive integer';
    },
  },
  cashier_match_tolerance: {
    default: '0',
    description: 'Largest difference between the cash counted and the cash expected that still counts as a match when a cashier is closed. A matching cashier is approved automatically; a larger difference waits for a supervisor. 0 means the count must match exactly.',
    validate(value) {
      const n = Number(value);
      return String(value).trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 10000 && Math.round(n * 100) === n * 100
        ? null : 'must be an amount between 0 and 10000 with at most two decimals';
    },
  },
  cashier_max_open_hours: {
    default: '16',
    description: 'Hours a cashier may stay open. After that its owner is reminded on every page, supervisors see it as overdue, and the owner cannot record another cash payment until it is closed.',
    validate(value) {
      const n = Number(value);
      return Number.isInteger(n) && n >= 1 && n <= 72 ? null : 'must be an integer between 1 and 72';
    },
  },
  cashier_pickup_threshold: {
    default: '0',
    description: 'Cash an open cashier may hold before its owner is reminded to hand cash to a supervisor, and supervisors see it as over the limit. 0 turns the reminder off.',
    validate(value) {
      const n = Number(value);
      return String(value).trim() !== '' && Number.isFinite(n) && n >= 0 && n <= 9999999999.99 && Math.round(n * 100) === n * 100
        ? null : 'must be an amount of 0 or more with at most two decimals';
    },
  },
  cashier_pickup_strict: {
    default: 'false',
    description: "When 'true', a cashier holding the pickup threshold or more cannot record another cash payment until a supervisor picks up cash. When 'false' it is only reminded.",
    validate(value) {
      return ['true', 'false'].includes(value) ? null : "must be 'true' or 'false'";
    },
  },
  install_test_window_minutes: {
    default: '60',
    description: 'Minutes of temporary internet the technician gets on a pending contract to test the install (speed test included) before formal activation. The line is disabled again when the window ends.',
    validate(value) {
      const n = Number(value);
      return Number.isInteger(n) && n >= 5 && n <= 480 ? null : 'must be an integer between 5 and 480';
    },
  },
  billing_followup_days: {
    default: '3',
    description: 'Days after a service order completes before a follow-up ticket is auto-created for the billing team to check in with the client (service working well, happy with the install). 0 disables the follow-up for this organization.',
    validate(value) {
      const n = Number(value);
      return Number.isInteger(n) && n >= 0 && n <= 90 ? null : 'must be an integer between 0 and 90';
    },
  },
  reseller_default_credit_limit: {
    default: '2000.00',
    description: 'Collected cash a reseller (Punto de Venta) may hold before handing it in to the ISP, when the reseller has no limit of its own. At the limit the reseller app refuses new collections until a deposit is recorded.',
    validate(value) {
      // Within resellers.credit_limit's DECIMAL(12,2) range.
      return typeof value === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(value)
        ? null
        : 'must be an amount of 0 or more with at most 2 decimals';
    },
  },
  referrals_enabled: {
    default: 'false',
    description: 'Referrals. When true, each client sees a personal link in the client portal; someone who signs up through it becomes a prospect marked with that client, and the client gets a credit when the new client pays their first invoice.',
    validate(value) {
      return ['true', 'false'].includes(value) ? null : "must be 'true' or 'false'";
    },
  },
  referral_reward_amount: {
    default: '0.00',
    description: 'The credit, tax included, a client gets for each referred client who pays their first invoice. 0 gives no credit.',
    validate(value) {
      return typeof value === 'string' && /^\d{1,6}(\.\d{1,2})?$/.test(value)
        ? null
        : 'must be an amount of 0 or more with at most 2 decimals';
    },
  },
  adjustment_stamp_egreso: {
    default: 'true',
    description: 'Billing adjustments. When true, a credit on an invoice that is already stamped also stamps its CFDI de egreso, related to that invoice. When false the credit note is issued and the egreso is stamped by hand from the credit note.',
    validate(value) {
      return ['true', 'false'].includes(value) ? null : "must be 'true' or 'false'";
    },
  },
  adjustment_stamp_write_off: {
    default: 'false',
    description: 'Billing adjustments. Whether a write-off of a stamped invoice also stamps a CFDI de egreso. The default, false, suits an issuer taxed on what it collects (RESICO persona física): an invoice never collected was never income, so the write-off is kept as an internal credit. Set to true if your accountant wants write-offs stamped.',
    validate(value) {
      return ['true', 'false'].includes(value) ? null : "must be 'true' or 'false'";
    },
  },
  adjustment_egreso_forma_pago: {
    default: 'auto',
    description: "Billing adjustments. The forma de pago on the CFDI de egreso of a credit. 'auto' uses the credited invoice's own forma de pago when it has a specific one, else 15 (condonación). Or a two-digit SAT code to use on every one.",
    validate(value) {
      return value === 'auto' || /^\d{2}$/.test(value) ? null : "must be 'auto' or a two-digit SAT forma de pago code";
    },
  },
  outage_credit_bonus_percent: {
    default: '20',
    description: 'Billing adjustments. The extra percentage added to a credit for time without service, on top of the part of the invoice for the days without service. 0 credits the days only.',
    validate(value) {
      const n = Number(value);
      return /^\d{1,3}(\.\d{1,2})?$/.test(String(value)) && n >= 0 && n <= 100 ? null : 'must be a percentage between 0 and 100';
    },
  },
};

module.exports = { INSTALL_SETTING_DEFS, INSTALL_SETTING_KEYS, ORG_SETTING_DEFS };
