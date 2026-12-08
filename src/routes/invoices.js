// =============================================================================
// VigaBSS 5.0 — Invoice Routes
// =============================================================================

const { Router } = require('express');
const { businessToday, sqlBusinessToday } = require('../utils/businessDate');
const Invoice = require('../models/Invoice');
const Organization = require('../models/Organization');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createInvoice, updateInvoice, patchInvoice, addInvoiceItem, stampInvoice, documentDiscount: discountSchema } = require('../middleware/schemas/invoices');
const documentDiscount = require('../services/documentDiscount');
const invoiceLedger = require('../services/invoiceLedgerService');
const auditLog = require('../services/auditLog');
const { creditAppliedSql } = require('../utils/invoiceBalance');
const billingService = require('../services/billingService');
const promotionService = require('../services/promotionService');
const { addDays } = require('../utils/calendarDate');
const invoiceCfdiService = require('../services/invoiceCfdiService');
const clientCreditService = require('../services/clientCreditService');
const { requireMxLocale } = require('../middleware/orgLocale');
const inventoryDrawdownService = require('../services/inventoryDrawdownService');
const db = require('../config/database');
const { resolveLineItemPricing } = require('../utils/lineItemPricing');
const { AppError, NotFoundError, ValidationError } = require('../utils/errors');
const logger = require('../utils/logger').child({ route: 'invoices' });
const businessEvents = require('../services/businessEvents');

const router = Router();
// A terminal invoice is immutable: 'void' (internal discard of an unstamped
// invoice) and 'cancelled' (its CFDI was cancelled at SAT) both released the
// invoice's money — un-terminating back to 'issued' would leave the reversed
// balance ledger out of sync and, for 'cancelled', resurrect an invoice whose
// CFDI is permanently cancelado on file at SAT. Setting status to 'void' is
// routed to voidInvoice (below), not through this hook.
function assertInvoiceNotTerminal(status) {
  if (status === 'void') {
    throw new AppError('Voided invoices cannot be modified.', 422, 'INVOICE_VOID');
  }
  if (status === 'cancelled') {
    throw new AppError('This invoice was cancelled at SAT — it is fiscally terminal and cannot be modified.', 422, 'INVOICE_CANCELLED');
  }
}

// A CFDI freezes an invoice's money, but `assertInvoiceNotTerminal` only blocks
// the void/cancelled statuses — and stamping never changes `status`. An invoice
// whose CFDI is vigente at SAT therefore sits at issued/sent/overdue/paid and
// stayed fully editable through PUT/PATCH, letting the row drift from the
// immutable XML the client and SAT both hold (unfixable after the fact). The
// line-item routes already call assertNoLiveCfdi; this path never did.
//
// GUARD AND VALIDATE ONLY. This hook must never call resolveTaxContext: the
// resolver is create-only, and re-resolving here would retroactively re-tax
// historical invoices whenever an org changed its default rate — which is
// exactly the "going forward only" guarantee the IVA feature rests on.
// Every field a CFDI freezes. Amounts obviously, but also the receptor
// (client_id), the currency (CFDI Moneda) and the folio (invoice_number) — the
// filed XML snapshots all of them, so letting any drift makes the row disagree
// with what SAT holds. organization_id is handled separately: it is never
// changeable at all.
const FROZEN_FIELDS = [
  'subtotal', 'tax_amount', 'total', 'tax_rate', 'tax_rate_id',
  'currency', 'invoice_number', 'client_id',
];
const AMOUNT_FIELDS = ['subtotal', 'tax_amount', 'total'];

// The guards fire on a real CHANGE, never on mere field presence: the invoice
// edit modal re-sends subtotal/tax_amount/total on every save, so a
// presence-based check would 422 a due-date edit on any stamped invoice while
// the button still rendered — visible-but-forbidden, and the amounts identical.
// DECIMAL columns arrive from MySQL as strings, hence the numeric compare.
function sameValue(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return Math.abs(na - nb) < 0.005;
  return String(a) === String(b);
}

// An invoice's contract_id decides which contract a payment reconnects (see
// paymentAllocationService.reconnectIfSuspended), so it must name a live
// contract of the SAME organization and the SAME client as the invoice. It used
// to be bound straight from the body on create and passed through the fillable
// list on update, so an org-A invoice could point at an org-B suspended
// contract and paying it reconnected that contract (BIL-04). 422, like every
// other foreign body reference.
async function assertContractMatchesInvoice(exec, contractId, clientId, orgId) {
  if (contractId === undefined || contractId === null) return;
  const [rows] = await exec(
    `SELECT id FROM contracts
      WHERE id = ? AND organization_id = ? AND client_id = ? AND deleted_at IS NULL LIMIT 1`,
    [contractId, orgId, clientId],
  );
  if (!rows[0]) {
    throw new ValidationError('contract_id does not belong to this client in this organization', [
      { field: 'contract_id', message: 'Invalid, cross-organization or other-client contract' },
    ]);
  }
}

