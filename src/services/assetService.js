// =============================================================================
// VigaBSS 5.0 — Asset Service — §14
// =============================================================================

const QRCode = require('qrcode');
const db = require('../config/database');
const { inPlaceholders } = require('../utils/sqlBuild');
const { monthsBetween } = require('../utils/calendarDate');
const { sqlBusinessToday } = require('../utils/businessDate');
const { orgScopeFilter } = require('./organizationFanOut');

/** The code printed on an asset's label: its own barcode, or one made from its id. */
function labelCode(asset) {
  return asset.barcode || `AST-${String(asset.id).padStart(8, '0')}`;
}

/**
 * The label for an asset: the code and a QR image of it (SVG text), which a
 * phone camera or a 2D scanner reads back for POST /assets/scan.
 */
async function generateBarcode(asset) {
  const payload = labelCode(asset);
  return {
    asset_id: asset.id,
    barcode_payload: payload,
    format: 'qr',
    svg: await QRCode.toString(payload, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
  };
}

/**
 * Calculate straight-line depreciation for an asset.
 * Returns book value, accumulated depreciation, and monthly rate.
 */
function calculateDepreciation(asset) {
  const cost = parseFloat(asset.purchase_cost || 0);
  const salvage = parseFloat(asset.salvage_value || 0);
  const lifeMonths = parseInt(asset.useful_life_months || 60, 10);

  if (!asset.purchase_date || cost <= 0 || lifeMonths <= 0) {
    return { method: asset.depreciation_method, book_value: cost, accumulated: 0, monthly_rate: 0, months_elapsed: 0 };
  }

  const purchaseDate = new Date(asset.purchase_date);
  const now = new Date();
  const monthsElapsed = Math.max(
    0,
    monthsBetween(purchaseDate, now),
  );

  if (asset.depreciation_method === 'straight_line') {
    const monthlyRate = lifeMonths > 0 ? (cost - salvage) / lifeMonths : 0;
    const accumulated = Math.min(monthlyRate * monthsElapsed, cost - salvage);
    const bookValue = Math.max(salvage, cost - accumulated);
    return {
      method: 'straight_line',
      purchase_cost: cost,
      salvage_value: salvage,
      useful_life_months: lifeMonths,
      months_elapsed: monthsElapsed,
      monthly_rate: parseFloat(monthlyRate.toFixed(4)),
      accumulated_depreciation: parseFloat(accumulated.toFixed(2)),
      book_value: parseFloat(bookValue.toFixed(2)),
    };
  }

  if (asset.depreciation_method === 'declining_balance') {
    const rate = lifeMonths > 0 ? (2 / lifeMonths) : 0;
    let bookValue = cost;
    let accumulated = 0;
    for (let m = 0; m < Math.min(monthsElapsed, lifeMonths); m++) {
      const monthly = bookValue * (rate / 12);
      bookValue = Math.max(salvage, bookValue - monthly);
      accumulated = cost - bookValue;
    }
    return {
      method: 'declining_balance',
      purchase_cost: cost,
      salvage_value: salvage,
      useful_life_months: lifeMonths,
      months_elapsed: monthsElapsed,
      accumulated_depreciation: parseFloat(accumulated.toFixed(2)),
      book_value: parseFloat(bookValue.toFixed(2)),
    };
  }

  return { method: 'none', book_value: cost, accumulated_depreciation: 0, months_elapsed: monthsElapsed };
}

/**
 * Find assets below their reorder level (via inventory_items.reorder_level).
 */
async function getLowStockItems(orgId) {
  const scope = orgScopeFilter('i.organization_id', orgId);
  const [rows] = await db.query(
    `SELECT i.id AS item_id, i.name, i.sku, i.reorder_level,
            COALESCE(SUM(s.quantity), 0) AS total_stock
     FROM inventory_items i
     LEFT JOIN inventory_stock s ON s.item_id = i.id
     WHERE i.deleted_at IS NULL
       ${scope.sql}
       AND i.reorder_level > 0
     GROUP BY i.id, i.name, i.sku, i.reorder_level
     HAVING total_stock < i.reorder_level
     ORDER BY (i.reorder_level - total_stock) DESC`,
    scope.params,
  );
  return rows;
}

/**
 * Find the asset a scanned or typed code belongs to: its barcode, its asset
 * tag, its serial number, or the code a printed label carries when the asset
 * has no barcode of its own (AST- and the id). A stored barcode wins.
 */
async function findByBarcode(orgId, barcode) {
  const code = String(barcode).trim();
  const made = /^AST-(\d{1,10})$/i.exec(code);
  const [rows] = await db.query(
    `SELECT * FROM assets
     WHERE organization_id <=> ?
       AND deleted_at IS NULL
       AND (barcode = ? OR asset_tag = ? OR serial_number = ? OR (barcode IS NULL AND id = ?))
     ORDER BY (barcode <=> ?) DESC, (asset_tag <=> ?) DESC, id ASC
     LIMIT 1`,
    [orgId, code, code, code, made ? Number(made[1]) : 0, code, code],
  );
  return rows[0] || null;
}

/**
 * The asset list narrowed by text (name, tag, serial, barcode, model), by
 * category and status, and by the client who holds the asset now. Any of them
 * may be left out.
 */
async function search(orgId, { term, category, status, heldByClientId, inventoryItemId, page, limit }) {
  const conditions = [];
  const params = [orgId];
  if (term) {
    const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
    conditions.push('AND (a.name LIKE ? OR a.asset_tag LIKE ? OR a.serial_number LIKE ? OR a.barcode LIKE ? OR a.model LIKE ?)');
    params.push(like, like, like, like, like);
  }
  if (category) { conditions.push('AND a.category = ?'); params.push(category); }
  if (status) { conditions.push('AND a.lifecycle_status = ?'); params.push(status); }
  if (inventoryItemId) { conditions.push('AND a.inventory_item_id = ?'); params.push(inventoryItemId); }
  if (heldByClientId) {
    conditions.push(`AND EXISTS (SELECT 1 FROM asset_assignments aa
      WHERE aa.asset_id = a.id AND aa.organization_id <=> a.organization_id AND aa.returned_at IS NULL AND aa.client_id = ?)`);
    params.push(heldByClientId);
  }
  const match = conditions.join(' ');
  const [rows] = await db.query(
    `SELECT a.* FROM assets a WHERE a.organization_id <=> ? AND a.deleted_at IS NULL ${match}
     ORDER BY a.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params,
  );
  const [[{ total }]] = await db.query(
    `SELECT COUNT(*) AS total FROM assets a WHERE a.organization_id <=> ? AND a.deleted_at IS NULL ${match}`, params,
  );
  return { rows, total };
}

/**
 * Add to each asset who holds it now: held_by_client_id/name,
 * held_by_device_id/name and held_since, all null for an asset nobody holds.
 * The names are read inside the asset's organization only.
 */
async function addItemNames(assets, orgId) {
  const itemIds = [...new Set(assets.map((asset) => asset.inventory_item_id).filter((id) => Number.isInteger(id)))];
  const names = new Map();
  if (itemIds.length > 0) {
    const [items] = await db.query(
      `/* includes deleted rows: an asset keeps naming its inventory item after the item is removed */
       SELECT id, name FROM inventory_items WHERE organization_id <=> ? AND id IN (${inPlaceholders(itemIds)})`,
      [orgId, ...itemIds],
    );
    for (const item of Array.isArray(items) ? items : []) names.set(item.id, item.name);
  }
  for (const asset of assets) asset.inventory_item_name = names.get(asset.inventory_item_id) ?? null;
}

/** Also adds inventory_item_name: the inventory item the asset is one of. */
async function addHolders(assets, orgId) {
  if (!Array.isArray(assets) || assets.length === 0) return assets;
  await addItemNames(assets, orgId);
  const ids = assets.map((asset) => asset.id);
  const [rows] = await db.query(
    `/* includes deleted rows: an asset still out with an archived client or device must show who has it */
     SELECT aa.asset_id, aa.client_id, aa.device_id, aa.assigned_at, c.name AS client_name, d.name AS device_name
     FROM asset_assignments aa
     LEFT JOIN clients c ON c.id = aa.client_id AND c.organization_id <=> aa.organization_id
     LEFT JOIN devices d ON d.id = aa.device_id AND d.organization_id <=> aa.organization_id
     WHERE aa.organization_id <=> ? AND aa.returned_at IS NULL AND aa.asset_id IN (${inPlaceholders(ids)})
     ORDER BY aa.assigned_at ASC, aa.id ASC`,
    [orgId, ...ids],
  );
  // Later rows win: the newest open assignment is the holder.
  const holders = new Map((rows || []).map((row) => [row.asset_id, row]));
  for (const asset of assets) {
    const holder = holders.get(asset.id);
    asset.held_by_client_id = holder?.client_id ?? null;
    asset.held_by_client_name = holder?.client_name ?? null;
    asset.held_by_device_id = holder?.device_id ?? null;
    asset.held_by_device_name = holder?.device_name ?? null;
    asset.held_since = holder?.assigned_at ?? null;
  }
  return assets;
}

/**
 * Get aggregate asset stats for an org.
 */
async function getStats(orgId) {
  const [rows] = await db.query(
    `SELECT
       COUNT(*) AS total,
       SUM(lifecycle_status = 'in_stock') AS in_stock,
       SUM(lifecycle_status = 'assigned') AS assigned,
       SUM(lifecycle_status = 'deployed') AS deployed,
       SUM(lifecycle_status = 'maintenance') AS maintenance,
       SUM(lifecycle_status = 'rma') AS rma,
       SUM(lifecycle_status = 'disposed') AS disposed,
       SUM(warranty_expires_at IS NOT NULL AND warranty_expires_at < ${sqlBusinessToday()}) AS warranty_expired,
       SUM(warranty_expires_at IS NOT NULL AND warranty_expires_at BETWEEN ${sqlBusinessToday()} AND DATE_ADD(${sqlBusinessToday()}, INTERVAL 30 DAY)) AS warranty_expiring_soon
     FROM assets
     WHERE deleted_at IS NULL
       AND (? IS NULL OR organization_id = ?)`,
    [orgId, orgId],
  );
  return rows[0];
}

module.exports = { generateBarcode, labelCode, calculateDepreciation, getLowStockItems, findByBarcode, search, addHolders, getStats };
