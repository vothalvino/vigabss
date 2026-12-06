'use strict';

// =============================================================================
// VigaBSS 5.0 — NAT Pool Management Routes (§5 Dual Stack)
// =============================================================================

const { Router } = require('express');
const db = require('../config/database');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { buildInsert, buildUpdate, columnsOf } = require('../utils/sqlBuild');
const portBlocks = require('../services/cgnatPortBlockService');
const { createNatPool, updateNatPool } = require('../middleware/schemas/natPools');

const router = Router();
router.use(authenticate);
router.use(orgScope);

router.get('/', requirePermission('nat_pools.view'), async (req, res, next) => {
  try {
    const { page = 1, limit = 25, status } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 25), 100);
    const offset = (pageNum - 1) * limitNum;

    let sql = 'SELECT * FROM nat_pools WHERE organization_id = ? AND deleted_at IS NULL';
    const params = [req.orgId];
    if (status) { sql += ' AND status = ?'; params.push(status); }

    const countSql = sql.replace('SELECT *', 'SELECT COUNT(*) AS total');
    const [countRows] = await db.query(countSql, params);
    const total = countRows[0].total;

    sql += ` ORDER BY created_at DESC LIMIT ${limitNum} OFFSET ${offset}`;
    const [rows] = await db.query(sql, params);
    res.json({ data: rows, meta: { total, page: pageNum, limit: limitNum } });
  } catch (err) { next(err); }
});

router.get('/:id', requirePermission('nat_pools.view'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM nat_pools WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    if (!rows.length) return res.status(404).json({ error: 'Not found' });
    res.json({ data: rows[0] });
  } catch (err) { next(err); }
});

router.post('/', requirePermission('nat_pools.create'), validate(createNatPool, { strip: false }), async (req, res, next) => {
  try {
    const { organization_id: _, id: __, created_at: ___, deleted_at: ____, ...fields } = req.body;
    const { columns, placeholders, values } = buildInsert({ organization_id: req.orgId, ...fields }, columnsOf(createNatPool, 'organization_id'));
    const [result] = await db.query(
      `INSERT INTO nat_pools (${columns}) VALUES (${placeholders})`,
      values,
    );
    const [rows] = await db.query('SELECT * FROM nat_pools WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) { next(err); }
});

router.put('/:id', requirePermission('nat_pools.update'), validate(updateNatPool, { strip: false }), async (req, res, next) => {
  try {
    const [check] = await db.query(
      'SELECT id FROM nat_pools WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    if (!check.length) return res.status(404).json({ error: 'Not found' });
    const { organization_id: _, id: __, created_at: ___, deleted_at: ____, ...updateData } = req.body;
    const { assignments, values } = buildUpdate(updateData, columnsOf(updateNatPool));
    const setClause = assignments ? `${assignments}, updated_at = NOW()` : 'updated_at = NOW()';
    await db.query(
      `UPDATE nat_pools SET ${setClause} WHERE id = ? AND organization_id = ?`,
      [...values, req.params.id, req.orgId],
    );
    const [rows] = await db.query('SELECT * FROM nat_pools WHERE id = ?', [req.params.id]);
    res.json({ data: rows[0] });
  } catch (err) { next(err); }
});

router.delete('/:id', requirePermission('nat_pools.delete'), async (req, res, next) => {
  try {
    const [check] = await db.query(
      'SELECT id FROM nat_pools WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    if (!check.length) return res.status(404).json({ error: 'Not found' });
    await db.query(
      'UPDATE nat_pools SET deleted_at = NOW() WHERE id = ? AND organization_id = ?',
      [req.params.id, req.orgId],
    );
    res.status(204).send();
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Fixed port blocks (cgnatPortBlockService): each private address of the pool
// has one public address and one port range, worked out from the pool's
// settings. These answer with addresses only, never with a subscriber: who
// held a private address at a given time is the case-gated IP attribution
// lookup's question.
// ---------------------------------------------------------------------------

async function loadPool(req) {
  const [rows] = await db.query(
    'SELECT * FROM nat_pools WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
    [req.params.id, req.orgId],
  );
  return rows[0] || null;
}

function sendPlanError(res, next, err) {
  if (err.status === 422) return res.status(422).json({ error: err.message });
  return next(err);
}

// GET /:id/port-blocks — sizes of the plan, and whether every private address has a block
router.get('/:id/port-blocks', requirePermission('nat_pools.view'), async (req, res, next) => {
  try {
    const pool = await loadPool(req);
    if (!pool) return res.status(404).json({ error: 'Not found' });
    res.json({ data: portBlocks.summarize(pool) });
  } catch (err) { sendPlanError(res, next, err); }
});

// GET /:id/port-blocks/lookup?private_ip= | ?public_ip=&port= — one block, either way round
router.get('/:id/port-blocks/lookup', requirePermission('nat_pools.view'), async (req, res, next) => {
  try {
    const pool = await loadPool(req);
    if (!pool) return res.status(404).json({ error: 'Not found' });
    const { private_ip: privateIp, public_ip: publicIp, port } = req.query;
    const block = privateIp ? portBlocks.forward(pool, privateIp) : portBlocks.reverse(pool, publicIp, port);
    res.json({ data: block });
  } catch (err) { sendPlanError(res, next, err); }
});

// GET /:id/port-blocks/routeros?wan= — the RouterOS 7 commands, as a text file
router.get('/:id/port-blocks/routeros', requirePermission('nat_pools.view'), async (req, res, next) => {
  try {
    const pool = await loadPool(req);
    if (!pool) return res.status(404).json({ error: 'Not found' });
    const script = portBlocks.routerOsScript(pool, { wanInterfaceList: req.query.wan });
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="cgnat-pool-${Number(pool.id)}.rsc"`);
    res.send(script);
  } catch (err) { sendPlanError(res, next, err); }
});

module.exports = router;