// `exec` runs this guard's own reads on the caller's transaction. crudController
// passes the locked connection (transactionalWrites below); it defaults to
// db.query so direct callers and tests are unaffected. Reading outside the lock
// would defeat the point — the guard would still be checking a row that another
// connection is free to change before the UPDATE lands.
async function assertUpdateFiscallySafe(old, req, exec = db.query) {
  const body = req.body || {};

  // organization_id is fillable but undeclared in the update schemas, so it
  // reached BaseModel.update untouched — an update could move an invoice into
  // another tenant. It is immutable, full stop.
  if (body.organization_id !== undefined
      && Number(body.organization_id) !== Number(old.organization_id)) {
    throw new AppError('An invoice cannot be moved to another organization.', 422, 'ORG_IMMUTABLE');
  }
  delete body.organization_id;

  const clientChanged = body.client_id !== undefined && body.client_id !== null
    && Number(body.client_id) !== Number(old.client_id);

  // Re-pointing an invoice at another tenant's client is the same hole #514
  // closed on create; the update path was still open.
  if (clientChanged) {
    const [owned] = await exec(
      'SELECT id FROM clients WHERE id = ? AND organization_id = ? AND deleted_at IS NULL LIMIT 1',
      [body.client_id, req.orgId],
    );
    if (!owned[0]) {
      throw new AppError('client_id not found in this organization.', 422, 'CLIENT_NOT_FOUND');
    }
  }

  // contract_id is fillable but absent from the update schemas, so it reached
  // BaseModel.update unverified. Re-check it whenever it or the client moves:
  // a client change that keeps the old contract would leave the invoice
  // reconnecting the previous client's line once paid.
  const contractChanged = body.contract_id !== undefined && body.contract_id !== null
    && Number(body.contract_id) !== Number(old.contract_id);
  if (contractChanged || clientChanged) {
    const effectiveContract = body.contract_id === undefined ? old.contract_id : body.contract_id;
    await assertContractMatchesInvoice(exec, effectiveContract, body.client_id ?? old.client_id, req.orgId);
  }

  // invoices.tax_rate is a DECIMAL(5,4) FRACTION (max 9.9999). The schema
  // accepts a percent up to 100, which POST normalizes and this path did not —
  // a raw 16 overflowed the column. Normalize BEFORE comparing, or an
  // equivalent value would read as a change.
  if (body.tax_rate !== undefined && body.tax_rate !== null) {
    body.tax_rate = billingService.invoiceTaxFraction(body.tax_rate);
  }

  const changed = FROZEN_FIELDS.filter((f) => body[f] !== undefined && !sameValue(body[f], old[f]));
  if (changed.length === 0) return;

  await assertNoLiveCfdi(exec, old.id,
    "Cancel or substitute the CFDI before changing this invoice's amounts, client or folio.");

  // Validate the patch MERGED over the stored row, so changing one amount
  // cannot sneak the invoice inconsistent.
  const subtotal = Number(body.subtotal ?? old.subtotal);
  const taxAmount = Number(body.tax_amount ?? old.tax_amount ?? 0);
  const total = Number(body.total ?? old.total);
  const rate = Number(body.tax_rate ?? old.tax_rate ?? 0);
  if ([subtotal, taxAmount, total, rate].some(Number.isNaN)) return; // type errors are validate()'s job

  // The rate must describe the amounts it is paired with.
  //  - Caller asserted a rate  → validate the pair, reject a contradiction.
  //  - Amounts moved, no rate  → back-derive it exactly as create does, so the
  //    row stays self-consistent. Rejecting instead would make the legitimate
  //    "zero the tax for an exempt client" edit fail unless the caller also
  //    restated tax_rate, and would leave legacy rows unrepairable.
  const amountsChanged = changed.some((f) => AMOUNT_FIELDS.includes(f));
  const rateAsserted = body.tax_rate !== undefined && body.tax_rate !== null;
  if (rateAsserted) {
    const derived = Math.round(subtotal * rate * 100) / 100;
    if (Math.abs(taxAmount - derived) > 0.01) {
      throw new AppError(
        `tax_amount ${taxAmount.toFixed(2)} does not match subtotal ${subtotal.toFixed(2)} × ${(rate * 100).toFixed(2)}% = ${derived.toFixed(2)}.`,
        422, 'TAX_INCONSISTENT',
      );
    }
  } else if (amountsChanged) {
    body.tax_rate = subtotal > 0 ? Math.round((taxAmount / subtotal) * 1e6) / 1e6 : 0;
  }

  if (amountsChanged) {
    const expectedTotal = Math.round((subtotal + taxAmount) * 100) / 100;
    if (Math.abs(total - expectedTotal) > 0.01) {
      throw new AppError(
        `total ${total.toFixed(2)} does not equal subtotal + tax = ${expectedTotal.toFixed(2)}.`,
        422, 'TOTAL_INCONSISTENT',
      );
    }
  }

  // An IVA-exempt client must never end up carrying tax. Enforced only when
  // this edit INTRODUCES tax or moves the invoice onto an exempt client —
  // flagging a client exempt must not retroactively brick their older,
  // correctly-taxed invoices ("going forward only" again).
  const addsTax = taxAmount > Number(old.tax_amount ?? 0) + 0.005;
  const clientId = body.client_id ?? old.client_id;
  if (taxAmount > 0 && (addsTax || clientChanged) && clientId !== null && clientId !== undefined) {
    const [crows] = await exec(
      'SELECT tax_exempt FROM clients WHERE id = ? AND organization_id = ? AND deleted_at IS NULL LIMIT 1',
      [clientId, req.orgId],
    );
    if (crows[0] && (crows[0].tax_exempt === 1 || crows[0].tax_exempt === true)) {
      throw new AppError(
        // Neutral: this path is not MX-only, so it must not name a Mexican tax.
        'This client is tax-exempt — the invoice must carry no tax (subtotal = total, tax_amount 0).',
        422, 'CLIENT_TAX_EXEMPT',
      );
    }
  }

  // The MIRROR of addsTax, and the reason this hook existed with only half a
  // guard. An edit that STRIPS the tax off an invoice was accepted silently:
  //
  //   PATCH /invoices/123 {"tax_amount": 0, "total": 1000}
  //
  // on a 1000 / 160 / 1160 invoice passes TOTAL_INCONSISTENT (1000 = 1000 + 0),
  // and because no rate was asserted the back-derive branch above rewrites
  // tax_rate to 0 for us. The invoice then stamps ObjetoImp='01' with no
  // Impuestos node — telling SAT the sale was not taxable. The identical figures
  // are rejected by POST /invoices (#549); this was the same hole through the
  // update door, and unlike create it is the fully UI-driven path.
  //
  // Fires ONLY when the edit REMOVES tax that was there. That is what keeps the
  // "going forward only" guarantee intact:
  //   * an invoice already at zero tax (a legacy row, or a correctly untaxed
  //     one) is never re-examined, so changing its due date cannot 422;
  //   * nothing is ever re-taxed — the edit is refused, never rewritten;
  //   * an exempt client still passes, because the resolver reports exempt and
  //     zero tax is then correct. That is the "zero the tax for an exempt
  //     client" repair the comment above worries about, and it still works.
  // `exec`, not db.query: under transactionalWrites this runs while a pooled
  // connection is already checked out with an open transaction. Calling
  // db.query here acquires a SECOND connection from the same pool, and
  // assertTaxCoherent's resolver chain acquires more. With waitForConnections
  // and no acquire timeout, enough concurrent edits deadlock the pool against
  // itself and hang until the process restarts.
  const removesTax = Number(old.tax_amount ?? 0) > 0.005 && taxAmount <= 0.005;
  if (removesTax && clientId !== null && clientId !== undefined) {
    await billingService.assertTaxCoherent(exec, {
      orgId: req.orgId,
      clientId,
      taxAmount,
      docType: 'invoice',
    });
  }
}

const ctrl = crudController(Invoice, {
  // The fiscal guards below decide based on rows a concurrent request can
  // change — above all whether a live CFDI exists. Run them outside a
  // transaction and they are advisory: a stamp landing between the check and
  // the UPDATE means the edit applies to a document already filed with SAT.
  // With the row locked, the guard's answer is still true when the write lands.
  //
  // This closes the EDIT side only. The stamper (invoiceCfdiService) still
  // reads the invoice and its items BEFORE taking its own FOR UPDATE, so an
  // edit committing in that window is stamped from the pre-read snapshot and
  // the CFDI can still disagree with the row. Fixing that means re-reading
  // after the lock, on the stamper's side — tracked separately.
  transactionalWrites: true,
  // The reseller commission hooks below (phase 4) run inside the row-locked
  // transaction of the write they follow, so a failure rolls it back.
  transactionalAfterHooks: true,
  fatalAfterHooks: true,
  beforeUpdate: async (old, req, exec) => {
    assertInvoiceNotTerminal(old.status);
    // paid_at is fillable but server-owned: only the paid-status recomputes
    // write it, when a payment or a credit note settles the invoice. A hand
    // edit of it would move the invoice across the reseller commission
    // go-live point (an invoice paid before it would earn on the next sync).
    if (req.body) delete req.body.paid_at;
    await assertUpdateFiscallySafe(old, req, exec);
  },
  // A hand edit can take a paid invoice back to 'draft' or 'issued': the
  // commission follows the row as it now stands.
  afterUpdate: async (record, req, exec) => {
    await require('../services/resellerCommissionService').syncResellerCommission(exec, record.id, req.orgId);
    // A draft that was just issued gets its charge; an edited total moves it.
    await invoiceLedger.syncInvoiceLedger(exec, record.id, req.orgId, { label: 'edited' });
  },

  // DELETE and restore went straight to the generic controller with no fiscal
  // check at all, so an invoice whose CFDI is vigente at SAT could be
  // soft-deleted — and restored — while the filed XML stayed on record. The
  // UPDATE path has been guarded since #532; this is its sibling, and the same
  // reasoning applies: the row must not diverge from the immutable document the
  // client and SAT both hold.
  //
  // Deliberately NOT also calling assertInvoiceNotTerminal here. A void or
  // SAT-cancelled invoice carries no live CFDI, and archiving one is exactly
  // what an operator should be able to do — blocking it would make cancelled
  // invoices permanently undeletable.
  beforeDelete: async (old, req, exec) => {
    await assertNoLiveCfdi(exec, old.id,
      'Cancel or substitute the CFDI before deleting this invoice.');
    // Same rule as voidInvoiceById: an archived invoice drops out of the
    // balance, but its allocations would still net against the payments, so
    // the money would count neither as debt nor as credit.
    const [allocs] = await exec(
      'SELECT id FROM payment_allocations WHERE invoice_id = ? AND deleted_at IS NULL LIMIT 1',
      [old.id],
    );
    if (allocs && allocs[0]) {
      throw new AppError(
        'This invoice has payment(s) allocated to it. Deallocate the payment(s) first (each becomes unallocated client credit), then delete the invoice.',
        422, 'INVOICE_HAS_PAYMENTS',
      );
    }
    // A credit note applied to it stays the client's credit, unapplied.
    await require('../services/creditNoteApplicationService').releaseForInvoice(exec, old.id);
    // An invoice paid by credit notes alone can be archived: it is no longer
    // paid, so its reseller commission is reversed (the row is deleted just
    // after this hook, in the same transaction).
    await require('../services/resellerCommissionService').syncResellerCommission(exec, old.id, req.orgId, { unpaid: true });
  },
  beforeRestore: async (req, exec) => {
    await assertNoLiveCfdi(exec, req.params.id,
      'This invoice has a live CFDI; restoring it would resurrect a row that disagrees with the filed document.');
  },
  // The archive released the credit notes that paid it, so a restored 'paid'
  // invoice is re-derived (back to 'issued' when nothing covers it) and its
  // commission follows. An invoice marked paid outside the system (an
  // import: paid_at NULL, no payment or note behind it) keeps its status:
  // re-deriving it would turn a settled invoice back into debt.
  afterRestore: async (record, req, exec) => {
    const paidOutsideSystem = record && record.status === 'paid' && (record.paid_at === null || record.paid_at === undefined);
    if (!paidOutsideSystem) await billingService.refreshInvoicePaidStatus(record.id, exec);
    await require('../services/resellerCommissionService').syncResellerCommission(exec, record.id, req.orgId);
  },
});

