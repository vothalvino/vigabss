// =============================================================================
// Field installation status — what is done and what is left on a new install
// =============================================================================
// One read for the technician's phone: the state of every step a new
// installation needs before its service can be activated. It decides nothing.
// Each step is still enforced where it is saved (the work-order routes, the
// test-window service, the document gates and lifecycleService.completeOrder);
// this only tells the screen which step to offer next and why one is blocked.
// =============================================================================

const db = require('../config/database');
const { NotFoundError } = require('../utils/errors');
const legalDocumentService = require('./legalDocumentService');

/** The line is switched on and off by the system (RADIUS) for these types. */
const SYSTEM_LINE_TYPES = new Set(['pppoe', 'pppoe_dual']);

function windowState(contract, now = Date.now()) {
  if (Number(contract.test_window_cleanup_pending) === 1) return 'closing';
  if (!contract.test_window_expires_at) return 'closed';
  return new Date(contract.test_window_expires_at).getTime() > now ? 'open' : 'closing';
}

/**
 * @param {number|string} workOrderId
 * @param {{ orgId: number, userId: number|null, can: (permission: string) => Promise<boolean> }} ctx
 */
async function status(workOrderId, { orgId, userId, can }) {
  const [rows] = await db.query(
    `SELECT wo.id, wo.status, wo.work_type, wo.assigned_to, wo.contract_id, wo.service_order_id,
            wo.acceptance_signal_dbm, wo.acceptance_link_mbps, wo.acceptance_rx_dbm, wo.acceptance_waived,
            so.id AS order_id, so.status AS order_status, so.order_type,
            so.contract_id AS order_contract_id, so.started_at AS order_started_at,
            so.installation_fee AS order_installation_fee,
            c.id AS linked_contract_id, c.status AS contract_status, c.connection_type,
            c.test_window_expires_at, c.test_window_cleanup_pending
       FROM work_orders wo
       LEFT JOIN service_orders so
         ON so.id = wo.service_order_id AND so.organization_id = ? AND so.deleted_at IS NULL
       LEFT JOIN contracts c
         ON c.id = wo.contract_id AND c.organization_id = ? AND c.deleted_at IS NULL
      WHERE wo.id = ? AND wo.organization_id = ? AND wo.deleted_at IS NULL
      LIMIT 1`,
    [orgId, orgId, workOrderId, orgId],
  );
  const wo = rows[0];
  if (!wo) throw new NotFoundError('Work order');

  const applies = wo.work_type === 'installation'
    && Boolean(wo.linked_contract_id) && Boolean(wo.order_id)
    && wo.order_type === 'new_install'
    && Number(wo.order_contract_id) === Number(wo.contract_id);
  if (!applies) return { applies: false };

  const [canSupervise, canTest, canViewDocuments, canSign, canActivate, canInvoice, canCompleteOrder] = await Promise.all([
    can('contracts.update'), can('speed_tests.create'), can('signed_documents.view'),
    can('signed_documents.sign'), can('installations.activate'), can('invoices.create'),
    can('service_orders.update'),
  ]);
  const mine = wo.assigned_to !== null && Number(wo.assigned_to) === Number(userId);

  const [speedTests] = await db.query(
    `SELECT id, download_mbps, upload_mbps, latency_ms, tested_at, entry_method, review_status
       FROM speed_tests
      WHERE work_order_id = ? AND contract_id = ? AND organization_id = ?
        AND test_source = 'technician' AND tested_at >= ?
        AND deleted_at IS NULL
      ORDER BY tested_at DESC, id DESC LIMIT 1`,
    [wo.id, wo.contract_id, orgId, wo.order_started_at],
  );

  let documents = null;
  if (canViewDocuments) {
    [documents] = await db.query(
      `SELECT id, template_type, title, status, signer_name, signed_at
         FROM signed_documents
        WHERE service_order_id = ? AND organization_id = ? AND deleted_at IS NULL
        ORDER BY id`,
      [wo.order_id, orgId],
    );
  }

  // The same gates the work-order routes apply, asked without changing anything.
  const gate = { work_type: wo.work_type, service_order_id: wo.service_order_id };
  const [startBlock, completeBlock] = await Promise.all([
    wo.status === 'pending' || wo.status === 'assigned'
      ? legalDocumentService.pendingGateError(gate, 'in_progress') : null,
    wo.status !== 'completed'
      ? legalDocumentService.pendingGateError(gate, 'completed') : null,
  ]);

  const acceptance = wo.acceptance_signal_dbm !== null || wo.acceptance_link_mbps !== null
    || wo.acceptance_rx_dbm !== null || Number(wo.acceptance_waived) === 1;

  return {
    applies: true,
    work_order: { id: wo.id, status: wo.status, acceptance_recorded: acceptance },
    service_order: {
      id: wo.order_id,
      status: wo.order_status,
      // The charge the office agreed; whoever activates invoices exactly this.
      installation_fee: Number(wo.order_installation_fee) > 0 ? Number(wo.order_installation_fee) : null,
    },
    contract: {
      id: wo.linked_contract_id,
      status: wo.contract_status,
      line: SYSTEM_LINE_TYPES.has(wo.connection_type) ? 'system' : 'manual',
      test_window: windowState(wo),
      test_window_expires_at: wo.test_window_expires_at,
    },
    speed_test: speedTests[0] || null,
    documents,
    blocked: { start: startBlock, complete: completeBlock },
    can: {
      // The assigned technician works their own visit; a contract supervisor any.
      work: mine || canSupervise,
      test: canTest && (mine || canSupervise),
      sign: canSign,
      // installations.activate covers the caller's own installation only.
      activate: canCompleteOrder && (canSupervise || (canActivate && mine)),
      invoice: canInvoice,
    },
  };
}

module.exports = { status, windowState };
