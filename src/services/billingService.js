// =============================================================================
// VigaBSS 5.0 — Billing Service
// =============================================================================
// Handles billing period generation, invoice creation, tax calculation,
// and client balance ledger updates.
// =============================================================================

const db = require('../config/database');
const { businessToday } = require('../utils/businessDate');
const money = require('../utils/money');
const { creditAppliedSql } = require('../utils/invoiceBalance');
const Invoice = require('../models/Invoice');
const Organization = require('../models/Organization');
const logger = require('../utils/logger').child({ service: 'billing' });
const { InvoiceGenerationError, AppError } = require('../utils/errors');
const auditLog = require('./auditLog');
const promotionService = require('./promotionService');
const { drawdownForSale } = require('./inventoryDrawdownService');
const { buildUnverifiableSessionOverlap } = require('../utils/accountingUsageCompleteness');
const { utcDay, addDays, addMonths, onDayOfMonth } = require('../utils/calendarDate');

/**
 * Normalise a free-text postal code to a 5-digit Mexican CP, or null.
 *
 * clients.zip_code is VARCHAR(20) free text, so it holds "22000", " 22000 ",
 * "CP 22000", "22000-1234" and worse. Anything that does not yield exactly one
 * unambiguous 5-digit code returns null, which means NO region match and a
 * fall-through to the org default. That direction is deliberate: guessing a
 * border ZIP out of malformed input would under-tax, and under-taxing is a
 * liability with SAT.
 */
function normalizePostalCode(raw) {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim().toUpperCase();
  if (!str) return null;

  // Strategy 1 — a 5-digit run. Covers Mexico, the US, Spain, France, Germany,
  // and the "CP 22000" / "22000-1234" forms operators actually type. Kept FIRST
  // and unchanged so the border-region behaviour that is already live cannot
  // shift under it.
  const five = str.match(/\d{5}/g);
  if (five) {
    // Two unrelated codes in one field is ambiguous — "22000 o 06000" must not
    // silently pick the border one.
    if (five.length > 1 && !/^\s*\d{5}\s*-\s*\d{4}\s*$/.test(str)) return null;
    return five[0];
  }

  // Strategy 2 — every other postal shape in the world. VigaBSS is not a
  // Mexican product with a global mode; a 5-digit-only matcher meant a Panama
  // operator (0801), a Canadian (K1A 0B1), an Australian (3000) or a UK
  // operator (SW1A 1AA) could never match a rule to their own addresses.
  // Punctuation and spacing are dropped so "K1A 0B1" and "k1a-0b1" compare equal.
  const cleaned = str.replace(/[^A-Z0-9]/g, '');
  if (cleaned.length < 3 || cleaned.length > 10) return null;
  // A postal code contains at least one digit everywhere it is used; requiring
  // one keeps free text like "n/a" or "unknown" from becoming a code.
  if (!/\d/.test(cleaned)) return null;
  return cleaned;
}

/**
 * Does `cp` fall inside a postal_codes spec like "21000-22999,88000"?
 * Returns the width of the matching entry (1 for a single code), or null.
 * The width is what makes a more specific rule win over a broader one.
 */
function postalSpecMatch(spec, cp) {
  if (!spec || !cp) return null;
  let best = null;
  const consider = (width) => { if (best === null || width < best) best = width; };

  for (const partRaw of String(spec).split(',')) {
    const part = partRaw.trim().toUpperCase().replace(/\s+/g, '');
    if (!part) continue;

    // A RANGE, e.g. 21000-22999 or 0801-0899. Only meaningful between numeric
    // codes of the SAME length: "K1A-M5V" has no ordering, and comparing a
    // 4-digit code against a 5-digit range would match across countries.
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) {
      const [a, b] = [range[1], range[2]];
      if (a.length !== b.length || cp.length !== a.length || !/^\d+$/.test(cp)) continue;
      const [lo, hi] = Number(a) <= Number(b) ? [a, b] : [b, a];
      if (cp >= lo && cp <= hi) consider(Number(hi) - Number(lo) + 1);
      continue;
    }

    // A PREFIX, e.g. K1A* — the only workable form for alphanumeric systems
    // (Canada, the UK, the Netherlands), where a numeric range is meaningless
    // but the leading characters denote the area.
    if (part.endsWith('*')) {
      const prefix = part.slice(0, -1);
      if (prefix && cp.startsWith(prefix)) {
        // Longer prefix = narrower rule, and always broader than an exact code.
        consider(10 ** Math.max(1, 10 - prefix.length));
      }
      continue;
    }

    // An EXACT code.
    if (part === cp) consider(1);
  }
  return best;
}

/**
 * The org's active region rule matching this client's service ZIP, or null.
 *
 * When several rules match, the NARROWEST range wins, tie-broken by lowest id.
 * Deterministic on purpose — migration 427 exists because an ORDER BY that
 * could return either of two rows silently billed some invoices at the wrong
 * rate, and this lookup must not repeat that.
 */
async function resolveRegionRate(exec, orgId, rawZip) {
  const cp = normalizePostalCode(rawZip);
  if (!cp) return null;

  const [rules] = await exec(
    `SELECT id, rate, postal_codes FROM tax_rules
      WHERE organization_id = ?
        AND status = 'active'
        AND deleted_at IS NULL
        AND postal_codes IS NOT NULL
      ORDER BY id`,
    [orgId],
  );
  let winner = null;
  for (const r of rules || []) {
    const width = postalSpecMatch(r.postal_codes, cp);
    if (width === null) continue;
    if (!winner || width < winner.width) winner = { id: r.id, rate: parseFloat(r.rate) || 0, width };
  }
  return winner;
}

/**
 * Resolve the tax treatment for a newly-generated invoice/quote.
 *
 * Precedence:
 *   1. An IVA-exempt client (clients.tax_exempt) forces 0 % / Exento.
 *   2. An explicit contract/line tax_rate_id.
 *   3. A REGION RULE matching the client's service postal code — Mexico's
 *      región fronteriza 8 % IVA (migration 428). Below the explicit id so an
 *      operator override still wins, above the default so the border carve-out
 *      works with a 16 % default.
 *   4. The organization's active default rate (tax_rates.is_default).
 *   5. For MX-locale orgs ONLY, a 16 % IVA safety net so a Mexican invoice is
 *      never silently untaxed (migration 416 seeds an editable per-org row;
 *      this covers any org created/switched to MX afterwards). Non-MX orgs
 *      with no default rate get 0 %, unchanged.
 *
 * @param {Function} exec  db.query or a connection's .execute (returns [rows,fields])
 * @param {{orgId:number, clientId?:number, contractTaxRateId?:number|null}} p
 * @returns {Promise<{rate:number, taxRateId:(number|null), exempt:boolean, taxRuleId?:number}>}
 */
