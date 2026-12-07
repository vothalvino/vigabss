'use strict';

// =============================================================================
// VigaBSS — read-only feed for the operator's own website (migration 057)
// =============================================================================
// VigaBSS does not publish a website. It holds what the operator's website has
// to show, and this feed lets that website load it instead of having it typed
// twice: the plans marked "Show on the website" with their tariff registration
// numbers, the organization's contact details, its branches, its notices in
// force and its legal links.
//
// The feed address ends in a random key. An organization without a key has no
// feed. The key is not a secret that protects private data — everything in the
// feed is meant for a public page — it only keeps one organization's feed from
// being found by counting. Nothing about clients is ever in it.
// =============================================================================

const crypto = require('crypto');
const db = require('../config/database');
const websiteContent = require('./websiteContentService');

const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const FEED_PATH = '/api/v1/public/site/';

/** Only web addresses leave in the feed; anything else is left out. */
function webAddress(value) {
  const text = String(value || '').trim();
  return /^https?:\/\/\S+$/i.test(text) ? text : null;
}

function text(value) {
  const trimmed = String(value ?? '').trim();
  return trimmed || null;
}

/** The state shown to staff: whether the feed is on, and its address path. */
async function state(organizationId) {
  const [rows] = await db.query(
    'SELECT website_feed_key FROM organizations WHERE id = ? AND deleted_at IS NULL',
    [organizationId],
  );
  if (!rows[0]) return null;
  const key = rows[0].website_feed_key || null;
  return { enabled: !!key, path: key ? `${FEED_PATH}${key}` : null };
}

/** Turn the feed on, or replace its address: the address used before stops working. */
async function createKey(organizationId) {
  const key = crypto.randomBytes(32).toString('base64url');
  const [result] = await db.query(
    'UPDATE organizations SET website_feed_key = ? WHERE id = ? AND deleted_at IS NULL',
    [key, organizationId],
  );
  if (!result.affectedRows) return null;
  return { enabled: true, path: `${FEED_PATH}${key}` };
}

/** Turn the feed off. */
async function removeKey(organizationId) {
  const [result] = await db.query(
    'UPDATE organizations SET website_feed_key = NULL WHERE id = ? AND deleted_at IS NULL',
    [organizationId],
  );
  return result.affectedRows ? { enabled: false, path: null } : null;
}

/**
 * The feed of the organization that owns this key; null when no active
 * organization does.
 */
async function feed(key) {
  if (!KEY_PATTERN.test(String(key || ''))) return null;
  const [orgs] = await db.query(
    `SELECT o.id, o.name, o.locale, o.email, o.phone, o.address, o.city, o.state, o.zip_code,
            o.country, o.currency, o.website, o.online_payment_url, o.map_url,
            omp.profeco_registro, omp.carta_derechos_url, omp.codigo_practicas_url, omp.codigo_etica_url
       FROM organizations o
       LEFT JOIN organization_mx_profiles omp ON omp.organization_id = o.id AND omp.deleted_at IS NULL
      WHERE o.website_feed_key = ? AND o.deleted_at IS NULL AND o.status = 'active'`,
    [key],
  );
  const org = orgs[0];
  if (!org) return null;

  const [plans] = await db.query(
    `SELECT name, description, download_speed_mbps, upload_speed_mbps, data_cap_gb, price, currency,
            billing_cycle, access_technology, service_class, tariff_registration_number
       FROM plans
      WHERE organization_id = ? AND show_on_website = 1 AND status = 'active' AND deleted_at IS NULL
      ORDER BY price ASC, download_speed_mbps ASC, id ASC`,
    [org.id],
  );

  const { branches, notices } = await websiteContent.forFeed(org.id);
  const mx = org.locale === 'MX';
  return {
    organization: {
      name: org.name,
      email: text(org.email),
      phone: text(org.phone),
      address: text(org.address),
      city: text(org.city),
      state: text(org.state),
      zip_code: text(org.zip_code),
      country: text(org.country),
      currency: org.currency,
      website: webAddress(org.website),
      online_payment_url: webAddress(org.online_payment_url),
      map_url: webAddress(org.map_url),
    },
    plans: plans.map(plan => ({
      name: plan.name,
      description: text(plan.description),
      download_speed_mbps: Number(plan.download_speed_mbps),
      upload_speed_mbps: Number(plan.upload_speed_mbps),
      data_cap_gb: plan.data_cap_gb === null || plan.data_cap_gb === undefined ? null : Number(plan.data_cap_gb),
      price: String(plan.price),
      currency: plan.currency,
      billing_cycle: plan.billing_cycle,
      access_technology: plan.access_technology,
      service_class: plan.service_class,
      tariff_registration_number: text(plan.tariff_registration_number),
    })),
    branches,
    notices,
    // The Mexican legal links; an organization of any other country has none.
    legal: mx ? {
      profeco_registro: text(org.profeco_registro),
      carta_derechos_url: webAddress(org.carta_derechos_url),
      codigo_practicas_url: webAddress(org.codigo_practicas_url),
      codigo_etica_url: webAddress(org.codigo_etica_url),
    } : null,
  };
}

module.exports = { state, createKey, removeKey, feed, KEY_PATTERN, FEED_PATH };
