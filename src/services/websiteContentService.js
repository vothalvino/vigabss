'use strict';

// =============================================================================
// VigaBSS — branches and notices for the operator's own website (migration 058)
// =============================================================================
// Two lists an organization keeps for its public page. They go out in the
// website feed (websiteFeedService); VigaBSS does not show them to anyone
// itself. Every statement names the organization, so a row of another
// organization is never read or changed.
// =============================================================================

const db = require('../config/database');
const { businessToday } = require('../utils/businessDate');
const { ValidationError } = require('../utils/errors');

const LISTS = {
  branches: {
    table: 'organization_branches',
    text: ['name', 'address', 'city', 'state', 'zip_code', 'phone', 'opening_hours', 'map_url'],
    required: ['name'],
    order: 'sort_order ASC, name ASC, id ASC',
    columns: 'id, name, address, city, state, zip_code, phone, opening_hours, map_url, show_on_website, sort_order',
  },
  notices: {
    table: 'organization_notices',
    text: ['title', 'body'],
    dates: ['published_on', 'expires_on'],
    required: ['title', 'published_on'],
    order: 'published_on DESC, id DESC',
    columns: "id, title, body, DATE_FORMAT(published_on, '%Y-%m-%d') AS published_on, DATE_FORMAT(expires_on, '%Y-%m-%d') AS expires_on, show_on_website",
  },
};

function invalid(message) {
  return new ValidationError(message);
}

function listOf(kind) {
  if (!Object.hasOwn(LISTS, kind)) throw invalid('Unknown list');
  return LISTS[kind];
}

function present(row) {
  return { ...row, show_on_website: !!row.show_on_website };
}

/** The values to store, from a request body: text trimmed, empty text as NULL. */
function values(list, body, { partial }) {
  const out = {};
  for (const field of list.text) {
    if (!(field in body)) continue;
    out[field] = String(body[field] ?? '').trim() || null;
  }
  for (const field of list.dates || []) {
    if (!(field in body)) continue;
    out[field] = String(body[field] ?? '').trim() || null;
  }
  if ('show_on_website' in body) out.show_on_website = body.show_on_website ? 1 : 0;
  if ('sort_order' in body && list.table === 'organization_branches') out.sort_order = Number(body.sort_order) || 0;
  for (const field of list.required) {
    if ((!partial || field in out) && !out[field]) throw invalid(`${field} is required`);
  }
  if (out.map_url && !/^https?:\/\/\S+$/i.test(out.map_url)) throw invalid('The map link must be a web address');
  return out;
}

async function list(kind, organizationId) {
  const def = listOf(kind);
  const [rows] = await db.query(
    `SELECT ${def.columns} FROM ${def.table} WHERE organization_id = ? AND deleted_at IS NULL ORDER BY ${def.order}`,
    [organizationId],
  );
  return rows.map(present);
}

async function get(kind, organizationId, id) {
  const def = listOf(kind);
  const [rows] = await db.query(
    `SELECT ${def.columns} FROM ${def.table} WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
    [id, organizationId],
  );
  return rows[0] ? present(rows[0]) : null;
}

async function create(kind, organizationId, body) {
  const def = listOf(kind);
  const row = values(def, body, { partial: false });
  if (row.expires_on && row.expires_on < row.published_on) throw invalid('The last day shown comes before the first');
  const fields = Object.keys(row);
  const [result] = await db.query(
    `INSERT INTO ${def.table} (organization_id, ${fields.join(', ')}) VALUES (?, ${fields.map(() => '?').join(', ')})`,
    [organizationId, ...fields.map(f => row[f])],
  );
  return get(kind, organizationId, result.insertId);
}

async function update(kind, organizationId, id, body) {
  const def = listOf(kind);
  const current = await get(kind, organizationId, id);
  if (!current) return null;
  const row = values(def, body, { partial: true });
  const published = row.published_on ?? current.published_on;
  const expires = 'expires_on' in row ? row.expires_on : current.expires_on;
  if (expires && published && expires < published) throw invalid('The last day shown comes before the first');
  const fields = Object.keys(row);
  if (fields.length) {
    await db.query(
      `UPDATE ${def.table} SET ${fields.map(f => `${f} = ?`).join(', ')} WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
      [...fields.map(f => row[f]), id, organizationId],
    );
  }
  return get(kind, organizationId, id);
}

async function remove(kind, organizationId, id) {
  const def = listOf(kind);
  const [result] = await db.query(
    `UPDATE ${def.table} SET deleted_at = NOW() WHERE id = ? AND organization_id = ? AND deleted_at IS NULL`,
    [id, organizationId],
  );
  return result.affectedRows > 0;
}

/** What the website feed carries: branches marked for it, and notices in force today. */
async function forFeed(organizationId) {
  const today = businessToday();
  const [branches] = await db.query(
    `SELECT name, address, city, state, zip_code, phone, opening_hours, map_url
       FROM organization_branches
      WHERE organization_id = ? AND show_on_website = 1 AND deleted_at IS NULL
      ORDER BY sort_order ASC, name ASC, id ASC`,
    [organizationId],
  );
  const [notices] = await db.query(
    `SELECT title, body, DATE_FORMAT(published_on, '%Y-%m-%d') AS published_on,
            DATE_FORMAT(expires_on, '%Y-%m-%d') AS expires_on
       FROM organization_notices
      WHERE organization_id = ? AND show_on_website = 1 AND deleted_at IS NULL
        AND published_on <= ? AND (expires_on IS NULL OR expires_on >= ?)
      ORDER BY published_on DESC, id DESC
      LIMIT 50`,
    [organizationId, today, today],
  );
  return {
    branches: branches.map(b => ({ ...b, map_url: /^https?:\/\/\S+$/i.test(b.map_url || '') ? b.map_url : null })),
    notices,
  };
}

module.exports = { list, get, create, update, remove, forFeed };
