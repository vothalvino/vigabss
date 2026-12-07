'use strict';
// =============================================================================
// VigaBSS 5.0 — referrals through a personal link
// =============================================================================
// Off unless the organization turns it on (setting referrals_enabled). When
// on, a client has a personal link in the portal. The form behind the link
// makes a lead marked with that client; converting the lead copies the mark to
// the new client. The first time an invoice of that new client is paid, the
// referrer gets a credit: an issued credit note for referral_reward_amount,
// tax included. One reward per new client, ever (referral_rewards).
// =============================================================================
const crypto = require('crypto');
const db = require('../config/database');
const money = require('../utils/money');
const { businessToday } = require('../utils/businessDate');
const { ORG_SETTING_DEFS } = require('./settingsCatalog');
const { NotFoundError, ValidationError, AppError } = require('../utils/errors');
const logger = require('../utils/logger').child({ service: 'referrals' });

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_PATTERN = /^[A-Z2-9]{10}$/;
const DAILY_LEADS_PER_REFERRER = 10;

const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : []);
const headerOf = (result) => (Array.isArray(result) ? result[0] : result) || {};

/** { enabled, amount } for an organization. */
async function settings(orgId, exec = db.query.bind(db)) {
  const rows = rowsOf(await exec(
    `SELECT setting_key, setting_value FROM organization_settings
      WHERE organization_id <=> ? AND setting_key IN ('referrals_enabled', 'referral_reward_amount')`,
    [orgId ?? null],
  ));
  const stored = Object.fromEntries(rows.map((r) => [r.setting_key, String(r.setting_value)]));
  const read = (key) => (stored[key] !== undefined && ORG_SETTING_DEFS[key].validate(stored[key]) === null
    ? stored[key] : ORG_SETTING_DEFS[key].default);
  return { enabled: read('referrals_enabled') === 'true', amount: money.round(read('referral_reward_amount')) };
}

function newCode() {
  const bytes = crypto.randomBytes(10);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** The client's code, made the first time it is asked for. */
async function codeFor(orgId, clientId) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const [rows] = await db.query(
      'SELECT referral_code FROM clients WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL',
      [clientId, orgId ?? null],
    );
    if (!rows[0]) throw new NotFoundError('Client');
    if (rows[0].referral_code) return rows[0].referral_code;
    try {
      await db.query(
        'UPDATE clients SET referral_code = ? WHERE id = ? AND organization_id <=> ? AND referral_code IS NULL',
        [newCode(), clientId, orgId ?? null],
      );
    } catch (err) {
      // Another client already has that code: draw again.
      if (err.code !== 'ER_DUP_ENTRY') throw err;
    }
  }
  throw new AppError('Could not make a referral code', 500, 'REFERRAL_CODE');
}