router.use(authenticate);
router.use(orgScope);

// Void transition handler (shared by PUT and PATCH).
// Delegates to billingService.voidInvoiceById which is the single source of truth
// for all void business logic (allocation release, ledger zeroing, audit log).
// Both this single-invoice path and the bulk endpoint (POST /bulk/invoices/void)
// call the same service function to ensure identical behaviour.
async function voidInvoice(req, res, next) {
  try {
    const record = await billingService.voidInvoiceById(req.params.id, req.orgId, req.user?.id);
    res.json({ data: record });
  } catch (err) {
    next(err);
  }
}

// "overdue" is a DERIVED state, not a persisted status: nothing in the system
// ever writes invoices.status='overdue' (analyticsService, lateFeeService,
// clientBalanceService and the payment reminders all COMPUTE it as
// issued/sent + past due_date). So the generic status filter — which matches
// the literal column — always returned zero for ?status=overdue. Translate it
// to the same derived condition everyone else uses. All other status values
// fall through to the generic list unchanged.
router.get('/', requirePermission('invoices.view'), async (req, res, next) => {
  if (req.query.status !== 'overdue') return ctrl.list(req, res, next);
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = (page - 1) * limit;
    // The overdue view takes the same client and date range filters as the
    // generic list.
    const extra = [];
    const extraParams = [];
    const filters = {};
    for (const key of ['client_id', 'contract_id', 'date_from', 'date_to']) {
      if (req.query[key] !== undefined) filters[key] = req.query[key];
    }
    Invoice.applyListFilters(filters, extra, extraParams);
    const WHERE = `WHERE organization_id = ? AND deleted_at IS NULL
        AND status IN ('issued', 'sent', 'overdue') AND due_date < ${sqlBusinessToday()}${extra.map(c => ` AND ${c}`).join('')}`;
    // Honour the list's sort like the generic path does; the column is checked
    // against the model's allow-list. Default: longest overdue first.
    const sortCol = Invoice.sortable.includes(req.query.order_by) ? req.query.order_by : 'due_date';
    const sortDir = String(req.query.order || '').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    const [rows] = await db.query(
      `SELECT * FROM invoices ${WHERE} ORDER BY \`${sortCol}\` ${sortDir}, id ${sortDir} LIMIT ${limit} OFFSET ${offset}`,
      [req.orgId, ...extraParams],
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM invoices ${WHERE}`,
      [req.orgId, ...extraParams],
    );
    // Present the derived state honestly: a row filtered as overdue displays as
    // overdue even if its stored column still reads 'issued'/'sent'.
    res.json({
      data: rows.map(r => ({ ...r, status: 'overdue' })),
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) { next(err); }
});
// The invoice plus the billing period it was generated for (FE-19): invoices
// have no period columns, billing_periods records the window.
router.get('/:id', requirePermission('invoices.view'), async (req, res, next) => {
  try {
    const invoice = await Invoice.findByIdOrFail(req.params.id, req.orgId);
    const [periods] = await db.query(
      `SELECT period_start, period_end FROM billing_periods
        WHERE invoice_id = ? ORDER BY period_start DESC LIMIT 1`,
      [invoice.id],
    );
    res.json({ data: { ...invoice, period_start: periods[0]?.period_start ?? null, period_end: periods[0]?.period_end ?? null } });
  } catch (err) { next(err); }
});
// Composite create: an invoice and its line items land in ONE transaction.
// The generic ctrl.create had two real bugs here (both hit live via the raw
// API): invoice_number is NOT NULL in the DB but optional in the schema and
// never auto-generated → raw MySQL error 500; and `items` was silently
// dropped (validate() ignores undeclared fields, fillable strips them) — a
// "successful" create produced an invoice with ZERO line items, which is
// fiscally dangerous: a later CFDI conversion builds its conceptos FROM
// those items.
router.post('/', requirePermission('invoices.create'), validate(createInvoice, { strip: false }), async (req, res, next) => {
  try {
    // Nested array fields bypass validate() (it does not recurse) — validate
    // each item by hand against the same rules as POST /:id/items.
    let cleanItems = [];
    if (req.body.items !== undefined) {
      if (!Array.isArray(req.body.items)) {
        throw new AppError('items must be an array of line items.', 422, 'VALIDATION_ERROR');
      }
      cleanItems = req.body.items.map((it, i) => {
        const description = typeof it?.description === 'string' ? it.description.trim() : '';
        // Stored as DECIMAL(10,2): round quantity and price before the amount
        // so amount = stored quantity × unit_price (CFD-03).
        const quantity = it?.quantity === undefined ? 1 : Math.round(Number(it.quantity) * 100) / 100;
        const unitPrice = Math.round(Number(it?.unit_price) * 100) / 100;
        const amount = it?.amount === undefined
          ? Math.round(quantity * unitPrice * 100) / 100
          : Number(it.amount);
        if (!description || description.length > 255) {
          throw new AppError(`items[${i}].description is required (1–255 chars).`, 422, 'VALIDATION_ERROR');
        }
        if (!Number.isFinite(quantity) || quantity <= 0) {
          throw new AppError(`items[${i}].quantity must be a positive number.`, 422, 'VALIDATION_ERROR');
        }
        if (!Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new AppError(`items[${i}].unit_price must be a non-negative number.`, 422, 'VALIDATION_ERROR');
        }
        if (!Number.isFinite(amount) || amount < 0) {
          throw new AppError(`items[${i}].amount must be a non-negative number.`, 422, 'VALIDATION_ERROR');
        }
        return { description, quantity, unit_price: unitPrice, amount };
      });
      // The invoice IS its lines: a declared subtotal that contradicts the
      // items would stamp a CFDI whose conceptos don't add up.
      const sum = Math.round(cleanItems.reduce((s, it) => s + it.amount, 0) * 100) / 100;
      if (Math.abs(sum - Number(req.body.subtotal)) > 0.01) {
        throw new AppError(
          `The line items sum to ${sum.toFixed(2)} but subtotal is ${Number(req.body.subtotal).toFixed(2)}.`,
          422, 'ITEMS_SUBTOTAL_MISMATCH',
        );
      }
    }

    // Tax consistency — an MX invoice with mismatched tax stamps to a SAT
    // rejection (CFDI40119: tax total ≠ subtotal × rate), caught live.
    // invoices.tax_rate is a DECIMAL(5,4) FRACTION (max 9.9999) — a percent
    // like 16 overflows into a raw 500, and the schema's max:100 is a lie.
    // Precedence for the tax figures, so a stampable invoice always results:
    //   - explicit tax_amount wins;
    //   - else derive from an explicit tax_rate (normalized percent-or-fraction);
    //   - else infer from the subtotal→total gap (the common "total already
    //     includes tax" shape).
    // Then the rate is normalized/back-derived, and both invariants checked.
    const subtotalNum = Number(req.body.subtotal);
    const totalNum = Number(req.body.total);
    const rateProvided = req.body.tax_rate !== undefined && req.body.tax_rate !== null;
    let taxRateFraction = rateProvided ? billingService.invoiceTaxFraction(req.body.tax_rate) : null;

    let taxAmount;
    if (req.body.tax_amount !== undefined && req.body.tax_amount !== null) {
      taxAmount = Number(req.body.tax_amount);
    } else if (taxRateFraction !== null) {
      taxAmount = Math.round(subtotalNum * taxRateFraction * 100) / 100;
    } else {
      taxAmount = Math.round((totalNum - subtotalNum) * 100) / 100;
    }

    if (taxRateFraction === null) {
      taxRateFraction = subtotalNum > 0 ? Math.round((taxAmount / subtotalNum) * 1e6) / 1e6 : 0;
    }

    const derivedTax = Math.round(subtotalNum * taxRateFraction * 100) / 100;
    if (Math.abs(taxAmount - derivedTax) > 0.01) {
      throw new AppError(
        `tax_amount ${taxAmount.toFixed(2)} does not match subtotal ${subtotalNum.toFixed(2)} × ${(taxRateFraction * 100).toFixed(2)}% = ${derivedTax.toFixed(2)}.`,
        422, 'TAX_INCONSISTENT',
      );
    }
    const expectedTotal = Math.round((subtotalNum + taxAmount) * 100) / 100;
    if (Math.abs(totalNum - expectedTotal) > 0.01) {
      throw new AppError(
        `total ${totalNum.toFixed(2)} does not equal subtotal + tax = ${expectedTotal.toFixed(2)}.`,
        422, 'TOTAL_INCONSISTENT',
      );
    }

    // Validate the client belongs to THIS org (was previously unchecked — an
    // admin could POST an invoice referencing another tenant's client_id,
    // creating a cross-tenant invoice and disclosing that client via the
    // read-back). Also enforces IVA exemption: an exempt client must never be
    // invoiced with tax (reject rather than silently rewriting the figures).
    if (req.body.client_id !== undefined && req.body.client_id !== null) {
      const [crows] = await db.query(
        'SELECT tax_exempt FROM clients WHERE id = ? AND organization_id = ? AND deleted_at IS NULL LIMIT 1',
        [req.body.client_id, req.orgId],
      );
      if (!crows[0]) {
        throw new AppError('client_id not found in this organization.', 422, 'CLIENT_NOT_FOUND');
      }
      // Both directions, via the resolver. This previously checked only
      // "exempt client carrying tax" — the reverse, a NON-exempt MX client
      // carrying NO tax, sailed through: subtotal 100 / total 100 with no tax
      // fields infers taxAmount 0, satisfies both invariants above, and stamps
      // ObjetoImp=01 with no Impuestos node, positively telling SAT the sale
      // was not taxable.
      await billingService.assertTaxCoherent(db.query.bind(db), {
        orgId: req.orgId,
        clientId: req.body.client_id,
        taxAmount,
        docType: 'invoice',
      });
    }
    await assertContractMatchesInvoice(db.query.bind(db), req.body.contract_id, req.body.client_id, req.orgId);

    const conn = await db.getConnection();
    let invoiceId;
    try {
      await conn.beginTransaction();
      // DB requires invoice_number NOT NULL — auto-number from the same
      // org-scoped sequence the billing engine uses when the caller omits it.
      const invoiceNumber = req.body.invoice_number
        || await billingService.nextInvoiceNumber(conn, req.orgId);
      // tax_rate and currency are NOT NULL DEFAULT columns — binding an
      // explicit NULL bypasses the default and 500s (live-caught; mocks and
      // sql:check are both blind to bind nullability). Currency comes from
      // the ORG (one currency per org), never the table's legacy 'USD'
      // default.
      const currency = req.body.currency
        || await Organization.getCurrency(req.orgId);
      const [ins] = await conn.execute(
        `INSERT INTO invoices
           (organization_id, client_id, contract_id, invoice_number, subtotal, tax_rate,
            tax_amount, total, currency, tax_rate_id, due_date, status, created_by, issue_date, apply_client_credit)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.orgId, req.body.client_id, req.body.contract_id ?? null, invoiceNumber,
          req.body.subtotal, taxRateFraction, taxAmount,
          req.body.total, currency, req.body.tax_rate_id ?? null,
          req.body.due_date, req.body.status ?? 'draft', req.user?.id ?? null, businessToday(),
          req.body.apply_credit === false ? 0 : 1,
        ],
      );
      invoiceId = ins.insertId;
      for (const it of cleanItems) {
        await conn.execute(
          'INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount) VALUES (?, ?, ?, ?, ?)',
          [invoiceId, it.description, it.quantity, it.unit_price, it.amount],
        );
      }
      // An invoice created already issued is charged to the client ledger now
      // (a draft is charged when it is issued).
      await invoiceLedger.syncInvoiceLedger(conn.execute.bind(conn), invoiceId, req.orgId);
      await conn.commit();
    } catch (err) {
      await conn.rollback().catch(() => {});
      throw err;
    } finally {
      conn.release();
    }

    let [rows] = await db.query('SELECT * FROM invoices WHERE id = ?', [invoiceId]);  
    await businessEvents.emitInvoiceCreated(req.orgId, rows[0]);
    // "Use the customer's credit" (on by default, migration 012): an issued
    // invoice is paid from the client's credit now; a draft when it is issued
    // (the daily sweep).
    let creditApplied = 0;
    if (req.body.apply_credit !== false && (req.body.status ?? 'draft') !== 'draft') {
      const credit = await clientCreditService.applyCreditQuietly({ orgId: req.orgId, clientId: req.body.client_id, actorUserId: req.user?.id ?? null });
      creditApplied = credit.applied;
      if (creditApplied > 0) rows = [await Invoice.findById(invoiceId, req.orgId)];
    }
    res.status(201).json({ data: rows[0], credit_applied: creditApplied });
  } catch (err) {
    next(err);
  }
});
// 'cancelled' means "the CFDI was cancelled at SAT" and is set exclusively by
// the SAT cancellation flow (cfdiService → billingService.cancelInvoiceForSat),
// which also releases the invoice's money. Setting it by hand would fabricate a
// compliance state with no SAT record — and, since 'cancelled' is terminal,
// irreversibly. Discarding an unstamped invoice is 'void'; a stamped one goes
// through POST /cfdi/cancel.
function rejectManualCancelled(req, _res, next) {
  if (req.body.status === 'cancelled') {
    return next(new AppError(
      "Invoices cannot be set to 'cancelled' directly — cancel the CFDI at SAT (POST /cfdi/cancel) and the invoice follows, or use 'void' for an unstamped invoice.",
      422, 'INVOICE_CANCELLED',
    ));
  }
  return next();
}

