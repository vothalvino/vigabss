// =============================================================================
// VigaBSS 5.0 — Cashier receivers and bank deposits
// =============================================================================
// Cash leaves a cashier only through a pickup. This service covers who may
// receive it and what happens next:
//   - the people named to receive one person's cash (cashier_receivers);
//   - what each receiver holds: their confirmed pickups minus the bank
//     deposits they recorded (cash_deposits);
//   - the hand-overs waiting for a receiver to confirm.
// =============================================================================

const db = require('../config/database');
const User = require('../models/User');
const logger = require('../utils/logger').child({ service: 'cashierReceivers' });
const { ValidationError } = require('../utils/errors');
const cashier = require('./cashReconciliationService');

const { round2, toCents } = cashier;
const primary = (work) => (typeof db.withPrimaryContext === 'function' ? db.withPrimaryContext(work) : work());

/**
 * The people who can be named as a receiver: active staff of the organization
 * who may review cashiers (cash_reconciliation.approve) or are its admin.
 * The login of a reseller, collector or carrier is never one.
 */
async function candidates(orgId) {
  const [users] = await primary(() => db.query(
    `SELECT u.id, u.first_name, u.last_name, u.role
       FROM users u
      WHERE u.deleted_at IS NULL AND u.status = 'active'
        AND (u.organization_id = ? OR EXISTS (
              SELECT 1 FROM organization_users ou
               WHERE ou.user_id = u.id AND ou.organization_id = ? AND ou.deleted_at IS NULL))
      ORDER BY u.first_name, u.last_name, u.id
      LIMIT 500`,
    [orgId, orgId],
  ));
  const [bound] = await db.query('SELECT user_id FROM reseller_user_bindings WHERE organization_id = ?', [orgId]);
  const points = new Set((bound || []).map((r) => Number(r.user_id)));
  const out = [];
  for (const user of users || []) {
    if (points.has(Number(user.id))) continue;
    let may = user.role === 'admin';
    if (!may) {
      const permissions = await primary(() => User.getPermissions(user.id, orgId));
      may = permissions.includes('cash_reconciliation.approve');
    }
    if (may) out.push({ user_id: Number(user.id), name: `${user.first_name || ''} ${user.last_name || ''}`.trim() || null });
  }
  return out;
}

/** The people named to receive one person's cash, by name. */
async function receiversOf(orgId, cashierUserId) {
  const ids = await cashier.assignedReceiverIds(orgId, cashierUserId);
  const names = await cashier.staffNames(ids);
  return ids.map((id) => ({ user_id: id, name: names.get(id) || null }));
}

/** Replace the people named to receive one person's cash. An empty list puts the cashier back on "any supervisor". */
async function setReceivers(orgId, cashierUserId, receiverIds, actorId) {
  const ids = [...new Set((receiverIds || []).map(Number))];
  if (ids.some((id) => !Number.isInteger(id) || id < 1)) throw new ValidationError('receiver_user_ids must be user ids');
  if (ids.includes(Number(cashierUserId))) throw new ValidationError('A person cannot receive the cash of their own cashier');
  if (ids.length) {
    const allowed = new Set((await candidates(orgId)).map((c) => c.user_id));
    if (ids.some((id) => !allowed.has(id))) {
      throw new ValidationError('A receiver has to be an active supervisor or admin of this organization');
    }
  }
  await cashier.inTransaction(async (exec) => {
    await exec('DELETE FROM cashier_receivers WHERE organization_id = ? AND cashier_user_id = ?', [orgId, cashierUserId]);
    for (const id of ids) {
      await exec(
        'INSERT INTO cashier_receivers (organization_id, cashier_user_id, receiver_user_id, created_by) VALUES (?, ?, ?, ?)',
        [orgId, cashierUserId, id, actorId],
      );
    }
  });
  return receiversOf(orgId, cashierUserId);
}

/** received, deposited and still held, per receiver (one, or everyone). */
async function totals(orgId, onlyUserId = null, exec = db.query.bind(db)) {
  const one = onlyUserId === null ? '' : 'AND taken_by = ?';
  const oneDeposit = onlyUserId === null ? '' : 'AND receiver_user_id = ?';
  const args = onlyUserId === null ? [orgId] : [orgId, onlyUserId];
  const [received] = await exec(
    `SELECT taken_by AS user_id,
            SUM(CASE WHEN status = 'confirmed' THEN amount ELSE 0 END) AS received,
            SUM(status = 'pending' AND started_by IS NOT NULL AND started_by <> taken_by) AS waiting,
            SUM(CASE WHEN status = 'pending' AND started_by IS NOT NULL AND started_by <> taken_by THEN amount ELSE 0 END) AS waiting_total
       FROM cash_reconciliation_pickups
      WHERE organization_id = ? AND status IN ('pending', 'confirmed') ${one}
      GROUP BY taken_by`,
    args,
  );
  const [deposited] = await exec(
    `SELECT receiver_user_id AS user_id, SUM(amount) AS deposited, MAX(deposited_on) AS last_deposit_on
       FROM cash_deposits
      WHERE organization_id = ? ${oneDeposit}
      GROUP BY receiver_user_id`,
    args,
  );
  const byUser = new Map();
  const row = (id) => {
    if (!byUser.has(id)) byUser.set(id, { user_id: id, received_total: 0, deposited_total: 0, holding: 0, waiting: 0, waiting_total: 0, last_deposit_on: null });
    return byUser.get(id);
  };
  for (const r of received || []) {
    Object.assign(row(Number(r.user_id)), { received_total: round2(r.received || 0), waiting: Number(r.waiting) || 0, waiting_total: round2(r.waiting_total || 0) });
  }
  for (const r of deposited || []) {
    Object.assign(row(Number(r.user_id)), { deposited_total: round2(r.deposited || 0), last_deposit_on: r.last_deposit_on });
  }
  for (const r of byUser.values()) r.holding = round2(r.received_total - r.deposited_total);
  return byUser;
}

