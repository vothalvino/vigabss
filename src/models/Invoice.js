// =============================================================================
// VigaBSS 5.0 — Invoice Model
// =============================================================================

const BaseModel = require('./BaseModel');
const { requireOrgId } = require('../utils/requireOrgId');

class Invoice extends BaseModel {
  static get tableName() { return 'invoices'; }

  static get businessDateColumns() { return ['issue_date']; }

  // The list's ?date_from=&date_to= range: when it was issued.
  static get dateFilter() { return { column: 'issue_date', kind: 'date' }; }

  static get fillable() {
    return [
      'organization_id', 'client_id', 'contract_id', 'invoice_number',
      'subtotal', 'tax_amount', 'total', 'currency', 'tax_rate',
      'tax_rate_id', 'due_date', 'paid_at', 'status', 'notes', 'apply_client_credit',
    ];
  }

  static get hasOrgScope() { return true; }

  static get softDelete() { return true; }

  // Scoped through the parent invoice's organization_id (invoice_items has no
  // org column of its own).
  static async getItems(invoiceId, orgId) {
    requireOrgId(orgId, 'Invoice.getItems');
    const db = require('../config/database');
    const [rows] = await db.query(
      // tax_rate is the line's effective rate as a fraction (0.1600 = 16%): its
      // own tax_rate_id, else the invoice's rate (FE-19).
      `SELECT ii.*, COALESCE(tr.rate, i.tax_rate) AS tax_rate,
              TRIM(CONCAT(du.first_name, ' ', du.last_name)) AS discount_by_name
         FROM invoice_items ii
         JOIN invoices i ON i.id = ii.invoice_id
         LEFT JOIN users du ON du.id = ii.discount_by
         LEFT JOIN tax_rates tr ON tr.id = ii.tax_rate_id
        WHERE ii.invoice_id = ? AND i.organization_id <=> ? AND i.deleted_at IS NULL
          AND ii.deleted_at IS NULL
        ORDER BY ii.id`,
      [invoiceId, orgId],
    );
    return rows;
  }

  // Allocations applied to this invoice, with the paying payment's method and
  // date, scoped through the parent invoice's organization_id.
  static async getAppliedPayments(invoiceId, orgId) {
    requireOrgId(orgId, 'Invoice.getAppliedPayments');
    const db = require('../config/database');
    const [rows] = await db.query(
      `SELECT pa.*, p.amount AS payment_amount, p.payment_method, p.payment_date
         FROM payment_allocations pa
         JOIN invoices i ON i.id = pa.invoice_id
         JOIN payments p ON p.id = pa.payment_id
        WHERE pa.invoice_id = ? AND i.organization_id <=> ? AND i.deleted_at IS NULL
          AND pa.deleted_at IS NULL`,
      [invoiceId, orgId],
    );
    return rows;
  }

  /**
   * @param {object} data
   * @param {(sql: string, params: unknown[]) => Promise<[unknown, unknown]>} [exec]
   *   Optional bound query function (e.g. `conn.execute.bind(conn)`) so the
   *   caller can run this on a transaction connection — used by
   *   POST /invoices/:id/items when the line is inventory-linked and must be
   *   atomic with a stock drawdown. Defaults to the pool.
   */
  static async addItem(data, exec = null) {
    const db = require('../config/database');
    const run = exec || db.query.bind(db);
    const [result] = await run(
      `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount, tax_rate_id, inventory_item_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [data.invoice_id, data.description, data.quantity, data.unit_price, data.amount, data.tax_rate_id || null, data.inventory_item_id || null],
    );
    const [rows] = await run('SELECT * FROM invoice_items WHERE id = ?', [result.insertId]);
    return rows[0];
  }
}

module.exports = Invoice;