async function resolveTaxContext(exec, { orgId, clientId = null, contractTaxRateId = null, client = null }) {
  // The client row also tells us its own locale — used as an MX signal for the
  // safety net below, but ONLY for a single-tenant / unresolved-org install
  // (organization_id NULL). A caller that has already loaded the client row may
  // pass it as `client` to avoid a redundant read (e.g. the CSV importer).
  // Org-scoped so a stray/foreign clientId reads as "not exempt".
  let clientRow = client;
  if (clientRow === null && clientId) {
    const [crows] = await exec(
      'SELECT tax_exempt, locale, zip_code FROM clients WHERE id = ? AND (organization_id = ? OR (? IS NULL AND organization_id IS NULL)) LIMIT 1',
      [clientId, orgId, orgId],
    );
    clientRow = crows[0] || null;
  }
  if (clientRow && (clientRow.tax_exempt === 1 || clientRow.tax_exempt === true)) {
    return { rate: 0, taxRateId: null, exempt: true };
  }
  const clientIsMx = clientRow ? clientRow.locale === 'MX' : false;

  // ── Region rule by the client's SERVICE postal code (migration 428) ───────
  // Mexico has two IVA rates: 16% standard, 8% in the región fronteriza
  // norte/sur. Which applies is decided by WHERE THE SERVICE IS PROVIDED, so
  // this reads clients.zip_code (the install address), not the client's fiscal
  // domicile — a subscriber can be billed to an address far from their line.
  //
  // Sits BELOW an explicitly chosen tax_rate_id (an operator override wins) and
  // ABOVE the org default, which is exactly the ordering that makes a border
  // ISP work: the default stays 16% and the region rule carves out the 8%.
  //
  // An unmatched ZIP falls through to the default DELIBERATELY. Over-taxing is
  // recoverable with a credit note; under-taxing is a liability with SAT, so a
  // missing or malformed ZIP must never be read as "border".
  if (!contractTaxRateId && clientRow) {
    const region = await resolveRegionRate(exec, orgId, clientRow.zip_code);
    if (region) return { rate: region.rate, taxRateId: null, exempt: false, taxRuleId: region.id };
  }

  // The explicit-id branch previously read `WHERE id = ?` with NO org, status or
  // soft-delete predicate at all, so a caller-supplied tax_rate_id resolved
  // across tenants — and could resurrect an inactive or deleted rate. It is
  // unreachable today (nothing passes contractTaxRateId: contracts has no
  // tax_rate_id column), which is exactly why it was worth closing before a
  // caller appears.
  //
  // `organization_id IS NULL` is admitted deliberately: migration 121 seeds
  // shared rates with a NULL org ('applies to all tenants'), so restricting the
  // branch to `organization_id = ?` would silently stop resolving those.
  //
  // The ORDER BY is what makes the explicit id win over the org default when
  // both rows match; with no explicit id its key is constant, and migration 427
  // is what now guarantees only one row can satisfy the default branch — before
  // it, two active defaults made this LIMIT 1 a coin flip.
  const [rates] = await exec(
    `SELECT id, rate FROM tax_rates
      WHERE (id = ?
             AND (organization_id = ? OR organization_id IS NULL)
             AND status = 'active' AND deleted_at IS NULL)
         OR (organization_id = ? AND is_default = TRUE AND status = 'active' AND deleted_at IS NULL)
      ORDER BY id = ? DESC LIMIT 1`,
    [contractTaxRateId || 0, orgId, orgId, contractTaxRateId || 0],
  );
  const r = rates[0];
  if (r) return { rate: parseFloat(r.rate) || 0, taxRateId: r.id, exempt: false };

  // No configured rate. Fire the 16% IVA safety net when the org is MX-locale,
  // OR — only when the org is unresolved (single-tenant NULL org) — the client
  // itself is MX. The client signal must NOT override a resolvable non-MX org
  // that deliberately runs at 0% (it may legitimately have MX-locale clients).
  const orgUnresolved = orgId === undefined || orgId === null;
  const orgIsMx = !orgUnresolved && (await Organization.getLocale(orgId, exec)) === 'MX';
  if (orgIsMx || (orgUnresolved && clientIsMx)) {
    logger.warn({ orgId, clientIsMx }, 'No active default tax rate for an MX billing context — applying 16% IVA fallback; configure a default rate in Settings → Taxes');
    return { rate: 0.16, taxRateId: null, exempt: false };
  }
  return { rate: 0, taxRateId: null, exempt: false };
}

/**
 * Reject fiscal figures that contradict what the resolver says should apply.
 * Used on CREATE (invoices, quote conversion) and on the UPDATE path for an
 * edit that STRIPS the tax off an invoice. Both directions, because both
 * produce a false statement to SAT on a document that cannot be un-sent:
 *
 *   * tax present on an IVA-EXEMPT client;
 *   * NO tax at all when a non-zero rate applies — the invoice then stamps as
 *     ObjetoImp=01 with no Impuestos node, positively asserting to the tax
 *     authority that the sale was not taxable.
 *
 * REJECTS rather than rewriting. The caller has already seen and approved these
 * figures — an operator who sent 1000.00 and gets back an invoice for 1160.00
 * has been given a document they never agreed to. A 422 is recoverable; a
 * silently altered fiscal total is not.
 *
 * Deliberately narrow, so it cannot break the deployments it does not concern:
 *
 *   * it compares against resolveTaxContext rather than re-deriving locale
 *     rules, so a non-MX org — or an MX org that has genuinely configured a 0%
 *     default — resolves to rate 0 and is never blocked;
 *   * it only fires when tax is ENTIRELY absent, never on a mismatched non-zero
 *     rate. An invoice legitimately carrying a different rate (a reduced rate,
 *     a mixed-rate document, a per-line override) stays valid;
 *   * an exempt client is always allowed to carry zero.
 *
 * NOTE THE MISSING PARAMETER. This deliberately does NOT pass the caller's
 * tax_rate_id through to the resolver, and must not be "fixed" to do so. The
 * question here is what SHOULD apply to this client, which has to be answered
 * independently of what the caller claimed — feeding their own rate id back in
 * makes the check circular ("is the caller's rate consistent with the caller's
 * rate?") and it always passes.
 *
 * That is not hypothetical: migration 121 seeds a SHARED rate
 * ('Tax Exempt', 0.0000, organization_id NULL, status 'active') and the
 * explicit-id branch of resolveTaxContext admits organization_id IS NULL by
 * design, so `{subtotal: 1000, total: 1000, tax_rate_id: <Tax Exempt>}` would
 * resolve to rate 0 and walk straight through this guard.
 *
 * Consequence worth knowing: an operator cannot justify a zero-tax document by
 * selecting a 0% rate on it. A genuinely zero-rated sale is expressed by
 * marking the client IVA-exempt, or by the org configuring a 0% default — both
 * of which are decisions someone makes once and on purpose, which is the point.
 *
 * @param {Function} exec - db.query or a transaction-bound execute
 * @param {object} p
 * @param {number|null} p.orgId
 * @param {number|null} p.clientId
 * @param {number|string} p.taxAmount - the tax figure about to be written
 * @param {string} [p.docType] - wording only ('invoice' | 'quote')
 */
async function assertTaxCoherent(exec, {
  orgId, clientId, taxAmount, docType = 'invoice',
}) {
  if (clientId === null || clientId === undefined) return;

  // DECIMAL columns round-trip from MySQL as STRINGS, so this must be a numeric
  // comparison — `'0.00' > 0` is false but `'0.00' !== 0` is true, and a truthy
  // check on the string '0.00' is true. Half a cent of tolerance keeps a
  // rounding artefact from reading as "carries tax".
  const tax = Number(taxAmount);
  const carriesTax = Number.isFinite(tax) && tax > 0.005;

  const ctx = await resolveTaxContext(exec, { orgId, clientId });

  if (ctx.exempt) {
    if (carriesTax) {
      // Neutral wording. "IVA" is Mexican; this guard fires for ANY org whose
      // client is flagged tax-exempt, so a US or Canadian operator was being
      // told about a tax that does not exist in their country.
      throw new AppError(
        `This client is tax-exempt — the ${docType} must carry no tax (subtotal = total, tax_amount 0).`,
        422, 'CLIENT_TAX_EXEMPT',
      );
    }
    return;
  }

  if (!carriesTax && ctx.rate > 0) {
    const pct = (ctx.rate * 100).toFixed(2).replace(/\.00$/, '');

    // THIS GUARD IS NOT MX-ONLY, and the message must not pretend otherwise.
    // It fires whenever the resolver reports a non-zero rate, which is true for
    // ANY org that has configured a default tax_rate — a US org at 8% sales tax
    // is blocked on the same terms as an MX org at 16% IVA. Only the 16%
    // FALLBACK inside resolveTaxContext is Mexico-specific.
    //
    // So the CFDI/SAT sentence is appended only for an MX org. It was
    // unconditional, which told a Canadian operator their invoice would
    // misdeclare to the Mexican tax authority, and pointed them at an
    // "IVA-exempt" flag by a name their locale does not use.
    //
    // The locale read happens only on the failure path, so the happy path costs
    // no extra query.
    let mxNote = '';
    try {
      if (orgId !== null && orgId !== undefined && (await Organization.getLocale(orgId, exec)) === 'MX') {
        mxNote = ' A zero-tax CFDI declares to SAT that the sale was not taxable.';
      }
    } catch { /* locale unavailable — fall back to the neutral wording */ }

    throw new AppError(
      `This ${docType} carries no tax, but ${pct}% applies to this client. `
      + 'Send the tax figures, or mark the client tax-exempt if that is correct.'
      + mxNote,
      422, 'TAX_REQUIRED',
    );
  }
}

// Format a DATE-column value (mysql2 returns a JS Date) as YYYY-MM-DD for
// user-visible strings — never interpolate a Date object raw (it prints the
// full "Wed Aug 12 2026 00:00:00 GMT+0000 (...)" form).
function fmtDateOnly(d) {
  if (!d) return '';
  return new Date(d).toISOString().slice(0, 10);
}

const CONTRACT_CYCLE_MONTHS = { monthly: 1, quarterly: 3, semi_annual: 6, annual: 12 };

/**
 * The invoice line a contract add-on contributes to one billing period, or
 * null when it bills nothing in it. The catalog entry's billing_cycle decides:
 *   - monthly: the monthly price times the months the contract's cycle covers
 *     (a quarterly contract bills three months of it);
 *   - yearly: once, in the period that contains the anniversary of its start;
 *   - one_time: once (the caller then marks it expired).
 */