/** Everyone who has received cash: what they hold and what waits for them. For supervisors. */
async function holdings(orgId) {
  const rows = [...(await totals(orgId)).values()].filter((r) => r.received_total > 0 || r.waiting > 0 || r.deposited_total > 0);
  const names = await cashier.staffNames(rows.map((r) => r.user_id));
  return rows
    .map((r) => ({ ...r, name: names.get(r.user_id) || null }))
    .sort((a, b) => b.holding - a.holding || a.user_id - b.user_id);
}

/**
 * What one person received: the hand-overs waiting for them to confirm, what
 * they hold, and their latest deposits.
 */
async function received(orgId, userId) {
  const mine = (await totals(orgId, userId)).get(Number(userId))
    || { user_id: Number(userId), received_total: 0, deposited_total: 0, holding: 0, waiting: 0, waiting_total: 0, last_deposit_on: null };
  const [pending] = await db.query(
    `SELECT k.id, k.session_id, k.amount, k.note, k.created_at, s.agent_user_id
       FROM cash_reconciliation_pickups k
       JOIN cash_reconciliation_sessions s ON s.id = k.session_id AND s.organization_id = k.organization_id AND s.deleted_at IS NULL
      WHERE k.organization_id = ? AND k.taken_by = ? AND k.status = 'pending'
        AND k.started_by IS NOT NULL AND k.started_by <> k.taken_by
      ORDER BY k.id ASC
      LIMIT 100`,
    [orgId, userId],
  );
  const [deposits] = await db.query(
    `SELECT id, amount, deposited_on, reference, note, created_at
       FROM cash_deposits
      WHERE organization_id = ? AND receiver_user_id = ?
      ORDER BY id DESC
      LIMIT 20`,
    [orgId, userId],
  );
  const names = await cashier.staffNames((pending || []).map((r) => r.agent_user_id));
  return {
    ...mine,
    pending: (pending || []).map((r) => ({
      id: Number(r.id), session_id: Number(r.session_id), amount: round2(r.amount), note: r.note, created_at: r.created_at,
      from_user_id: Number(r.agent_user_id), from_name: names.get(Number(r.agent_user_id)) || null,
    })),
    deposits: (deposits || []).map((r) => ({ ...r, id: Number(r.id), amount: round2(r.amount) })),
  };
}

/** A receiver records that cash they hold went to the bank. Never more than they hold. */
async function recordDeposit(orgId, userId, { amount, deposited_on: depositedOn, reference, note }) {
  const value = round2(amount);
  if (!Number.isFinite(value) || value <= 0) throw new ValidationError('The amount deposited must be more than zero');
  const ref = String(reference || '').trim();
  if (!ref) throw new ValidationError('Say where it was deposited: the bank account or the slip number');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(depositedOn || '')) || Number.isNaN(Date.parse(depositedOn))) {
    throw new ValidationError('deposited_on must be a date (YYYY-MM-DD)');
  }
  const id = await cashier.inTransaction(async (exec) => {
    // One deposit at a time per receiver: the lock is the cash they received.
    await exec(
      "SELECT id FROM cash_reconciliation_pickups WHERE organization_id = ? AND taken_by = ? AND status = 'confirmed' FOR UPDATE",
      [orgId, userId],
    );
    const mine = (await totals(orgId, userId, exec)).get(Number(userId));
    const holding = mine ? mine.holding : 0;
    if (toCents(value) > toCents(holding)) {
      throw new ValidationError(`You hold ${holding.toFixed(2)} of picked-up cash; a deposit cannot be more than that`);
    }
    const [result] = await exec(
      `INSERT INTO cash_deposits (organization_id, receiver_user_id, amount, deposited_on, reference, note)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [orgId, userId, value, depositedOn, ref.slice(0, 200), String(note || '').trim().slice(0, 500) || null],
    );
    return result.insertId;
  });
  logger.info({ depositId: id, userId }, 'Cash deposit recorded');
  return received(orgId, userId);
}

module.exports = { candidates, receiversOf, setReceivers, holdings, received, recordDeposit };
