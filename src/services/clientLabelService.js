'use strict';
// =============================================================================
// VigaBSS 5.0 — labels for clients
// =============================================================================
// An organization makes up its own labels and puts any number on a client.
// Every statement names organization_id, so a label or a client of another
// organization is simply not found.
// =============================================================================
const db = require('../config/database');
const { NotFoundError, ValidationError, ConflictError } = require('../utils/errors');

const MAX_LABELS = 200;

/** The organization's labels, each with how many clients carry it. */
async function list(orgId) {
  const [rows] = await db.query(
    `SELECT l.id, l.name, l.color,
            (SELECT COUNT(*) FROM client_label_assignments a
               JOIN clients c ON c.id = a.client_id AND c.deleted_at IS NULL
              WHERE a.label_id = l.id AND a.organization_id <=> l.organization_id) AS clients
       FROM client_labels l
      WHERE l.organization_id <=> ?
      ORDER BY l.name`,
    [orgId ?? null],
  );
  return rows;
}

async function get(orgId, id) {
  const [rows] = await db.query(
    'SELECT id, name, color FROM client_labels WHERE id = ? AND organization_id <=> ?',
    [id, orgId ?? null],
  );
  if (!rows[0]) throw new NotFoundError('Client label');
  return rows[0];
}

const duplicate = (err) => err && (err.code === 'ER_DUP_ENTRY' || err.errno === 1062);

async function create(orgId, { name, color }) {
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM client_labels WHERE organization_id <=> ?', [orgId ?? null]);
  if (total >= MAX_LABELS) throw new ValidationError(`An organization can have at most ${MAX_LABELS} client labels`);
  try {
    const [res] = await db.query(
      'INSERT INTO client_labels (organization_id, name, color) VALUES (?, ?, ?)',
      [orgId ?? null, String(name).trim(), color || '#64748b'],
    );
    return get(orgId, res.insertId);
  } catch (err) {
    if (duplicate(err)) throw new ConflictError('A label with this name already exists');
    throw err;
  }
}

async function update(orgId, id, { name, color }) {
  const current = await get(orgId, id);
  try {
    await db.query(
      'UPDATE client_labels SET name = ?, color = ? WHERE id = ? AND organization_id <=> ?',
      [name === undefined ? current.name : String(name).trim(), color || current.color, id, orgId ?? null],
    );
  } catch (err) {
    if (duplicate(err)) throw new ConflictError('A label with this name already exists');
    throw err;
  }
  return get(orgId, id);
}

/** Deleting a label takes it off every client that carried it (FK cascade). */
async function remove(orgId, id) {
  await get(orgId, id);
  await db.query('DELETE FROM client_labels WHERE id = ? AND organization_id <=> ?', [id, orgId ?? null]);
}

/** The labels of some clients: Map(clientId -> [{ id, name, color }]). */
async function forClients(orgId, clientIds) {
  const ids = [...new Set(clientIds.map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0);
  const map = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return map;
  const [rows] = await db.query(
    `SELECT a.client_id, l.id, l.name, l.color
       FROM client_label_assignments a
       JOIN client_labels l ON l.id = a.label_id AND l.organization_id <=> a.organization_id
      WHERE a.organization_id <=> ? AND a.client_id IN (${ids.map(() => '?').join(', ')})
      ORDER BY l.name`,
    [orgId ?? null, ...ids],
  );
  for (const r of rows) map.get(Number(r.client_id))?.push({ id: r.id, name: r.name, color: r.color });
  return map;
}

/** Replace the labels a client carries with exactly these. */
async function setForClient(orgId, clientId, labelIds) {
  if (!Array.isArray(labelIds)) throw new ValidationError('label_ids must be a list');
  const ids = [...new Set(labelIds.map(Number))];
  if (ids.some((n) => !Number.isSafeInteger(n) || n <= 0) || ids.length > MAX_LABELS) {
    throw new ValidationError('label_ids must be a list of label numbers', [{ field: 'label_ids', message: 'Invalid' }]);
  }
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[client]] = await conn.query(
      'SELECT id FROM clients WHERE id = ? AND organization_id <=> ? AND deleted_at IS NULL FOR UPDATE',
      [clientId, orgId ?? null],
    );
    if (!client) throw new NotFoundError('Client');
    if (ids.length) {
      const [found] = await conn.query(
        `SELECT id FROM client_labels WHERE organization_id <=> ? AND id IN (${ids.map(() => '?').join(', ')})`,
        [orgId ?? null, ...ids],
      );
      if (found.length !== ids.length) {
        throw new ValidationError('label_ids names a label that does not exist in this organization', [{ field: 'label_ids', message: 'Unknown label' }]);
      }
    }
    await conn.query('DELETE FROM client_label_assignments WHERE client_id = ? AND organization_id <=> ?', [clientId, orgId ?? null]);
    for (const labelId of ids) {
      await conn.query(
        'INSERT INTO client_label_assignments (client_id, label_id, organization_id) VALUES (?, ?, ?)',
        [clientId, labelId, orgId ?? null],
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  return (await forClients(orgId, [clientId])).get(Number(clientId)) || [];
}

module.exports = { list, get, create, update, remove, forClients, setForClient, MAX_LABELS };