function addonLineForPeriod(addon, period, cycleMonths) {
  const unitPrice = Number(addon.unit_price || addon.addon_price || 0);
  const units = Number(addon.quantity || 1);
  if (addon.addon_cycle === 'yearly') {
    if (!anniversaryInPeriod(addon.start_date || addon.created_at, period)) return null;
    return { description: `${addon.addon_name} (yearly)`, quantity: units, unitPrice, amount: round2(unitPrice * units) };
  }
  if (addon.addon_cycle === 'one_time') {
    return { description: addon.addon_name, quantity: units, unitPrice, amount: round2(unitPrice * units) };
  }
  const months = Math.max(1, cycleMonths);
  const periodPrice = round2(unitPrice * months);
  return {
    description: months > 1 ? `${addon.addon_name} (${months} months)` : addon.addon_name,
    quantity: units, unitPrice: periodPrice, amount: round2(periodPrice * units),
  };
}

function anniversaryInPeriod(start, period) {
  if (!start) return false;
  const from = fmtDateOnly(period.period_start);
  const to = fmtDateOnly(period.period_end);
  const md = fmtDateOnly(start).slice(5);
  // Every year the period touches; a period never spans more than two.
  for (const year of new Set([from.slice(0, 4), to.slice(0, 4)])) {
    // 29 Feb falls on 28 Feb in a common year.
    const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    const day = md === '02-29' && !isLeap(Number(year)) ? '02-28' : md;
    const date = `${year}-${day}`;
    if (date >= from && date <= to) return true;
  }
  return false;
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

/**
 * Atomically allocate the next sequential invoice number for an organization,
 * e.g. INV-000123. Backed by `organization_invoice_sequences` (migration 381)
 * — a one-row-per-org atomic counter — instead of the old
 * `SELECT COUNT(*) FROM invoices ...` + 1 pattern, which is a non-locking
 * read: two concurrent callers for the same org could read the same count
 * and both attempt to INSERT the same invoice_number, hitting the
 * uq_invoices_org_number unique-key 500.
 *
 * `organization_id` is NULL for single-tenant deployments; the sequence
 * table uses sentinel `0` as its primary key for that bucket (a nullable PK
 * column wouldn't work — MySQL doesn't de-duplicate NULL against itself).
 *
 * One upsert, which takes the row's exclusive lock at once (OPS-20):
 *
 *   INSERT INTO … VALUES (?, LAST_INSERT_ID(1) + 1)
 *     ON DUPLICATE KEY UPDATE next_number = LAST_INSERT_ID(next_number) + 1
 *
 * `LAST_INSERT_ID(expr)` returns expr and remembers it as the connection's
 * last-insert-id. A new org's first call inserts next_number 2 and remembers
 * 1; every later call hits the key, remembers the row's PRE-update
 * next_number and advances it. Either way `SELECT LAST_INSERT_ID()` is this
 * call's number. (The VALUES expression is what makes the fresh-insert case
 * reliable: the UPDATE clause never runs on a fresh insert.)
 *
 * This used to be `INSERT IGNORE` then `UPDATE`. On an existing row INSERT
 * IGNORE takes a SHARED lock on the duplicate key, so two concurrent
 * transactions both held it and both waited to upgrade to the exclusive
 * lock the UPDATE needs: MySQL killed one as a deadlock. The real-database
 * suite hit it with concurrent invoice generation for one organization.
 *
 * Concurrent callers for the same org serialize on that row lock until the
 * first commits, then increment from its advanced value: distinct, gapless
 * numbers.
 *
 * @param {object} conn - An active connection/transaction (must expose
 *   `.query`/`.execute`) — this call is meant to run inside the caller's own
 *   transaction so the invoice INSERT and the counter advance commit or
 *   roll back together.
 * @param {number|null} orgId
 * @returns {Promise<string>} e.g. "INV-000123", or "REM-000123" for a Mexican organization
 */
async function nextSequenceNumber(conn, table, orgId) {
  await conn.execute(
    `INSERT INTO ${table} (organization_id, next_number) VALUES (?, LAST_INSERT_ID(1) + 1)
       ON DUPLICATE KEY UPDATE next_number = LAST_INSERT_ID(next_number) + 1`,
    [orgId ?? 0],
  );
  const [[{ id }]] = await conn.query('SELECT LAST_INSERT_ID() AS id');
  return Number(id);
}

async function nextInvoiceNumber(conn, orgId) {
  const next = await nextSequenceNumber(conn, 'organization_invoice_sequences', orgId);
  // The organization's own prefix (Invoice Settings), else REM in Mexico and
  // INV elsewhere. Read on this connection, inside the caller's transaction.
  const { effective } = await require('./invoiceSettingsService').numberPrefix(orgId, conn.query.bind(conn));
  return `${effective}-${String(next).padStart(6, '0')}`;
}

/**
 * Atomically allocate the next sequential quote number for an organization,
 * e.g. QUO-000123. Mirrors {@link nextInvoiceNumber} exactly — same
 * `organization_quote_sequences` table shape (migration 389, mirroring
 * migration 381), same single upsert (see nextInvoiceNumber's doc comment).
 *
 * @param {object} conn - An active connection/transaction (must expose
 *   `.query`/`.execute`) — meant to run inside the caller's own transaction
 *   so the quote INSERT and the counter advance commit or roll back together.
 * @param {number|null} orgId
 * @returns {Promise<string>} e.g. "QUO-000123"
 */
async function nextQuoteNumber(conn, orgId) {
  const next = await nextSequenceNumber(conn, 'organization_quote_sequences', orgId);
  return `QUO-${String(next).padStart(6, '0')}`;
}

/**
 * The next credit note number for an organization, e.g. NC-000123, from
 * organization_credit_note_sequences (migration 520). Run it on the
 * transaction that inserts the credit note, so a failed insert does not
 * burn a number.
 *
 * @param {object} conn - a connection in a transaction
 * @param {number|null} orgId
 * @returns {Promise<string>}
 */
async function nextCreditNoteNumber(conn, orgId) {
  const next = await nextSequenceNumber(conn, 'organization_credit_note_sequences', orgId);
  return `NC-${String(next).padStart(6, '0')}`;
}

/**
 * Check if a contract is currently within its free trial period.
 *
 * @param {object} contract - Contract row with start_date
 * @param {object} plan - Plan row with trial_days
 * @returns {boolean}
 */
async function resolveFullPlan(contract, plan, orgId) {
  // A plans row (it has an id) is used as is; a hand-built {name, price,
  // currency} or a missing plan is replaced by the row.
  if (plan && plan.id !== undefined && plan.id !== null) return plan;
  const [rows] = await db.query(
    'SELECT * FROM plans WHERE id = ? AND organization_id <=> ?',
    [contract.plan_id, orgId ?? contract.organization_id ?? null],
  );
  if (!rows[0]) {
    throw new Error(`Plan ${contract.plan_id} of contract ${contract.id} was not found`);
  }
  return rows[0];
}

// When service actually started: the first activation, or the contract's
// start date for a contract that predates activation tracking.
function serviceStartDate(contract) {
  return utcDay(contract.first_activated_at || contract.start_date);
}

function isContractInTrial(contract, plan) {
  if (!plan.trial_days || plan.trial_days <= 0) return false;
  const startDate = serviceStartDate(contract);
  return new Date() < addDays(startDate, plan.trial_days);
}

/**
 * Calculate overage charges for a contract within a billing period.
 *
 * @param {number} contractId
 * @param {string|Date} periodStart
 * @param {string|Date} periodEnd
 * @returns {{ overage_gb: number, amount: number }}
 */
async function calculateOverageCharges(contractId, periodStart, periodEnd) {
  const [rows] = await db.query(`
    SELECT
      c.organization_id,
      p.data_cap_gb,
      p.overage_mode,
      p.overage_price_per_gb,
      COALESCE(SUM(CASE WHEN u.is_complete = 1 THEN u.bytes_in_delta + u.bytes_out_delta ELSE 0 END), 0) AS bytes_used,
      COALESCE(SUM(u.is_complete = 0), 0) AS incomplete_rows,
      COUNT(u.id) AS observed_rows,
      (SELECT COUNT(*) FROM connection_logs unverifiable
        WHERE unverifiable.organization_id = c.organization_id
          AND unverifiable.contract_id = c.id
          AND ${buildUnverifiableSessionOverlap('unverifiable')}) AS unverifiable_session_rows
    FROM contracts c
    JOIN plans p ON p.id = c.plan_id
    LEFT JOIN radius_accounting_usage_daily u ON u.contract_id = c.id
      AND u.organization_id = c.organization_id
      AND u.usage_date >= DATE(?)
      AND u.usage_date <= DATE(?)
    WHERE c.id = ?
    GROUP BY c.organization_id, p.data_cap_gb, p.overage_mode, p.overage_price_per_gb
  `, [periodStart, periodEnd, periodStart, periodEnd, contractId]);

  if (rows.length === 0) return { overage_gb: 0, amount: 0 };

  const r = rows[0];
  if (Number(r.observed_rows || 0) === 0 || Number(r.incomplete_rows || 0) > 0
      || Number(r.unverifiable_session_rows || 0) > 0) {
    return { overage_gb: 0, amount: 0, usage_complete: false };
  }
  if (r.overage_mode !== 'per_gb' || !r.data_cap_gb || !r.overage_price_per_gb) {
    return { overage_gb: 0, amount: 0 };
  }

  const BYTES_PER_GB = 1073741824;
  // Data packs bought for the period, and available rollover, raise the cap
  // before anything is billed as overage (TNA-21).
  const extra = await require('./dataPackService').extraAllowanceGb(contractId, r.organization_id, periodStart, periodEnd);
  // In exact decimal bytes (BIL-31): float GB subtraction turned 12.345 GB
  // over into 12.3449999…, which then rounded down.
  const allowanceBytes = money.add(money.mul(r.data_cap_gb, BYTES_PER_GB), money.mul(extra.total_gb || 0, BYTES_PER_GB));
  const overageBytes = money.sub(r.bytes_used, allowanceBytes);
  if (overageBytes <= 0) return { overage_gb: 0, amount: 0 };
  const overageGb = money.div(overageBytes, BYTES_PER_GB);

  // The line stores quantity and unit_price as DECIMAL(10,2): bill exactly the
  // stored GB × stored price, so the CFDI Importe equals Cantidad ×
  // ValorUnitario (CFD-03).
  const gb = overageGb;
  const pricePerGb = money.round(r.overage_price_per_gb);
  if (gb <= 0) return { overage_gb: 0, amount: 0 };
  // Exact product, half up: 2.01 GB × 0.50 is 1.01, not the float's 1.00 (BIL-31).
  const amount = money.mul(gb, pricePerGb);
  return { overage_gb: gb, price_per_gb: pricePerGb, amount };
}

/**
 * Generate billing periods for a contract.
 * Creates the next billing period if one doesn't already exist.
 */
async function generateBillingPeriod(contract) {
  logger.info({ contractId: contract.id }, 'Generating billing period');

  // Check if there's already a pending period
  const [existing] = await db.query(
    `SELECT * FROM billing_periods
     WHERE contract_id = ? AND status = 'pending'
     ORDER BY period_end DESC LIMIT 1`,
    [contract.id],
  );

  if (existing.length > 0) {
    logger.debug({ contractId: contract.id, periodId: existing[0].id }, 'Pending period already exists');
    return existing[0]; // Already has a pending period
  }

  // Find the last invoiced period to determine next window
  const [lastPeriod] = await db.query(
    `SELECT * FROM billing_periods
     WHERE contract_id = ? AND status = 'invoiced'
     ORDER BY period_end DESC LIMIT 1`,
    [contract.id],
  );

  let periodStart;
  if (lastPeriod.length > 0) {
    periodStart = addDays(lastPeriod[0].period_end, 1);
  } else {
    // Bill from when service started, not from the order date: a contract
    // ordered weeks before the install was billed for the weeks with no service.
    periodStart = serviceStartDate(contract);
  }

  const periodEnd = addDays(addMonths(periodStart, 1), -1);
  const scheduledAt = onDayOfMonth(periodStart, contract.billing_day || 1);

  let result;
  try {
    [result] = await db.query(
      `INSERT INTO billing_periods (contract_id, period_start, period_end, status, scheduled_at)
       VALUES (?, ?, ?, 'pending', ?)`,
      [contract.id, periodStart, periodEnd, scheduledAt],
    );
  } catch (err) {
    // A concurrent run created this period between the read above and this
    // INSERT (uq_billing_periods_contract_period): use its row rather than
    // failing the run (OPS-20).
    if (err.code !== 'ER_DUP_ENTRY' && err.errno !== 1062) throw err;
    const [raced] = await db.query(
      'SELECT * FROM billing_periods WHERE contract_id = ? AND period_start = ? LIMIT 1',
      [contract.id, periodStart],
    );
    if (!raced[0]) throw err;
    return raced[0];
  }

  const [rows] = await db.query('SELECT * FROM billing_periods WHERE id = ?', [result.insertId]);
  logger.info({ contractId: contract.id, periodId: result.insertId }, 'Billing period created');
  return rows[0];
}

/**
 * Generate an invoice from a billing period.
 */
async function generateInvoice(billingPeriod, contract, plan, orgId) {
  logger.info({ contractId: contract.id, periodId: billingPeriod.id, orgId }, 'Generating invoice');

  // Trial pricing and data overage read trial_days / trial_price /
  // overage_mode / overage_price_per_gb from the plan. The scheduled and bulk
  // callers passed only {name, price, currency}, so trials were billed at full
  // price and overage was never charged (BIL-13). Load the full row whenever a
  // caller hands over a partial one.
  plan = await resolveFullPlan(contract, plan, orgId);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    // Lock the billing period row to prevent duplicate invoice generation
    const [lockedPeriods] = await conn.execute(
      'SELECT * FROM billing_periods WHERE id = ? FOR UPDATE',
      [billingPeriod.id],
    );
    if (lockedPeriods.length > 0 && lockedPeriods[0].status !== 'pending') {
      await conn.rollback();
      conn.release();
      return Invoice.findById(lockedPeriods[0].invoice_id, orgId);
    }

    // Get the effective price (override or plan price; use trial_price if in trial)
    const inTrial = isContractInTrial(contract, plan);
    const listPrice = inTrial ? parseFloat(plan.trial_price || 0) : (contract.price_override || plan.price);
    // The install promotion of the contract lowers its first invoices. A trial
    // invoice is left alone, so it does not use up one of the promotion months.
    const promo = inTrial
      ? { price: money.round(listPrice), discount: 0 }
      : await promotionService.applyToMonthlyPrice(conn.execute.bind(conn), contract.id, listPrice);
    const price = promo.discount > 0 ? promo.price : listPrice;
    const promoNote = promo.discount > 0 ? ` (${promo.name} ${promo.month}/${promo.months}: -${promo.discount.toFixed(2)})` : '';
    // Default to the organization's currency (not a hardcoded 'USD') when the
    // plan itself has none set.
    const currency = plan.currency || await Organization.getCurrency(orgId);

    // Resolve tax: client exemption > contract rate > org default > MX 16% net.
    // tax_rates.rate is a FRACTION (DECIMAL(5,4); e.g. 0.1600 = 16%) — the tax
    // amount needs an extra *1 (fraction) so 500 @ 0.16 -> 80.00, not 0.80.
    const tax = await resolveTaxContext(conn.execute.bind(conn), {
      orgId, clientId: contract.client_id, contractTaxRateId: contract.tax_rate_id,
    });
    const taxPct = tax.rate;
    const taxRateId = tax.taxRateId;

    // Integer-cent arithmetic (BIL-31): the total was subtotal + tax as an
    // unrounded float, and a half-cent tax rounded down.
    const subtotal = money.round(price);
    const taxAmount = money.mul(subtotal, taxPct);
    const total = money.add(subtotal, taxAmount);

    // Generate invoice number — atomic per-org sequence (migration 381),
    // race-free under concurrent invoice generation for the same org.
    const invoiceNumber = await nextInvoiceNumber(conn, orgId);

    // Due date = period end + 15 days
    const dueDate = addDays(billingPeriod.period_end, 15);

    // Create invoice
    const [invResult] = await conn.execute(
      `INSERT INTO invoices (organization_id, client_id, contract_id, invoice_number,
       subtotal, tax_amount, total, currency, tax_rate, tax_rate_id, due_date, status, issue_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?)`,
      [orgId, contract.client_id, contract.id, invoiceNumber,
        subtotal, taxAmount, total, currency, taxPct,
        taxRateId, dueDate, businessToday()],
    );
    const invoiceId = invResult.insertId;

    // Add line item for the plan. period_start/period_end are DATE columns —
    // mysql2 returns them as JS Date objects, so interpolating them raw prints
    // "Wed Aug 12 2026 00:00:00 GMT+0000 (Coordinated Universal Time)" on the
    // invoice; format as YYYY-MM-DD.
    await conn.execute(
      `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount)
       VALUES (?, ?, 1, ?, ?)`,
      [invoiceId, `${plan.name} — ${fmtDateOnly(billingPeriod.period_start)} to ${fmtDateOnly(billingPeriod.period_end)}${promoNote}`, price, price],
    );

    // Extra line items (overage, add-ons) accumulate here; the invoice's
    // stored totals and the ledger debit are updated ONCE from the running
    // subtotal. Previously the overage UPDATE used its own local numbers that
    // never reached the ledger debit below, and add-on lines were inserted
    // WITHOUT being folded into subtotal/tax/total or the ledger at all —
    // every contract with an active add-on under-billed by the add-on amount
    // (caught by the DR drill's subtotal-vs-line-items consistency check).
    let runningSubtotal = subtotal;

    // Add overage line item if applicable
    if (!inTrial && plan.overage_mode === 'per_gb') {
      const overage = await calculateOverageCharges(contract.id, billingPeriod.period_start, billingPeriod.period_end);
      if (overage.overage_gb > 0) {
        await conn.execute(
          `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount)
           VALUES (?, ?, ?, ?, ?)`,
          [invoiceId, `Data overage — ${overage.overage_gb} GB @ ${currency} ${overage.price_per_gb}/GB`,
            overage.overage_gb, overage.price_per_gb, overage.amount],
        );
        runningSubtotal = money.add(runningSubtotal, overage.amount);
      }
    }

    // Add line items for contract add-ons in force during THIS period (GQL-03):
    // the period, not today, decides, so an invoice generated early or late
    // bills what the period covered. Neither a soft-deleted assignment nor a
    // soft-deleted catalog entry bills.
    const [addons] = await conn.execute(
      `SELECT ca.*, pa.name AS addon_name, pa.price AS addon_price, pa.billing_cycle AS addon_cycle
       FROM contract_addons ca
       JOIN plan_addons pa ON pa.id = ca.plan_addon_id
       WHERE ca.contract_id = ? AND ca.status = 'active' AND ca.deleted_at IS NULL AND pa.deleted_at IS NULL
         AND (ca.start_date IS NULL OR ca.start_date <= ?)
         AND (ca.end_date IS NULL OR ca.end_date >= ?)`,
      [contract.id, fmtDateOnly(billingPeriod.period_end), fmtDateOnly(billingPeriod.period_start)],
    );

    const cycleMonths = CONTRACT_CYCLE_MONTHS[contract.billing_cycle || plan.billing_cycle] || 1;
    for (const addon of addons) {
      const line = addonLineForPeriod(addon, billingPeriod, cycleMonths);
      if (!line) continue;
      await conn.execute(
        `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount)
         VALUES (?, ?, ?, ?, ?)`,
        [invoiceId, line.description, line.quantity, line.unitPrice, line.amount],
      );
      runningSubtotal = money.add(runningSubtotal, line.amount);
      // A one-time charge bills once; expiring it here, in the same
      // transaction, keeps the next period from billing it again.
      if (addon.addon_cycle === 'one_time') {
        await conn.execute(
          "UPDATE contract_addons SET status = 'expired' WHERE id = ? AND status = 'active'",
          [addon.id],
        );
      }
    }

    // Fold overage + add-ons into the stored totals (single UPDATE); the
    // ledger debit below uses the same final figures.
    let finalTotal = total;
    if (!money.equal(runningSubtotal, subtotal)) {
      const newSubtotal = runningSubtotal;
      const newTaxAmount = money.mul(newSubtotal, taxPct);
      finalTotal = money.add(newSubtotal, newTaxAmount);
      await conn.execute(
        'UPDATE invoices SET subtotal = ?, tax_amount = ?, total = ? WHERE id = ?',
        [newSubtotal, newTaxAmount, finalTotal, invoiceId],
      );
    }

    // Update billing period
    await conn.execute(
      'UPDATE billing_periods SET status = \'invoiced\', invoice_id = ? WHERE id = ?',
      [invoiceId, billingPeriod.id],
    );

    // Debit client balance ledger — the FINAL total (incl. overage/add-ons),
    // not the base plan figure.
    await conn.execute(
      `INSERT INTO client_balance_ledger (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
       VALUES (?, ?, 'debit', ?, ?, 'invoice', ?, ?, ?)`,
      [contract.client_id, orgId, finalTotal, currency, invoiceId, `Invoice ${invoiceNumber}`, businessToday()],
    );

    await conn.commit();

    logger.info({ contractId: contract.id, invoiceId, invoiceNumber, total: finalTotal, currency }, 'Invoice generated');
    const created = await Invoice.findById(invoiceId, orgId);
    await require('./businessEvents').emitInvoiceCreated(orgId, created);
    return created;
  } catch (err) {
    await conn.rollback();
    throw new InvoiceGenerationError(
      `Failed to generate invoice for contract ${contract.id}: ${err.message}`,
      { contractId: contract.id, periodId: billingPeriod.id, cause: err.message },
    );
  } finally {
    conn.release();
  }
}