router.put('/:id', requirePermission('invoices.update'), validate(updateInvoice, { strip: false }), rejectManualCancelled,
  (req, res, next) => (req.body.status === 'void' ? voidInvoice(req, res, next) : ctrl.update(req, res, next)));
router.patch('/:id', requirePermission('invoices.update'), validate(patchInvoice, { strip: false }), rejectManualCancelled,
  (req, res, next) => (req.body.status === 'void' ? voidInvoice(req, res, next) : ctrl.partialUpdate(req, res, next)));
router.delete('/:id', requirePermission('invoices.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('invoices.update'), ctrl.restore);

// Stamp-later: convert this invoice into a CFDI 4.0 and submit it to the
// org's PAC. MX-locale orgs only; permission mirrors direct CFDI creation.
// The service enforces every fiscal precondition (org+client MX profiles,
// stampable status, single-CFDI-per-invoice) with actionable 4xx errors.
router.post('/:id/stamp', requireMxLocale, requirePermission('cfdi_documents.create'), validate(stampInvoice, { strip: false }), async (req, res, next) => {
  try {
    const result = await invoiceCfdiService.stampInvoice(req.params.id, req.orgId, {
      uso_cfdi: req.body.uso_cfdi,
      forma_pago: req.body.forma_pago,
      userId: req.user?.id,
    });
    // Always 200: the conversion itself succeeded. `stamped: false` +
    // `stamp_error` reports a retryable PAC failure (doc stays 'draft').
    res.json({ data: result });
  } catch (err) {
    next(err);
  }
});

// Invoice line items
// Both child reads below prove the parent invoice belongs to the caller's org
// first (404 otherwise); they used to read invoice_items / payment_allocations
// by invoice id alone.
router.get('/:id/items', requirePermission('invoices.view'), async (req, res, next) => {
  try {
    await Invoice.findByIdOrFail(req.params.id, req.orgId);
    const rows = await Invoice.getItems(req.params.id, req.orgId);
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Add invoice line item. When the line carries an inventory_item_id (a
// product picked from the catalog rather than a free-text charge), the item
// insert, stock drawdown, and sell_to_client ledger row all run in ONE
// transaction (src/services/inventoryDrawdownService.js) — see PR brief
// "Inventory Phase 2". Free-text/non-inventory lines are unchanged: no
// transaction is opened, same as before this feature existed.
// After a line is added, the invoice's stored subtotal/tax/total must follow —
// before this existed, POST /:id/items left them untouched, so the invoice
// (and the client's computed balance) silently under-billed by the full line
// amount. The quarterly DR drill's financial-consistency check is what
// surfaced it. The totals move by the line's DELTA (never a recompute from
// lines — manual invoices carry totals with no line items); `FOR UPDATE` on
// the invoice row serializes concurrent adds; the balance-ledger delta debit
// mirrors the one POST /generate writes for the original total.
async function applyItemTotals(conn, invoice, orgId, lineAmount) {
  const delta = await billingService.applyLineItemToTotals(
    conn.execute.bind(conn), invoice.id, invoice.tax_rate, lineAmount,
  );
  if (delta > 0) {
    await conn.execute(
      `INSERT INTO client_balance_ledger
         (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
       VALUES (?, ?, 'debit', ?, ?, 'invoice', ?, ?, ?)`,
      [invoice.client_id, orgId, delta, invoice.currency, invoice.id,
        `Invoice ${invoice.invoice_number} — line item added`, businessToday()],
    );
  }
}

// A line's `amount` is what drives the invoice totals and the ledger, while
// quantity/unit_price drive stock drawdown and the GENERATED items.total
// column — an inconsistent pair writes wrong money somewhere no matter which
// side you trust. Every internal writer computes amount = quantity ×
// unit_price; hold API callers to the same identity (±1¢ for rounding).
function assertAmountMatchesLine(body) {
  const expected = Math.round(body.quantity * body.unit_price * 100) / 100;
  if (Math.abs(body.amount - expected) > 0.01) {
    throw new ValidationError(
      'amount must equal quantity × unit_price',
      [{ field: 'amount', message: `amount ${body.amount} does not match quantity × unit_price (${expected})` }],
    );
  }
}

// Amounts on an invoice with a live (stamped) CFDI are fiscally frozen — the
// XML on file with SAT is immutable, so growing the invoice would make the
// system disagree with the legal document. Cancel/substitute the CFDI first.
async function assertNoLiveCfdi(exec, invoiceId, remedy = 'Cancel or substitute the CFDI before modifying line items.') {
  const [rows] = await exec(
    // 'draft' freezes amounts too: its conceptos were derived from the current
    // line items, and it may be stamped at any moment.
    "SELECT id FROM cfdi_documents WHERE invoice_id = ? AND sat_status IN ('draft', 'vigente', 'cancel_pending') LIMIT 1",
    [invoiceId],
  );
  if (rows && rows[0]) {
    throw new AppError(
      `Invoice has a CFDI (draft or stamped) — amounts are fiscally frozen. ${remedy} An unstamped draft can be discarded.`,
      422, 'CFDI_STAMPED',
    );
  }
}

// Post-commit paid-status refresh is best-effort: the money is already
// durably committed, so a transient failure here must never turn the request
// into a 5xx (a retry would double-add the line). Worst case the invoice
// stays 'paid' until the next payment-side refresh touches it.
async function refreshPaidStatusBestEffort(invoiceId) {
  try {
    await billingService.refreshInvoicePaidStatus(invoiceId);
  } catch (err) {
    logger.warn({ err, invoiceId }, 'post-add-item paid-status refresh failed (non-fatal)');
  }
}

// ---------------------------------------------------------------------------
// Discounts. A discount is a line with a negative price that says why it was
// given and who gave it; the audit log records it too. Same guards as adding a
// line: not on a void or cancelled invoice, not once a CFDI exists. It cannot
// take the invoice below what has already been paid or credited against it.
// ---------------------------------------------------------------------------
router.post('/:id/discounts', requirePermission('invoices.update'), validate(discountSchema, { strip: true }), async (req, res, next) => {
  try {
    const conn = await db.getConnection();
    let item;
    let discount;
    try {
      await conn.beginTransaction();
      const exec = conn.execute.bind(conn);
      const [[invoice]] = await exec(
        `SELECT i.id, i.client_id, i.invoice_number, i.status, i.tax_rate, i.subtotal, i.total, i.currency,
                COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa
                           WHERE pa.invoice_id = i.id AND pa.deleted_at IS NULL), 0)
                  + ${creditAppliedSql('i')} AS covered
           FROM invoices i WHERE i.id = ? AND i.organization_id = ? AND i.deleted_at IS NULL FOR UPDATE`,
        [req.params.id, req.orgId],
      );
      if (!invoice) throw new NotFoundError('Invoice');
      assertInvoiceNotTerminal(invoice.status);
      await assertNoLiveCfdi(exec, invoice.id, 'Cancel or substitute the CFDI before giving a discount.');
      discount = documentDiscount.resolve(req.body, invoice.subtotal);
      const [ins] = await exec(
        `INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount, discount_reason, discount_by)
         VALUES (?, ?, 1, ?, ?, ?, ?)`,
        [invoice.id, documentDiscount.describe(req.body.label, discount.reason, 255), -discount.amount, -discount.amount,
          discount.reason, req.user?.id ?? null],
      );
      const delta = await billingService.applyLineItemToTotals(exec, invoice.id, invoice.tax_rate, -discount.amount);
      if (Number(invoice.total) + delta < Number(invoice.covered) - 0.005) {
        throw new ValidationError('This invoice already has more than that paid or credited against it; the discount would leave it overpaid.');
      }
      // The ledger was charged the full invoice; the discount gives that part back.
      await exec(
        `INSERT INTO client_balance_ledger
           (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
         VALUES (?, ?, 'credit', ?, ?, 'invoice', ?, ?, ?)`,
        [invoice.client_id, req.orgId, -delta, invoice.currency, invoice.id,
          ('Invoice ' + invoice.invoice_number + ' discount: ' + discount.reason).slice(0, 255), businessToday()],
      );
      [[item]] = await exec('SELECT * FROM invoice_items WHERE id = ? AND invoice_id = ? AND deleted_at IS NULL', [ins.insertId, invoice.id]);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    await auditLog.log({
      userId: req.user?.id, organizationId: req.orgId, action: 'create', tableName: 'invoice_items', recordId: item.id,
      newValues: { invoice_id: Number(req.params.id), discount: discount.amount, percent: discount.percent, reason: discount.reason },
    });
    // A smaller total can make a partly paid invoice fully paid.
    await refreshPaidStatusBestEffort(req.params.id);
    res.status(201).json({ data: item });
  } catch (err) { next(err); }
});

// Take a discount back: only a discount line can be removed this way.
router.delete('/:id/discounts/:itemId', requirePermission('invoices.update'), async (req, res, next) => {
  try {
    const conn = await db.getConnection();
    let item;
    try {
      await conn.beginTransaction();
      const exec = conn.execute.bind(conn);
      const [[invoice]] = await exec(
        'SELECT id, client_id, invoice_number, status, tax_rate, currency FROM invoices WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE',
        [req.params.id, req.orgId],
      );
      if (!invoice) throw new NotFoundError('Invoice');
      assertInvoiceNotTerminal(invoice.status);
      await assertNoLiveCfdi(exec, invoice.id, 'Cancel or substitute the CFDI before removing a discount.');
      [[item]] = await exec(
        'SELECT id, amount, discount_reason FROM invoice_items WHERE id = ? AND invoice_id = ? AND deleted_at IS NULL AND discount_reason IS NOT NULL',
        [req.params.itemId, invoice.id],
      );
      if (!item) throw new NotFoundError('Discount');
      await exec('UPDATE invoice_items SET deleted_at = NOW() WHERE id = ? AND invoice_id = ?', [item.id, invoice.id]);
      const delta = await billingService.applyLineItemToTotals(exec, invoice.id, invoice.tax_rate, -Number(item.amount));
      await exec(
        `INSERT INTO client_balance_ledger
           (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
         VALUES (?, ?, 'debit', ?, ?, 'invoice', ?, ?, ?)`,
        [invoice.client_id, req.orgId, delta, invoice.currency, invoice.id,
          ('Invoice ' + invoice.invoice_number + ' discount removed').slice(0, 255), businessToday()],
      );
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    await auditLog.log({
      userId: req.user?.id, organizationId: req.orgId, action: 'delete', tableName: 'invoice_items', recordId: item.id,
      oldValues: { invoice_id: Number(req.params.id), discount: -Number(item.amount), reason: item.discount_reason },
    });
    // A larger total can turn a paid invoice back into one that owes.
    await refreshPaidStatusBestEffort(req.params.id);
    res.status(204).end();
  } catch (err) { next(err); }
});

router.post('/:id/items', requirePermission('invoices.update'), validate(addInvoiceItem, { strip: false }), async (req, res, next) => {
  try {
    assertAmountMatchesLine(req.body);

    if (!req.body.inventory_item_id) {
      // Plain (non-inventory) path — transactional since the totals update
      // must be atomic with the item insert. Org-scoped + void-guarded,
      // mirroring the beforeUpdate INVOICE_VOID guard on PUT/PATCH.
      const conn = await db.getConnection();
      let item;
      try {
        await conn.beginTransaction();
        const [[invoice]] = await conn.execute(
          `SELECT id, client_id, invoice_number, status, tax_rate, total, currency
           FROM invoices WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
          [req.params.id, req.orgId],
        );
        if (!invoice) throw new NotFoundError('Invoice');
        assertInvoiceNotTerminal(invoice.status);
        await assertNoLiveCfdi(conn.execute.bind(conn), invoice.id);
        // URL id LAST: validate() does not strip undeclared keys, so a body
        // invoice_id used to override the org-verified invoice.
        item = await Invoice.addItem({ ...req.body, invoice_id: req.params.id }, conn.execute.bind(conn));
        await applyItemTotals(conn, invoice, req.orgId, req.body.amount);
        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
      // A grown total can turn a fully-paid invoice back into an underpaid
      // one — reuse the existing allocation-vs-total status refresh.
      await refreshPaidStatusBestEffort(req.params.id);
      return res.status(201).json({ data: item });
    }

    // Integer-quantity guard: invoice_items.quantity is DECIMAL(10,2) but
    // inventory_stock/inventory_transactions move whole units, so a
    // fractional quantity here (e.g. 1.5) would silently round on drawdown
    // below. Free-text/service lines (no inventory_item_id) keep fractional
    // quantities — this check only fires for inventory-linked lines.
    if (!Number.isInteger(req.body.quantity)) {
      throw new ValidationError(
        'quantity must be a whole number for inventory-linked line items',
        [{ field: 'quantity', message: 'Quantity must be an integer when inventory_item_id is set' }],
      );
    }

    const conn = await db.getConnection();
    let item;
    try {
      await conn.beginTransaction();

      // Org-scoped invoice lookup — also closes a pre-existing gap where this
      // route never verified the invoice belonged to the caller's org before
      // writing to it; needed here regardless to source client_id/invoice_number
      // for the ledger row. status drives the void guard below; FOR UPDATE
      // serializes concurrent adds for the totals recompute.
      const [[invoice]] = await conn.execute(
        `SELECT id, client_id, invoice_number, status, tax_rate, total, currency
         FROM invoices WHERE id = ? AND organization_id = ? AND deleted_at IS NULL FOR UPDATE`,
        [req.params.id, req.orgId],
      );
      if (!invoice) throw new NotFoundError('Invoice');
      assertInvoiceNotTerminal(invoice.status);
      await assertNoLiveCfdi(conn.execute.bind(conn), invoice.id);

      // Org-ownership check (mirrors Phase 1's checks in src/routes/inventory.js)
      // — 422 on cross-org/nonexistent, never a raw FK-violation 500.
      const [[invItem]] = await conn.execute(
        'SELECT id FROM inventory_items WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL',
        [req.body.inventory_item_id, req.orgId],
      );
      if (!invItem) {
        throw new ValidationError(
          'inventory_item_id does not reference a valid item for this organization',
          [{ field: 'inventory_item_id', message: 'Invalid or cross-organization inventory item' }],
        );
      }

      item = await Invoice.addItem({ ...req.body, invoice_id: req.params.id }, conn.execute.bind(conn));

      await inventoryDrawdownService.drawdownForSale(conn.execute.bind(conn), {
        orgId: req.orgId,
        itemId: req.body.inventory_item_id,
        quantity: req.body.quantity,
        unitPrice: req.body.unit_price,
        invoiceId: invoice.id,
        clientId: invoice.client_id,
        performedBy: req.user?.id,
        reference: invoice.invoice_number,
      });

      await applyItemTotals(conn, invoice, req.orgId, req.body.amount);

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    await refreshPaidStatusBestEffort(req.params.id);
    res.status(201).json({ data: item });
  } catch (err) {
    next(err);
  }
});

// Generate invoice — supports two modes:
//   Legacy: { contract_id }  → billing-period invoice for a single contract
//   Flexible: { client_id, items: [{type, ...}] } → multi-item invoice
router.post('/generate', requirePermission('invoices.create'), async (req, res, next) => {
  try {
    const { contract_id, client_id, items } = req.body;
    // "Use the customer's credit" (migration 012): on unless staff untick it.
    if (req.body.apply_credit !== undefined && typeof req.body.apply_credit !== 'boolean') {
      return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'apply_credit must be a boolean' } });
    }
    const useCredit = req.body.apply_credit !== false;

    // ----------------------------------------------------------------
    // LEGACY FORMAT: { contract_id }
    // ----------------------------------------------------------------
    if (contract_id && !client_id) {
      if (typeof contract_id !== 'number' || contract_id < 1) {
        return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'contract_id must be a positive number' } });
      }
      const [contracts] = await db.query(
        'SELECT * FROM contracts WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
        [contract_id, req.orgId],
      );
      if (!contracts[0]) {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Contract not found' } });
      }
      const contract = contracts[0];
      // No deleted_at filter: an EXISTING contract must keep billing even when its
      // plan has been archived (soft-deleted). New contracts on archived plans are
      // blocked at contract-creation time, not here.
      const [plans] = await db.query('SELECT * FROM plans WHERE id = ?', [contract.plan_id]);
      if (!plans[0]) {
        return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Plan not found' } });
      }
      const period = await billingService.generateBillingPeriod(contract);
      let invoice = await billingService.generateInvoice(period, contract, plans[0], req.orgId);
      let creditApplied = 0;
      if (useCredit) {
        creditApplied = (await clientCreditService.applyCreditQuietly({ orgId: req.orgId, clientId: invoice.client_id, actorUserId: req.user?.id ?? null })).applied;
        if (creditApplied > 0) invoice = await Invoice.findById(invoice.id, req.orgId);
      } else {
        await db.query('UPDATE invoices SET apply_client_credit = 0 WHERE id = ? AND organization_id = ? AND deleted_at IS NULL', [invoice.id, req.orgId]);
      }
      return res.status(201).json({ data: invoice, credit_applied: creditApplied });
    }

    // ----------------------------------------------------------------
    // FLEXIBLE FORMAT: { client_id, items: [{type, ...}] }
    // ----------------------------------------------------------------
    if (!client_id || !Array.isArray(items) || items.length === 0) {
      return res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Provide either contract_id (legacy) or client_id with a non-empty items array',
        },
      });
    }

    // Validate client belongs to org
    const [clientRows] = await db.query(
      'SELECT id FROM clients WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [client_id, req.orgId],
    );
    if (!clientRows[0]) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Client not found' } });
    }

    // Pre-process items (billing-period lookups happen outside the tx)
    const lineItems = [];
    const billingPeriodUpdates = []; // { periodId }
    const promoMonths = []; // contract ids whose promotion gave this invoice a discount
    // Default to the organization's currency (not a hardcoded 'USD') so a
    // product/custom-only invoice — one with no 'contract' line to pull a
    // plan currency from — still lands in the org's real currency. A
    // contract-charge item's plan currency, when present, still wins below.
    let currency = await Organization.getCurrency(req.orgId);
    let subtotal = 0;
    const contractIds = new Set(); // distinct contracts referenced by contract-charge items

    for (const item of items) {
      const type = item.type;

      if (type === 'contract') {
        if (!item.contract_id) {
          return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'contract_id is required for contract-charge items' } });
        }
        const [contractRows] = await db.query(
          'SELECT * FROM contracts WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
          [item.contract_id, req.orgId],
        );
        if (!contractRows[0]) {
          return res.status(404).json({ error: { code: 'NOT_FOUND', message: `Contract ${item.contract_id} not found` } });
        }
        const contract = contractRows[0];
        contractIds.add(contract.id);

        // No deleted_at filter: an existing contract bills against its plan even
        // when that plan has been archived (see the legacy path above).
        const [planRows] = await db.query('SELECT * FROM plans WHERE id = ?', [contract.plan_id]);
        if (!planRows[0]) {
          return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Plan not found for contract' } });
        }
        const plan = planRows[0];

        const period = await billingService.generateBillingPeriod(contract);
        // The install promotion of the contract lowers its first invoices; the
        // month is counted in the transaction of the invoice, further down.
        const promo = await promotionService.previewMonthlyPrice(db.query.bind(db), contract.id, parseFloat(contract.price_override || plan.price));
        const price = promo.price;
        if (promo.discount > 0) promoMonths.push(contract.id);
        const promoNote = promo.discount > 0 ? ` (${promo.name} ${promo.month}/${promo.months}: -${promo.discount.toFixed(2)})` : '';
        currency = plan.currency || currency;

        // DATE columns arrive as JS Date objects — String(d).slice(0,10) yields
        // "Wed Aug 12" (year lost, TZ-shifted); ISO-slice gives "2026-08-12".
        const periodStart = new Date(period.period_start).toISOString().slice(0, 10);
        const periodEnd = new Date(period.period_end).toISOString().slice(0, 10);
        lineItems.push({
          description: `${plan.name} — ${periodStart} to ${periodEnd}${promoNote}`,
          quantity: 1,
          unit_price: price,
          amount: price,
        });
        billingPeriodUpdates.push({ periodId: period.id });
        subtotal += price;
      } else if (type === 'product' || type === 'custom') {
        if (!item.description || String(item.description).trim() === '') {
          return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: 'description is required for product/custom items' } });
        }
        // unit_price OR amount (sibling-endpoint shape) — a supplied amount
        // used to be silently ignored, minting a legitimate-looking 0.00 line.
        const { qty, unitPrice: up, amount } = resolveLineItemPricing(item);

        // Optional stock link — 'product' lines only ('custom' free-text
        // lines are untouched, mirroring POST /invoices/:id/items and
        // POST /quotes/:id/items' identical inventory_item_id handling).
        // When set, this line's stock is drawn down in the SAME transaction
        // as the invoice + item INSERTs below (see the drawdownForSale call
        // in the item-insert loop further down).
        let inventoryItemId = null;
        if (type === 'product' && item.inventory_item_id) {
          // Integer-quantity guard: invoice_items.quantity is DECIMAL(10,2)
          // but inventory_stock/inventory_transactions move whole units —
          // mirrors POST /invoices/:id/items' identical guard.
          if (!Number.isInteger(qty)) {
            throw new ValidationError(
              'quantity must be a whole number for inventory-linked line items',
              [{ field: 'quantity', message: 'Quantity must be an integer when inventory_item_id is set' }],
            );
          }
          // Org-ownership check (mirrors POST /invoices/:id/items) — 422 on
          // cross-org/nonexistent, never a raw FK-violation deep inside the
          // transaction below.
          const [[invItem]] = await db.query(
            'SELECT id FROM inventory_items WHERE id = ? AND (organization_id = ? OR organization_id IS NULL) AND deleted_at IS NULL',
            [item.inventory_item_id, req.orgId],
          );
          if (!invItem) {
            throw new ValidationError(
              'inventory_item_id does not reference a valid item for this organization',
              [{ field: 'inventory_item_id', message: 'Invalid or cross-organization inventory item' }],
            );
          }
          inventoryItemId = item.inventory_item_id;
        }

        lineItems.push({
          description: String(item.description).trim(), quantity: qty, unit_price: up, amount,
          inventory_item_id: inventoryItemId,
        });
        subtotal += amount;
      } else {
        return res.status(422).json({ error: { code: 'VALIDATION_ERROR', message: `Unknown item type: ${type}` } });
      }
    }

    // Link the invoice to a contract only when every contract-charge line points
    // at the SAME single contract, so it shows in that contract's invoices. A
    // mixed-contract or contract-less (product/custom only) invoice stays unlinked.
    const invoiceContractId = contractIds.size === 1 ? [...contractIds][0] : null;

    // Resolve tax: client exemption > org default > MX 16% net (shared resolver).
    const tax = await billingService.resolveTaxContext(db.query, {
      orgId: req.orgId, clientId: client_id,
    });
    const taxPct = tax.rate;
    const taxRate = tax.taxRateId ? { id: tax.taxRateId } : null;
    subtotal = Math.round(subtotal * 100) / 100;
    const taxAmount = Math.round(subtotal * taxPct * 100) / 100;
    const total = Math.round((subtotal + taxAmount) * 100) / 100;

    // Create invoice in a transaction
    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();

      // Atomic per-org sequence (migration 381) — race-free under concurrent
      // invoice generation for the same org.
      const invoiceNumber = await billingService.nextInvoiceNumber(conn, req.orgId);

      const dueDate = addDays(new Date(), 15);

      const [invResult] = await conn.execute(
        `INSERT INTO invoices
           (organization_id, client_id, contract_id, invoice_number, subtotal, tax_amount, total,
            currency, tax_rate, tax_rate_id, due_date, status, issue_date, apply_client_credit)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'issued', ?, ?)`,
        [req.orgId, client_id, invoiceContractId, invoiceNumber, subtotal, taxAmount, total,
          currency, taxPct, taxRate?.id || null, dueDate, businessToday(), useCredit ? 1 : 0],
      );
      const invoiceId = invResult.insertId;

      for (const li of lineItems) {
        await conn.execute(
          'INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, amount, inventory_item_id) VALUES (?, ?, ?, ?, ?, ?)',
          [invoiceId, li.description, li.quantity, li.unit_price, li.amount, li.inventory_item_id || null],
        );

        // Stock drawdown for a linked product line — runs on the SAME
        // transaction connection as the invoice + item INSERTs (mirrors
        // POST /quotes/:id/convert-to-invoice's inline pattern), so a
        // drawdown failure (e.g. no warehouse configured for the org) rolls
        // back the whole generate — never an invoice with no matching stock
        // movement.
        if (li.inventory_item_id) {
          await inventoryDrawdownService.drawdownForSale(conn.execute.bind(conn), {
            orgId: req.orgId,
            itemId: li.inventory_item_id,
            quantity: li.quantity,
            unitPrice: li.unit_price,
            invoiceId,
            clientId: client_id,
            performedBy: req.user?.id,
            reference: invoiceNumber,
          });
        }
      }

      // A month already used by another invoice in the meantime means this
      // one was priced on stale terms: refuse it and let the caller retry.
      for (const contractId of promoMonths) {
        if (!await promotionService.useMonth(conn.execute.bind(conn), contractId)) {
          throw new ValidationError('The promotion of this contract changed while the invoice was being prepared; please retry');
        }
      }

      for (const bp of billingPeriodUpdates) {
        await conn.execute(
          "UPDATE billing_periods SET status = 'invoiced', invoice_id = ? WHERE id = ?",
          [invoiceId, bp.periodId],
        );
      }

      await conn.execute(
        `INSERT INTO client_balance_ledger
           (client_id, organization_id, entry_type, amount, currency, reference_type, reference_id, description, entry_date)
         VALUES (?, ?, 'debit', ?, ?, 'invoice', ?, ?, ?)`,
        [client_id, req.orgId, total, currency, invoiceId, `Invoice ${invoiceNumber}`, businessToday()],
      );

      await conn.commit();
      let invoice = await Invoice.findById(invoiceId, req.orgId);
      await businessEvents.emitInvoiceCreated(req.orgId, invoice);
      // The client's credit pays it now, before anyone stamps it (a covered
      // invoice is stamped PUE), unless staff unticked "Use the customer's credit".
      let creditApplied = 0;
      if (useCredit) {
        creditApplied = (await clientCreditService.applyCreditQuietly({ orgId: req.orgId, clientId: client_id, actorUserId: req.user?.id ?? null })).applied;
        if (creditApplied > 0) invoice = await Invoice.findById(invoiceId, req.orgId);
      }
      return res.status(201).json({ data: invoice, credit_applied: creditApplied });
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    next(err);
  }
});

// Invoice payments
router.get('/:id/payments', requirePermission('payments.view'), async (req, res, next) => {
  try {
    await Invoice.findByIdOrFail(req.params.id, req.orgId);
    const rows = await Invoice.getAppliedPayments(req.params.id, req.orgId);
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Thermal receipt — plain-text monospaced format for 58mm or 80mm printers
router.get('/:id/receipt', requirePermission('invoices.view'), async (req, res, next) => {
  try {
    const thermalReceiptService = require('../services/thermalReceiptService');
    const widthStr = req.query.width;
    const width = widthStr === '58' ? 32 : 48; // 58mm → 32 chars, 80mm → 48 chars (default)
    const text = await thermalReceiptService.generateInvoiceThermalReceipt(
      parseInt(req.params.id, 10),
      { width, orgId: req.orgId },
    );
    res.set('Content-Type', 'text/plain; charset=utf-8');
    res.send(text);
  } catch (err) {
    next(err);
  }
});

// Send invoice email with PDF attachment to the client
// Sending mail to the client is a mutation, not a read: readonly holds every
// *.view slug and could email invoices to any client (FE-13).
router.post('/:id/send-email', requirePermission('invoices.update'), async (req, res, next) => {
  try {
    const invoiceId = parseInt(req.params.id, 10);
    const pdfService = require('../services/pdfService');
    const messageOutbox = require('../services/messageOutbox');
    const templates = require('../views/emailTemplates');

    const [rows] = await db.query(
      `SELECT i.*,
              cl.name AS client_name, cl.email AS client_email,
              o.name AS org_name
       FROM invoices i
       LEFT JOIN clients cl ON cl.id = i.client_id
                           AND cl.organization_id <=> i.organization_id
       LEFT JOIN organizations o ON o.id = i.organization_id
       WHERE i.id = ? AND i.organization_id <=> ? AND i.deleted_at IS NULL`,
      [invoiceId, req.orgId],
    );
    const invoice = rows[0];
    if (!invoice) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Invoice not found' } });
    if (!invoice.client_email) return res.status(422).json({ error: { code: 'NO_EMAIL', message: 'Client has no email address' } });

    const locale = req.query.locale || 'en';
    const buffer = await pdfService.generateInvoicePdf(invoiceId, { locale, orgId: req.orgId });

    const [itemRows] = await db.query(
      'SELECT description, amount FROM invoice_items WHERE invoice_id = ? AND deleted_at IS NULL',
      [invoiceId],
    );

    const template = templates.invoiceEmail({
      clientName: invoice.client_name,
      orgName: invoice.org_name,
      invoiceNumber: invoice.invoice_number,
      total: invoice.total,
      currency: invoice.currency,
      dueDate: invoice.due_date ? new Date(invoice.due_date).toISOString().slice(0, 10) : '',
      items: itemRows,
    });

    // Through the outbox, delivered now (ASY-33); if the mail server cannot
    // take it yet the outbox retries it (202).
    const result = await messageOutbox.sendEmailNow({
      organizationId: invoice.organization_id,
      clientId: invoice.client_id,
      messageClass: 'transactional',
      emailFunction: 'billing',
      to: invoice.client_email,
      subject: template.subject,
      html: template.html,
      attachments: [{ filename: `invoice-${invoice.invoice_number || invoiceId}.pdf`, content: buffer }],
      sourceType: 'invoice', sourceId: Number(invoiceId),
    });
    if (result.status === 'queued') {
      return res.status(202).json({ message: 'Invoice queued; delivery will be retried', to: invoice.client_email, outbox_id: result.id });
    }
    if (result.status !== 'sent') {
      return res.status(502).json({ error: { code: 'EMAIL_FAILED', message: result.error || 'Failed to send email' } });
    }

    res.json({ message: 'Invoice sent', to: invoice.client_email });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