/** What the portal shows a client: nothing but { enabled: false } while off. */
async function portalInfo(orgId, clientId) {
  const config = await settings(orgId);
  if (!config.enabled) return { enabled: false };
  const code = await codeFor(orgId, clientId);
  const [[leads]] = await db.query(
    'SELECT COUNT(*) AS total FROM leads WHERE referred_by_client_id = ? AND organization_id <=> ? AND deleted_at IS NULL',
    [clientId, orgId ?? null],
  );
  const [[rewards]] = await db.query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(amount), 0) AS amount FROM referral_rewards
      WHERE referrer_client_id = ? AND organization_id <=> ? AND credit_note_id IS NOT NULL`,
    [clientId, orgId ?? null],
  );
  return {
    enabled: true, code, reward_amount: config.amount,
    referred: Number(leads.total), rewarded: Number(rewards.total), earned: money.round(rewards.amount),
  };
}

/** The referrer behind a code, only while their organization has referrals on. */
async function referrerByCode(code) {
  if (!CODE_PATTERN.test(String(code || ''))) throw new NotFoundError('Referral link');
  const [rows] = await db.query(
    `/* org-scoped by: the code is the secret; the organization is read from the client it names */
     SELECT c.id, c.organization_id, c.name, c.email, c.phone, o.name AS organization_name
       FROM clients c
       LEFT JOIN organizations o ON o.id = c.organization_id AND o.deleted_at IS NULL
      WHERE c.referral_code = ? AND c.deleted_at IS NULL`,
    [code],
  );
  const referrer = rows[0];
  if (!referrer) throw new NotFoundError('Referral link');
  const config = await settings(referrer.organization_id);
  // A link of an organization that turned referrals off answers like an unknown one.
  if (!config.enabled) throw new NotFoundError('Referral link');
  return referrer;
}

const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || '';

/** What the public form shows: who invites, and into which company. */
async function publicInfo(code) {
  const referrer = await referrerByCode(code);
  return { referrer: firstName(referrer.name), organization: referrer.organization_name || null };
}

const clean = (value, max) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};
const sameContact = (a, b) => Boolean(a) && Boolean(b) && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const digits = (v) => String(v || '').replace(/\D/g, '');

/** The form behind the link: makes a lead marked with the referrer. */
async function submitLead(code, body) {
  const referrer = await referrerByCode(code);
  const lead = {
    name: clean(body.name, 200), phone: clean(body.phone, 30), email: clean(body.email, 255),
    address: clean(body.address, 500), city: clean(body.city, 100),
  };
  if (!lead.name) throw new ValidationError('Name is required', [{ field: 'name', message: 'Required' }]);
  if (!lead.phone && !lead.email) {
    throw new ValidationError('A phone or an email is required', [{ field: 'phone', message: 'Required' }]);
  }
  if (lead.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) {
    throw new ValidationError('Email is not valid', [{ field: 'email', message: 'Invalid' }]);
  }
  // Referring oneself earns nothing.
  if (sameContact(lead.email, referrer.email) || (digits(lead.phone).length >= 7 && digits(lead.phone) === digits(referrer.phone))) {
    throw new ValidationError('You cannot refer yourself');
  }
  const [[today]] = await db.query(
    `SELECT COUNT(*) AS total FROM leads
      WHERE referred_by_client_id = ? AND organization_id <=> ? AND deleted_at IS NULL
        AND created_at >= DATE_SUB(NOW(), INTERVAL 1 DAY)`,
    [referrer.id, referrer.organization_id ?? null],
  );
  if (Number(today.total) >= DAILY_LEADS_PER_REFERRER) {
    throw new AppError('This link has been used too many times today. Try again tomorrow.', 429, 'REFERRAL_LIMIT');
  }
  await db.query(
    `INSERT INTO leads (organization_id, name, phone, email, address, city, source, status, referred_by_client_id, notes)
     VALUES (?, ?, ?, ?, ?, ?, 'referral', 'new', ?, ?)`,
    [referrer.organization_id ?? null, lead.name, lead.phone, lead.email, lead.address, lead.city, referrer.id,
      ('Referred by client #' + referrer.id + ' ' + referrer.name).slice(0, 500)],
  );
  return { received: true };
}

/**
 * Called whenever an invoice's paid status is settled, on the caller's
 * transaction. Gives the reward when the invoice is paid, its client came
 * through a referral, referrals are on, and that client has not earned one
 * before. Never throws: a payment must not fail because of a reward.
 */
async function rewardForInvoice(exec, invoiceId, orgId) {
  try {
    const invoices = rowsOf(await exec(
      `SELECT i.id, i.client_id, i.organization_id, i.currency, c.name AS client_name, c.referred_by_client_id
         FROM invoices i
         JOIN clients c ON c.id = i.client_id AND c.deleted_at IS NULL
        WHERE i.id = ? AND i.organization_id <=> ? AND i.deleted_at IS NULL AND i.status = 'paid' AND i.total > 0`,
      [invoiceId, orgId ?? null],
    ));
    const invoice = invoices[0];
    if (!invoice || !invoice.referred_by_client_id) return null;

    const config = await settings(orgId, exec);
    if (!config.enabled || !(config.amount > 0)) return null;

    const referrers = rowsOf(await exec(
      'SELECT id FROM clients WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL',
      [invoice.referred_by_client_id, orgId ?? null],
    ));
    if (!referrers[0] || Number(referrers[0].id) === Number(invoice.client_id)) return null;
    const referrerId = referrers[0].id;

    // The unique key on the new client is what makes the reward happen once.
    const claim = headerOf(await exec(
      `INSERT IGNORE INTO referral_rewards (organization_id, referrer_client_id, referred_client_id, invoice_id, amount, currency)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [orgId ?? null, referrerId, invoice.client_id, invoice.id, config.amount, invoice.currency || null],
    ));
    if (Number(claim.affectedRows) !== 1) return null;

    // The credit: an issued credit note, the amount being its total with tax.
    const billingService = require('./billingService');
    const creditNoteLedgerService = require('./creditNoteLedgerService');
    const tax = await billingService.resolveTaxContext(exec, { orgId, clientId: referrerId });
    const total = config.amount;
    const subtotal = money.round(total / (1 + Number(tax.rate || 0)));
    const taxAmount = money.sub(total, subtotal);
    const number = 'REF-' + claim.insertId;
    const created = headerOf(await exec(
      `INSERT INTO credit_notes
         (organization_id, client_id, credit_note_number, issue_date, reason,
          subtotal, tax_rate, tax_amount, total, currency, tax_rate_id, notes, status)
       VALUES (?, ?, ?, ?, 'promotional_credit', ?, ?, ?, ?, ?, ?, ?, 'issued')`,
      [orgId ?? null, referrerId, number, businessToday(), subtotal, tax.rate || 0, taxAmount, total,
        invoice.currency || null, tax.taxRateId || null, ('Referral reward: ' + invoice.client_name).slice(0, 500)],
    ));
    await creditNoteLedgerService.syncCreditNoteLedger(exec, {
      id: created.insertId, client_id: referrerId, credit_note_number: number,
      total, currency: invoice.currency || null, status: 'issued',
    }, orgId ?? null);
    await exec('UPDATE referral_rewards SET credit_note_id = ? WHERE id = ? AND organization_id <=> ?', [created.insertId, claim.insertId, orgId ?? null]);
    return { referrer_client_id: referrerId, credit_note_id: created.insertId, amount: total };
  } catch (err) {
    logger.error({ err, invoiceId }, 'Referral reward failed; the payment is unaffected');
    return null;
  }
}

module.exports = { settings, codeFor, portalInfo, publicInfo, submitLead, rewardForInvoice, DAILY_LEADS_PER_REFERRER };