/**
 * Create a one-off, single-line issued invoice outside the billing-period
 * cycle — e.g. an installation fee raised when a service order is completed
 * (src/services/lifecycleService.js#completeOrder). Mirrors the invoice
 * number / due-date / tax-rate / client-balance-ledger idioms of
 * generateInvoice() and the "custom" item path of POST /invoices/generate.
 *
 * Pass `conn` (an existing transaction connection) to fold this INSERT into a
 * caller-owned transaction — e.g. completeOrder() commits the contract
 * activation, the invoice, and the order's status transition all-or-nothing.
 * When `conn` is omitted, this function manages its own connection/transaction
 * exactly as before (self-contained, commits/rolls back/releases itself).
 *
 * @param {object} params
 * @param {number|null} params.orgId
 * @param {number} params.clientId
 * @param {number|null} [params.contractId] - Linked contract, if any
 * @param {string} params.description - Line-item description
 * @param {number} params.amount - Line-item amount (subtotal before tax)
 * @param {string|null} [params.currency] - ISO currency code. Defaults to the
 *   organization's currency (Organization.getCurrency) when omitted.
 * @param {object} [params.conn] - An existing transaction connection to reuse
 *   instead of opening (and owning the commit/rollback/release of) a new one.
 * @param {number|null} [params.inventoryItemId] - When set (Inventory Phase 3,
 *   migration 391: equipment-sale install), the single invoice_items row also
 *   carries `inventory_item_id` and this function draws down stock for it via
 *   inventoryDrawdownService.drawdownForSale — mirrors exactly how
 *   POST /invoices/:id/items links a product line, so a "buy" equipment
 *   install and a manual product-linked invoice line behave identically. The
 *   physical unit's own lifecycle-state transition (in stock -> assigned) is
 *   the caller's responsibility (src/services/inventorySerialService.js) —
 *   this only ever decrements inventory_stock.quantity ONCE, here.
 * @param {number|null} [params.performedBy] - User id recorded on the
 *   inventory_transactions ledger row when inventoryItemId is set.
 * @returns {Promise<object>} the created invoice
 */
