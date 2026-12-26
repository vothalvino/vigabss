// =============================================================================
// VigaBSS 5.0 — review of speed tests typed in by hand (migration 073)
// =============================================================================
// An installation result typed in without the test line lets the service be
// activated, and stays flagged until one reviewer looks at it:
//   approve   the flag clears; who approved and when is kept
//   reject    a work order for a measured test is opened; the flag clears
//             when that work order is completed, or when someone approves the
//             result after all
// =============================================================================

const db = require('../config/database');
const { ForbiddenError, NotFoundError, ValidationError } = require('../utils/errors');

/** The manual results that still need attention, the oldest first. */
async function listOpen(orgId, userId) {
  const [rows] = await db.query(
    `SELECT st.id, st.client_id, st.contract_id, st.work_order_id,
            st.download_mbps, st.upload_mbps, st.latency_ms, st.tested_at,
            st.manual_reason, st.manual_attachment_id, st.manual_entered_by,
            (st.manual_entered_by <=> ?) AS entered_by_me,
            st.review_status, st.reviewed_at, st.review_work_order_id,
            c.name AS client_name,
            NULLIF(TRIM(CONCAT(u.first_name, ' ', u.last_name)), '') AS entered_by_name,
            rwo.status AS review_work_order_status
       FROM speed_tests st
       LEFT JOIN clients c
         ON c.id = st.client_id AND c.organization_id = st.organization_id AND c.deleted_at IS NULL
       LEFT JOIN users u ON u.id = st.manual_entered_by AND u.deleted_at IS NULL
       LEFT JOIN work_orders rwo
         ON rwo.id = st.review_work_order_id AND rwo.organization_id = st.organization_id
        AND rwo.deleted_at IS NULL
      WHERE st.organization_id = ? AND st.deleted_at IS NULL
        AND st.entry_method = 'manual'
        AND (st.review_status = 'pending'
             OR (st.review_status = 'rejected' AND (rwo.id IS NULL OR rwo.status <> 'completed')))
      ORDER BY st.tested_at, st.id
      LIMIT 200`,
    [userId, orgId],
  );
  return rows;
}

async function lockManual(conn, id, orgId) {
  const [rows] = await conn.query(
    `SELECT id, client_id, contract_id, work_order_id, manual_reason, manual_entered_by, review_status
       FROM speed_tests
      WHERE id = ? AND organization_id = ? AND entry_method = 'manual' AND deleted_at IS NULL
      FOR UPDATE`,
    [id, orgId],
  );
  if (!rows[0]) throw new NotFoundError('Speed test');
  return rows[0];
}

async function inTransaction(work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * One approval settles it for everyone. A rejected result may still be
 * approved. The person who typed the result in may not approve it: the review
 * is a second pair of eyes. They may still reject it, which asks for a
 * measured test.
 */
function approve(id, { orgId, userId }) {
  return inTransaction(async (conn) => {
    const row = await lockManual(conn, id, orgId);
    if (row.review_status === 'approved') throw new ValidationError('This speed test was already approved');
    if (row.manual_entered_by && Number(row.manual_entered_by) === Number(userId)) {
      throw new ForbiddenError('You typed in this result, so someone else has to approve it');
    }
    await conn.query(
      `UPDATE speed_tests SET review_status = 'approved', reviewed_by = ?, reviewed_at = NOW()
        WHERE id = ? AND organization_id = ?`,
      [userId, id, orgId],
    );
    return { id: row.id, contract_id: row.contract_id, review_status: 'approved' };
  });
}

/** Not accepted: open a work order for a measured test. */
function reject(id, { orgId, userId }) {
  return inTransaction(async (conn) => {
    const row = await lockManual(conn, id, orgId);
    if (row.review_status !== 'pending') throw new ValidationError('This speed test was already reviewed');
    const [ins] = await conn.query(
      `INSERT INTO work_orders
         (organization_id, client_id, contract_id, title, description, status, priority, work_type, created_by)
       VALUES (?, ?, ?, ?, ?, 'pending', 'high', 'maintenance', ?)`,
      [
        orgId, row.client_id, row.contract_id,
        'Measured speed test',
        `The speed test typed in by hand at the installation was not accepted. Measure the speed at the client's site and record it. Reason given for the manual entry: ${row.manual_reason}`,
        userId,
      ],
    );
    await conn.query(
      `UPDATE speed_tests
          SET review_status = 'rejected', reviewed_by = ?, reviewed_at = NOW(), review_work_order_id = ?
        WHERE id = ? AND organization_id = ?`,
      [userId, ins.insertId, id, orgId],
    );
    return { id: row.id, contract_id: row.contract_id, review_status: 'rejected', review_work_order_id: ins.insertId };
  });
}

module.exports = { listOpen, approve, reject };
