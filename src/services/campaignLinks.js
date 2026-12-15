// =============================================================================
// VigaBSS 5.0 — how a win-back campaign and the bulk messages it sent point
// at each other
// =============================================================================
// Sending a win-back campaign creates a communication campaign that carries
// the messages (communication_campaigns.winback_campaign_id). The two lists
// say so:
//
//   win-back campaign      → `delivery_campaign_id`: its newest message
//                            campaign; `delivery_sent` / `delivery_delivered`:
//                            the counts over all of its message campaigns.
//   communication campaign → `winback_campaign_name`: the win-back campaign it
//                            was sent for, for someone who may see those.
//
// Every lookup stays inside the organization of the rows it is given.
// =============================================================================

const db = require('../config/database');

const marks = (ids) => ids.map(() => '?').join(', ');
const idsOf = (rows, field) => [...new Set(rows.map((r) => r && r[field]).filter((id) => Number.isInteger(id)))];
const rowsOf = (result) => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : []);

async function addWinbackDelivery(rows, orgId) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const ids = idsOf(rows, 'id');
  const sums = ids.length === 0 ? [] : rowsOf(await db.query(
    `SELECT winback_campaign_id, MAX(id) AS campaign_id,
            COALESCE(SUM(sent_count), 0) AS sent, COALESCE(SUM(delivered_count), 0) AS delivered
       FROM communication_campaigns
      WHERE organization_id <=> ? AND deleted_at IS NULL AND winback_campaign_id IN (${marks(ids)})
      GROUP BY winback_campaign_id`,
    [orgId, ...ids],
  ));
  const byWinback = new Map(sums.map((s) => [s.winback_campaign_id, s]));
  for (const row of rows) {
    const sum = byWinback.get(row.id);
    row.delivery_campaign_id = sum ? sum.campaign_id : null;
    row.delivery_sent = sum ? Number(sum.sent) : 0;
    row.delivery_delivered = sum ? Number(sum.delivered) : 0;
  }
  return rows;
}

async function addWinbackNames(rows, orgId) {
  if (!Array.isArray(rows) || rows.length === 0) return rows;
  const ids = idsOf(rows, 'winback_campaign_id');
  const found = ids.length === 0 ? [] : rowsOf(await db.query(
    `/* includes deleted rows: a sent campaign keeps naming its win-back campaign after that is removed */
     SELECT id, name FROM winback_campaigns WHERE organization_id <=> ? AND id IN (${marks(ids)})`,
    [orgId, ...ids],
  ));
  const names = new Map(found.map((w) => [w.id, w.name]));
  for (const row of rows) row.winback_campaign_name = names.get(row.winback_campaign_id) ?? null;
  return rows;
}

module.exports = { addWinbackDelivery, addWinbackNames };