async function createOneOffInvoice({
  orgId, clientId, contractId = null, description, amount, currency: currencyOverride = null,
  conn: externalConn = null, inventoryItemId = null, performedBy = null, applyCredit = true,
}) {
  logger.info({ orgId, clientId, contractId, amount }, 'Creating one-off invoice');

  const currency = currencyOverride || await Organization.getCurrency(orgId);
  const ownsTransaction = !externalConn;
  const conn = externalConn || await db.getConnection();

  try {
    if (ownsTransaction) await conn.beginTransaction();

    // Resolve tax: client exemption > org default > MX 16% net (shared resolver).
    const tax = await resolveTaxContext(conn.execute.bind(conn), { orgId, clientId });
    const taxPct = tax.rate;
    const taxRateId = tax.taxRateId;

    const subtotal = money.round(amount);
    const taxAmount = money.mul(subtotal, taxPct);
    const total = money.add(subtotal, taxAmount);

    // Sequential invoice number — atomic per-org sequence (migration 381),
    // race-free under concurrent invoice generation for the same org.
    const invoiceNumber = await nextInvoiceNumber(conn, orgId);

    const dueDate = addDays(new Date(), 15);

    const [invResult] = await conn.execute(
      `INSERT INTO invoices (organization_id, client_id, contract_id, invoice_number,
       subtotal, tax_amount, total, currency, tax_rate, tax_rate_id, due_date, status, issue_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?)`,
      [orgId, clientId, contractId, invoiceNumber, subtotal, taxAmount, total,
        currency, taxPct, taxRateId, dueDate, businessToday()],
    );
    const invoiceId = invResult.insertId;

    await conn.execute(
      `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount, inventory_item_id)
       VALUES (?, ?, 1, ?, ?, ?)`,
      [invoiceId, description, subtotal, subtotal, inventoryItemId || null],
    );

    // Inventory Phase 3 (migration 391): a single physical unit sold at
    // install time draws down stock exactly once, right here — the caller
    // (inventorySerialService.installEquipment) must NOT also decrement for
    // the 'sold' ownership case. Quantity is always 1 (one serial = one
    // unit); unitPrice/amount already equal `subtotal` above.
    if (inventoryItemId) {
      await drawdownForSale(conn.execute.bind(conn), {
        orgId, itemId: inventoryItemId, quantity: 1, unitPrice: subtotal,
        invoiceId, clientId, performedBy, reference: invoiceNumber,
      });
    }

    // Debit client balance ledger — identical shape to generateInvoice()/POST /invoices/generate.
    await conn.execute(
      `INSERT INTO client_balance_ledger (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
       VALUES (?, ?, 'debit', ?, ?, 'invoice', ?, ?, ?)`,
      [clientId, orgId, total, currency, invoiceId, `Invoice ${invoiceNumber}`, businessToday()],
    );

    let invoice;
    if (ownsTransaction) {
      await conn.commit();
      invoice = await Invoice.findById(invoiceId, orgId);
      await require('./businessEvents').emitInvoiceCreated(orgId, invoice);
      // The client's credit (payments made ahead) pays it now. An invoice
      // created on a caller's transaction is left to the daily sweep.
      if (applyCredit) {
        const credit = await require('./clientCreditService').applyCreditQuietly({ orgId, clientId, actorUserId: performedBy });
        if (credit.applied > 0) invoice = await Invoice.findById(invoiceId, orgId);
      }
    } else {
      // The caller emits invoice.created once its transaction commits.
      // The caller owns the transaction and hasn't committed yet — read back
      // through the SAME connection so the not-yet-committed row is visible
      // (a separate pool connection wouldn't see it under any isolation level
      // stricter than READ UNCOMMITTED).
      const [rows] = await conn.query('SELECT * FROM invoices WHERE id = ?', [invoiceId]);
      invoice = rows[0];
    }

    logger.info({ clientId, invoiceId, invoiceNumber, total }, 'One-off invoice created');
    return invoice;
  } catch (err) {
    if (!ownsTransaction) throw err; // let the caller's own rollback/error-mapping handle it
    await conn.rollback();
    throw new InvoiceGenerationError(
      `Failed to create one-off invoice for client ${clientId}: ${err.message}`,
      { clientId, cause: err.message },
    );
  } finally {
    if (ownsTransaction) conn.release();
  }
}

/**
 * Calculate a prorated amount for a mid-cycle plan change.
 *
 * @param {object} params
 * @param {number} params.oldPrice - Price of the old plan
 * @param {number} params.newPrice - Price of the new plan
 * @param {Date|string} params.changeDate - Date the plan change takes effect
 * @param {Date|string} params.periodStart - Start of the current billing period
 * @param {Date|string} params.periodEnd - End of the current billing period
 * @returns {{ credit: number, charge: number, net: number, daysRemaining: number, totalDays: number }}
 */
function calculateProration({ oldPrice, newPrice, changeDate, periodStart, periodEnd }) {
  const start = new Date(periodStart);
  const end = new Date(periodEnd);
  const change = new Date(changeDate);

  // Total days in the billing period (inclusive)
  const totalDays = Math.round((end - start) / (1000 * 60 * 60 * 24)) + 1;
  // Days remaining from change date to period end (inclusive)
  const daysRemaining = Math.max(0, Math.round((end - change) / (1000 * 60 * 60 * 24)) + 1);

  if (totalDays <= 0 || daysRemaining <= 0) {
    return { credit: 0, charge: 0, net: 0, daysRemaining: 0, totalDays };
  }

  const dailyOld = parseFloat(oldPrice) / totalDays;
  const dailyNew = parseFloat(newPrice) / totalDays;

  // Credit for unused days of old plan
  const credit = Math.round(dailyOld * daysRemaining * 100) / 100;
  // Charge for remaining days on new plan
  const charge = Math.round(dailyNew * daysRemaining * 100) / 100;
  // Net adjustment (positive = customer owes more, negative = credit)
  const net = Math.round((charge - credit) * 100) / 100;

  return { credit, charge, net, daysRemaining, totalDays };
}

/**
 * Record a payment and update client balance.
 *
 * @param {object} payment
 * @param {number|null} orgId
 * @param {Function} [exec] - bound query function; pass `conn.execute.bind(conn)`
 *   to write the credit inside the caller's transaction (gateway reconcile).
 */
async function recordPaymentCredit(payment, orgId, exec = db.query.bind(db)) {
  logger.info({ paymentId: payment.id, clientId: payment.client_id, amount: payment.amount }, 'Recording payment credit');
  const currency = payment.currency || await Organization.getCurrency(orgId);
  await exec(
    `INSERT INTO client_balance_ledger (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
     VALUES (?, ?, 'credit', ?, ?, 'payment', ?, ?, ?)`,
    [payment.client_id, orgId, payment.amount, currency, payment.id, 'Payment ' + (payment.reference_number || payment.id), businessToday()],
  );
}

/**
 * Reverse the balance-ledger credit a payment created (the inverse of
 * recordPaymentCredit). Called when a payment is deleted so the ledger and the
 * computed balance stop reflecting a payment that is gone from the Payments tab.
 * reference_id is the payments primary key (globally unique), so this removes
 * exactly the one credit entry for that payment.
 */
async function reversePaymentCredit(paymentId, exec = db.query.bind(db)) {
  logger.info({ paymentId }, 'Reversing payment credit');
  await exec(
    `DELETE FROM client_balance_ledger
      WHERE reference_type = 'payment' AND reference_id = ?`,
    [paymentId],
  );
}

/**
 * Recompute an invoice's paid status from its LIVE allocations. Marks it 'paid'
 * (paid_at = NOW) when fully covered, and reverts a 'paid' invoice back to
 * 'issued' (clearing paid_at) when it is no longer covered. Other statuses are
 * left untouched — the dunning/late-fee jobs re-derive overdue from there.
 */
/**
 * Normalize invoices.tax_rate to a fraction. Everything the system writes is
 * a DECIMAL(5,4) FRACTION (0.1600 = 16%), but manually-created invoices
 * (POST /invoices; schema allows up to 100) can carry percent-style values —
 * a stored "8" means 8%, and DECIMAL(5,4) caps at 9.9999 so no legitimate
 * fraction is ever > 1. Values > 1 are therefore treated as percent, so a
 * stray 8 taxes a line at 8% — never 800%.
 */
function invoiceTaxFraction(taxRate) {
  const r = parseFloat(taxRate) || 0;
  return r > 1 ? r / 100 : r;
}

/**
 * Fold ONE new line item into an invoice's stored money columns as a DELTA:
 * subtotal += amount, tax_amount += the line's tax at the invoice-level rate,
 * total += amount + tax. Deliberately NOT a recompute-from-lines — manually
 * created invoices (POST /invoices) carry totals with NO line items, so a
 * recompute would collapse their base amount to just the added line. The
 * addition happens in SQL so DECIMAL arithmetic stays in MySQL (no JS float
 * drift on the stored columns). Runs on the caller's transaction connection.
 *
 * Per-line tax_rate_id remains stored-but-unused by ALL totals math in the
 * system; this uses the invoice-level rate, matching generate/one-off.
 *
 * @param {(sql: string, params: unknown[]) => Promise<[unknown, unknown]>} exec
 * @param {number|string} invoiceId
 * @param {number|string} taxRate invoices.tax_rate (fraction; percent tolerated)
 * @param {number} lineAmount the new line's amount
 * @returns {Promise<number>} the delta applied to `total`
 */
async function applyLineItemToTotals(exec, invoiceId, taxRate, lineAmount) {
  const amt = money.round(parseFloat(lineAmount) || 0);
  const lineTax = money.mul(amt, invoiceTaxFraction(taxRate));
  const delta = money.add(amt, lineTax);
  await exec(
    'UPDATE invoices SET subtotal = subtotal + ?, tax_amount = tax_amount + ?, total = total + ? WHERE id = ?',
    [amt, lineTax, delta, invoiceId],
  );
  return delta;
}

/**
 * The quote twin of applyLineItemToTotals: fold ONE new line into a quote's
 * stored money columns as a DELTA.
 *
 * Quotes had NO server-side equivalent at all — the recompute lived only in
 * QuoteDetail.tsx, so any API-driven item add left the header stale. Approve
 * that quote, convert it, and the invoice carries the OLD header while its
 * items sum to something else: the stamped CFDI's SubTotal then disagrees with
 * the sum of concepto Importe (SAT CFDI40108), or is silently understated.
 *
 * A DELTA, not a recompute-from-lines, for the same reason invoices use one:
 * a quote generated with header amounts and no stored lines would collapse to
 * just the added line. The arithmetic happens in SQL so DECIMAL math stays in
 * MySQL rather than picking up JS float drift.
 *
 * @param {(sql: string, params: unknown[]) => Promise<[unknown, unknown]>} exec
 * @param {number|string} quoteId
 * @param {number|string} taxRate quotes.tax_rate (fraction; percent tolerated)
 * @param {number} lineAmount the new line's amount
 * @returns {Promise<number>} the delta applied to `total`
 */
async function applyQuoteLineItemToTotals(exec, quoteId, taxRate, lineAmount) {
  const amt = money.round(parseFloat(lineAmount) || 0);
  const lineTax = money.mul(amt, invoiceTaxFraction(taxRate));
  const delta = money.add(amt, lineTax);
  await exec(
    'UPDATE quotes SET subtotal = subtotal + ?, tax_amount = tax_amount + ?, total = total + ? WHERE id = ?',
    [amt, lineTax, delta, quoteId],
  );
  return delta;
}

/**
 * The credit-note twin of applyLineItemToTotals: fold ONE new line into a
 * DRAFT credit note's stored money columns as a DELTA, at the header-level
 * tax rate, with the same rounding.
 *
 * A delta rather than a recompute-from-lines for the same reason as invoices
 * and quotes: credit notes are normally created with header amounts and no
 * lines (the staff form, the refund path), so a recompute would collapse the
 * credited amount to just the added line. Drafts post nothing to the balance
 * ledger, so no ledger movement accompanies this; the issue transition posts
 * the final total.
 *
 * @param {(sql: string, params: unknown[]) => Promise<[unknown, unknown]>} exec
 * @param {number|string} creditNoteId
 * @param {number|string} taxRate credit_notes.tax_rate (fraction; percent tolerated)
 * @param {number} lineAmount the new line's stored total (quantity * unit_price)
 * @returns {Promise<number>} the delta applied to `total`
 */
async function applyCreditNoteLineItemToTotals(exec, creditNoteId, taxRate, lineAmount) {
  const amt = money.round(parseFloat(lineAmount) || 0);
  const lineTax = money.mul(amt, invoiceTaxFraction(taxRate));
  const delta = money.add(amt, lineTax);
  await exec(
    'UPDATE credit_notes SET subtotal = subtotal + ?, tax_amount = tax_amount + ?, total = total + ? WHERE id = ?',
    [amt, lineTax, delta, creditNoteId],
  );
  return delta;
}

/**
 * Re-derive an invoice's paid status from its live payment allocations and
 * credit-note applications: covered -> 'paid' (only from a payable status:
 * a payment restore that revives allocations a void released must not mark a
 * void, cancelled or draft invoice paid), uncovered -> back to 'issued'.
 *
 * A change syncs the reseller commission of the invoice on the same exec
 * (phase 4), unless `syncCommission: false`: a caller that recomputes several
 * invoices updates them all first and syncs after, so it holds every invoice
 * lock before it takes a reseller lock (resellerCommissionService header).
 *
 * Without `exec` the recompute and the sync run in a transaction of their
 * own (a caller that has already committed its change, such as adding an
 * invoice line).
 *
 * @returns {Promise<boolean>} true when the status changed
 */
async function refreshInvoicePaidStatus(invoiceId, exec = null, { syncCommission = true } = {}) {
  if (!exec) {
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();
      const changed = await refreshInvoicePaidStatus(invoiceId, conn.execute.bind(conn), { syncCommission });
      await conn.commit();
      return changed;
    } catch (err) {
      try { await conn.rollback(); } catch (_rollbackErr) { /* keep the original error */ }
      throw err;
    } finally {
      conn.release();
    }
  }
  const [rows] = await exec(
    `SELECT i.total, i.organization_id,
            COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa
                       WHERE pa.invoice_id = i.id AND pa.deleted_at IS NULL), 0)
              + ${creditAppliedSql('i')} AS allocated
       FROM invoices i WHERE i.id = ? AND i.deleted_at IS NULL`,
    [invoiceId],
  );
  const inv = rows && rows[0];
  if (!inv) return false;
  const result = parseFloat(inv.allocated) >= parseFloat(inv.total)
    ? await exec("UPDATE invoices SET status = 'paid', paid_at = NOW() WHERE id = ? AND status IN ('issued', 'sent', 'overdue')", [invoiceId])
    : await exec("UPDATE invoices SET status = 'issued', paid_at = NULL WHERE id = ? AND status = 'paid'", [invoiceId]);
  const header = (Array.isArray(result) ? result[0] : result) || {};
  const changed = Number(header.affectedRows) === 1;
  if (changed && syncCommission) {
    await resellerCommissions().syncCommissionByInvoice(exec, invoiceId, inv.organization_id);
  }
  return changed;
}

/**
 * Sync the reseller commission of every invoice in `invoiceIds` whose status
 * the caller just changed (refreshInvoicePaidStatus with syncCommission:
 * false), after all of them were updated.
 */
async function syncCommissionsAfterRefresh(exec, invoiceIds) {
  for (const invoiceId of invoiceIds) {
    await resellerCommissions().syncCommissionByInvoice(exec, invoiceId);
  }
}

// Lazy: resellerCommissionService pulls in the reseller ledger.
const resellerCommissions = () => require('./resellerCommissionService');

/**
 * Release (soft-delete) all live payment_allocations for a single invoice.
 * Used when an invoice turns void or cancelled so its payments become unallocated credits
 * rather than leaving orphaned allocation rows. The payment ledger credits are
 * NOT touched — the client keeps each payment as an unallocated balance credit.
 *
 * Unlike reversePaymentAllocations (which follows a payment), this follows an
 * invoice and only removes rows for that invoice. Payments split across other
 * invoices are unaffected.
 */
async function releaseInvoiceAllocations(invoiceId) {
  logger.info({ invoiceId }, 'Releasing invoice payment allocations (void path)');
  await db.query(
    'UPDATE payment_allocations SET deleted_at = NOW() WHERE invoice_id = ? AND deleted_at IS NULL',
    [invoiceId],
  );
}

/**
 * Reverse a payment's allocations when the payment is deleted: soft-delete its
 * payment_allocations rows and re-derive the paid status of every invoice it
 * touched, so an invoice is not left flagged 'paid' once its payment is gone.
 */
async function reversePaymentAllocations(paymentId, exec = db.query.bind(db)) {
  const [allocs] = await exec(
    'SELECT DISTINCT invoice_id FROM payment_allocations WHERE payment_id = ? AND deleted_at IS NULL',
    [paymentId],
  );
  if (!allocs.length) return;
  await exec('UPDATE payment_allocations SET deleted_at = NOW() WHERE payment_id = ? AND deleted_at IS NULL', [paymentId]);
  await refreshAllThenSync(exec, allocs.map((a) => a.invoice_id));
}

/** Recompute each invoice's paid status, then sync the commissions of those that changed. */
async function refreshAllThenSync(exec, invoiceIds) {
  const changed = [];
  for (const invoiceId of invoiceIds) {
    if (invoiceId && await refreshInvoicePaidStatus(invoiceId, exec, { syncCommission: false })) changed.push(invoiceId);
  }
  await syncCommissionsAfterRefresh(exec, changed);
}

/**
 * Restore a payment's allocations when the payment is restored: revive its
 * soft-deleted payment_allocations and re-derive the paid status of every
 * invoice it touched (inverse of reversePaymentAllocations).
 */
async function restorePaymentAllocations(paymentId, exec = db.query.bind(db)) {
  const [allocs] = await exec(
    'SELECT DISTINCT invoice_id FROM payment_allocations WHERE payment_id = ? AND deleted_at IS NOT NULL',
    [paymentId],
  );
  if (!allocs.length) return;
  await exec('UPDATE payment_allocations SET deleted_at = NULL WHERE payment_id = ? AND deleted_at IS NOT NULL', [paymentId]);
  await refreshAllThenSync(exec, allocs.map((a) => a.invoice_id));
}

/**
 * Void a single invoice by ID.
 *
 * Business rules (single source of truth — called by both the single PATCH/PUT
 * endpoint and the bulk void endpoint):
 *   - Refuses (422 INVOICE_STAMPED) while a live CFDI exists — use the SAT
 *     cancellation flow instead.
 *   - Refuses (422 INVOICE_HAS_PAYMENTS) while payments are allocated — the
 *     operator must deallocate first (POST /payments/:id/unapply), which turns
 *     each payment into unallocated client credit ready to reallocate.
 *   - Refuses (422 INVOICE_CANCELLED) a SAT-cancelled invoice — that terminal
 *     state must not be re-labelled 'void'.
 *   - Idempotent: re-voiding an already-void invoice returns the record unchanged
 *     without touching allocations or the ledger.
 *   - Ledger: removes any prior void-reversal credit for this invoice, then
 *     zeroes the invoice's debit entries so it contributes $0 to the balance.
 *   - Writes an audit-log entry regardless of the starting status.
 *
 * Throws NotFoundError (404) if the invoice does not exist under the given org.
 *
 * @param {number|string} invoiceId
 * @param {number}        orgId
 * @param {number|null}   userId   — for the audit log
 * @returns {Promise<object>}      updated invoice record
 */
async function voidInvoiceById(invoiceId, orgId, userId) {
  // A stamped CFDI is registered at SAT the moment it is timbrado — an internal
  // "void" does NOT withhold it from the tax authority, so it stays fiscally
  // valid (vigente). Voiding is therefore only allowed for an invoice with no
  // live CFDI. A stamped invoice must be CANCELLED at SAT (with a motivo) via
  // cfdiService.cancel, which — once SAT accepts — flows back through
  // cancelInvoiceForSat and lands the invoice in 'cancelled', not 'void'.
  // organization_id is filtered here too (not just in findByIdOrFail below,
  // which runs after this guard): without it, probing another org's invoice id
  // would answer 422 INVOICE_STAMPED instead of 404 — leaking that the foreign
  // invoice exists and is stamped.
  // 'draft' counts too: a draft CFDI (stamp-later conversion whose PAC call
  // failed) could otherwise be stamped AFTER the void, registering a live
  // CFDI at SAT for a void invoice. Delete the draft first, then void.
  // A sandbox CFDI was never registered at SAT, so it does not block (CFD-13).
  const [live] = await db.query(
    `SELECT id, sat_status FROM cfdi_documents
      WHERE invoice_id = ? AND organization_id = ?
        AND (sat_status = 'draft'
             OR (sat_status IN ('vigente', 'cancel_pending') AND NOT (pac_environment <=> 'sandbox')))
      LIMIT 1`,
    [invoiceId, orgId],
  );
  if (live.length > 0) {
    throw new AppError(
      live[0].sat_status === 'draft'
        ? `This invoice has a draft CFDI (#${live[0].id}) awaiting stamping. Discard the draft first, then void.`
        : 'This invoice has a stamped CFDI that is still valid at SAT. Cancel the CFDI at SAT (with a motivo) instead of voiding it.',
      422,
      'INVOICE_STAMPED',
    );
  }

  // Payments must be explicitly deallocated BEFORE a void — deallocating
  // (POST /payments/:id/unapply) turns each payment into unallocated client
  // credit, visible and ready to reallocate. Voiding must never silently strip
  // a payment off an invoice as a side effect. (The SAT-cancel path is the
  // exception: once SAT accepts a cancellation it cannot be refused, so
  // cancelInvoiceForSat releases allocations itself.) Org-scoped via the JOIN
  // so probing a foreign invoice id still falls through to the 404.
  const [liveAllocs] = await db.query(
    `SELECT pa.id FROM payment_allocations pa
       JOIN invoices i ON i.id = pa.invoice_id
      WHERE pa.invoice_id = ? AND i.organization_id = ? AND pa.deleted_at IS NULL
      LIMIT 1`,
    [invoiceId, orgId],
  );
  if (liveAllocs.length > 0) {
    throw new AppError(
      'This invoice has payment(s) allocated to it. Deallocate the payment(s) first (each becomes unallocated client credit, ready to reallocate), then void the invoice.',
      422,
      'INVOICE_HAS_PAYMENTS',
    );
  }

  return settleInvoiceTerminal(invoiceId, orgId, userId, {
    status: 'void',
    action: 'void',
    // A SAT-cancelled invoice must stay 'cancelled' — re-labelling it 'void'
    // would erase the record that its CFDI was cancelled at SAT. (This path is
    // reached directly by the PUT/PATCH void dispatch and the bulk endpoint,
    // which bypass the route's beforeUpdate terminal guard.)
    forbidFrom: ['cancelled'],
  });
}

/**
 * Mark an invoice CANCELLED because its CFDI was cancelled at SAT (sat_status
 * became 'cancelado'). Called by cfdiService once SAT accepts the cancellation.
 * Reuses the same financial cleanup as a void — release allocations, zero the
 * ledger — but records the invoice as 'cancelled' (SAT-cancelled) rather than
 * 'void' (internal discard of an unstamped invoice). Both statuses are already
 * excluded from receivables and every tax/financial report.
 *
 * @param {number|string} invoiceId
 * @param {number}        orgId
 * @param {number|null}   userId   — usually null (system-triggered by the PAC ack)
 * @returns {Promise<object>}      updated invoice record
 */
async function cancelInvoiceForSat(invoiceId, orgId, userId = null) {
  return settleInvoiceTerminal(invoiceId, orgId, userId, { status: 'cancelled', action: 'cancel_cfdi' });
}

/**
 * Shared terminal-settlement for an invoice: set its status to the given
 * terminal value ('void' or 'cancelled') and, the first time it enters a
 * terminal state, release any allocations (paid invoices become unallocated
 * client credit) and zero its balance-ledger entries so it stops contributing
 * to the client's balance. Idempotent: re-settling an already-terminal invoice
 * only re-stamps the status and audit log, never double-releases money.
 * `forbidFrom` lists starting statuses the transition must refuse (422).
 */
async function settleInvoiceTerminal(invoiceId, orgId, userId, { status, action, forbidFrom = [] }) {
  const existing = await Invoice.findByIdOrFail(invoiceId, orgId);
  if (forbidFrom.includes(existing.status)) {
    throw new AppError(
      'This invoice was cancelled at SAT — it is fiscally terminal and cannot be voided.',
      422, 'INVOICE_CANCELLED',
    );
  }
  const record = await Invoice.update(invoiceId, { status }, orgId);

  const wasTerminal = existing.status === 'void' || existing.status === 'cancelled';
  let released = [];
  if (!wasTerminal) {
    // Release the allocations that pointed to this invoice so each payment
    // becomes an unallocated credit on the client. Not only for 'paid': a
    // partly paid invoice is still 'issued', and SAT cancelling it cannot be
    // refused, so leaving its allocations on a cancelled row would drop that
    // money from the balance altogether.
    const [liveAllocs] = await db.query(
      'SELECT payment_id, amount FROM payment_allocations WHERE invoice_id = ? AND deleted_at IS NULL',
      [existing.id],
    );
    released = Array.isArray(liveAllocs) ? liveAllocs : [];
    if (released.length > 0) await releaseInvoiceAllocations(existing.id);
    // Credit notes applied to it become standing credit again (BIL-14).
    await require('./creditNoteApplicationService').releaseForInvoice(db.query.bind(db), existing.id);

    // Remove any earlier reversal credit for this invoice…
    await db.query(
      `DELETE FROM client_balance_ledger
        WHERE reference_type = 'invoice' AND reference_id = ? AND client_id = ? AND entry_type = 'credit'`,
      [existing.id, existing.client_id],
    );
    // …then zero the invoice's remaining (debit) ledger entries so the settled
    // invoice shows as $0 and stops contributing to the balance.
    await db.query(
      `UPDATE client_balance_ledger
          SET amount = 0, debit = 0, credit = 0
        WHERE reference_type = 'invoice' AND reference_id = ? AND client_id = ?`,
      [existing.id, existing.client_id],
    );
  }

  // A voided or SAT-cancelled invoice is not paid: a reseller commission
  // standing on it is reversed. The statements above are not one transaction,
  // so the sync runs in one of its own, after the status change, whatever
  // status `existing` showed: that read took no lock, and an allocation that
  // paid the invoice (and earned its commission) between it and the UPDATE is
  // released above all the same. The sync is idempotent and posts nothing
  // when no commission stands. A failure is logged (the void is already done);
  // re-settling the invoice runs the sync again.
  await resellerCommissions().syncResellerCommissionBestEffort(existing.id, orgId);

  await auditLog.log({
    userId: userId ?? null,
    organizationId: orgId,
    action,
    tableName: 'invoices',
    recordId: record.id,
    oldValues: existing,
    newValues: released.length > 0
      ? {
        status,
        released_allocations: released.map((a) => ({ payment_id: a.payment_id, amount: String(a.amount) })),
      }
      : { status },
  });

  return record;
}

module.exports = {
  generateBillingPeriod, generateInvoice, createOneOffInvoice, calculateProration,
  recordPaymentCredit, reversePaymentCredit,
  reversePaymentAllocations, restorePaymentAllocations, refreshInvoicePaidStatus, refreshAllThenSync,
  applyLineItemToTotals, applyQuoteLineItemToTotals,
  serviceStartDate, resolveFullPlan, addonLineForPeriod, CONTRACT_CYCLE_MONTHS,
  applyCreditNoteLineItemToTotals,
  releaseInvoiceAllocations, invoiceTaxFraction, resolveTaxContext, assertTaxCoherent,
  normalizePostalCode, postalSpecMatch, resolveRegionRate,
  voidInvoiceById, cancelInvoiceForSat,
  isContractInTrial, calculateOverageCharges,
  nextInvoiceNumber, nextQuoteNumber, nextCreditNoteNumber,
};
