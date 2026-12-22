// =============================================================================
// VigaBSS 5.0 — Client Routes
// =============================================================================

const { Router } = require('express');
const Client = require('../models/Client');
const Organization = require('../models/Organization');
const ClientBalanceLedger = require('../models/ClientBalanceLedger');
const { crudController } = require('../controllers/crudController');
const { authenticate } = require('../middleware/auth');
const { orgScope } = require('../middleware/orgScope');
const { requirePermission, userHasPermission } = require('../middleware/rbac');
const { validate } = require('../middleware/validate');
const { createClient, updateClient, patchClient, createContact, updateMxProfile, setCustomField, mergeClient, geocodeClient } = require('../middleware/schemas/clients');
const { httpCache, bustCache } = require('../middleware/httpCache');
const { ValidationError, NotFoundError, AppError } = require('../utils/errors');
const { quotaCheck } = require('../middleware/checkQuota');
const { uploadClientDocument, STORAGE_ROOT } = require('../middleware/upload');
const paymentAllocationService = require('../services/paymentAllocationService');
const auditLog = require('../services/auditLog');
const path = require('path');
const fs = require('fs');
const db = require('../config/database');
const clientLabelService = require('../services/clientLabelService');
const { setClientLabels } = require('../middleware/schemas/clientLabels');
const { creditAppliedSql } = require('../utils/invoiceBalance');

const router = Router();

/**
 * Setting a client's tax/IVA exemption needs `clients.tax_exemption`, not the
 * broad `clients.update` (migration 435).
 *
 * The flag is not cosmetic: it changes what the CFDI declares — an exempt
 * client stamps ObjetoImp='02' with a TipoFactor='Exento' traslado instead of a
 * rated one — so a wrongly-set exemption files an incorrect fiscal document
 * with SAT, correctable only by cancelling and re-issuing. Migration 119 grants
 * `clients.update` to SUPPORT, so before this any support agent could do it.
 *
 * Compared by VALUE, not presence. The client form re-sends the whole record on
 * save, so a presence check would 403 a support agent editing a phone number on
 * any client that happens to be exempt.
 *
 * userHasPermission is used rather than requirePermission middleware because
 * the check is conditional on the body actually changing the flag — a
 * route-level guard would reject every ordinary client edit by anyone without
 * the slug. It returns true for legacy users.role='admin', matching rbac.js.
 */
const TAX_EXEMPTION_FIELDS = ['tax_exempt', 'tax_exempt_reason'];

function sameExemptionValue(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) {
    // MySQL round-trips booleans as 0/1 and an unset reason as NULL; treat
    // null/undefined/'' as equivalent so "no reason" never reads as a change.
    return (a ?? '') === (b ?? '');
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return Boolean(a) === Boolean(b);
  return String(a) === String(b);
}

async function assertMayChangeTaxExemption(old, req) {
  const body = req.body || {};
  const changed = TAX_EXEMPTION_FIELDS.filter(
    f => body[f] !== undefined && !sameExemptionValue(body[f], old[f]),
  );
  if (changed.length === 0) return;

  if (!await userHasPermission(req, 'clients.tax_exemption')) {
    throw new AppError(
      'Changing a client\'s tax exemption requires the clients.tax_exemption permission — it changes what the CFDI declares to SAT.',
      403, 'TAX_EXEMPTION_FORBIDDEN',
    );
  }
}

// POST /clients took tax_exempt from the body unchecked, so a holder of
// clients.create without clients.tax_exemption could create an exempt client
// (TNA-27). A new client starts non-exempt; setting it needs the same slug.
// A client created without an explicit locale takes its organization's: an MX
// ISP's subscribers need the MX rules (border-region IVA, CFDI), and defaulting
// them to 'global' left every client without them unless staff changed the
// field each time. Lead conversion already did this.
async function defaultLocaleToOrganization(req) {
  if (req.body.locale !== undefined && req.body.locale !== null) return;
  req.body.locale = await Organization.getLocale(req.orgId);
}

async function assertMayCreateTaxExempt(req) {
  const body = req.body || {};
  const sets = (body.tax_exempt !== undefined && body.tax_exempt !== null && Boolean(body.tax_exempt) && body.tax_exempt !== '0')
    || (typeof body.tax_exempt_reason === 'string' && body.tax_exempt_reason.trim() !== '');
  if (!sets) return;
  if (!await userHasPermission(req, 'clients.tax_exemption')) {
    throw new AppError(
      'Creating a tax-exempt client requires the clients.tax_exemption permission — it changes what the CFDI declares to SAT.',
      403, 'TAX_EXEMPTION_FORBIDDEN',
    );
  }
}

// DAL-03: archiving (soft-deleting) a client used to leave everything running:
// contracts kept their service and kept being invoiced, autopay kept charging
// the saved card and late fees kept accruing — while the client was locked
// out of the portal and its notices were suppressed. Refuse the archive until
// service is ended, the balance is settled and autopay is off, the same way a
// live contract cannot be deleted.
async function assertClientCanBeArchived(client, req, exec) {
  const [[contracts]] = await exec(
    `SELECT COUNT(*) AS n FROM contracts
      WHERE client_id = ? AND organization_id <=> ? AND deleted_at IS NULL
        AND status IN ('pending', 'active', 'suspended')`,
    [client.id, req.orgId],
  );
  const [[invoices]] = await exec(
    `SELECT COUNT(*) AS n FROM invoices i
      WHERE i.client_id = ? AND i.organization_id <=> ? AND i.deleted_at IS NULL
        AND i.status IN ('issued', 'sent', 'overdue')
        AND i.total - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa
                                 WHERE pa.invoice_id = i.id AND pa.deleted_at IS NULL), 0)
                    - ${creditAppliedSql('i')} > 0.005`,
    [client.id, req.orgId],
  );
  const [[profiles]] = await exec(
    `SELECT COUNT(*) AS n FROM recurring_payment_profiles
      WHERE client_id = ? AND organization_id <=> ? AND status = 'active' AND deleted_at IS NULL`,
    [client.id, req.orgId],
  );
  const blockers = [];
  if (Number(contracts.n) > 0) {
    blockers.push({ field: 'contracts', message: `${contracts.n} contract(s) are pending, active or suspended — cancel or terminate them first` });
  }
  if (Number(invoices.n) > 0) {
    blockers.push({ field: 'invoices', message: `${invoices.n} invoice(s) still have a balance due — settle, credit or void them first` });
  }
  if (Number(profiles.n) > 0) {
    blockers.push({ field: 'recurring_payment_profiles', message: 'Autopay is active — remove the saved payment method first' });
  }
  if (blockers.length) {
    const err = new AppError(
      'This client cannot be archived while it has live service, money owed or active autopay.',
      422, 'CLIENT_HAS_OPEN_ACCOUNT',
    );
    err.details = blockers;
    throw err;
  }
}

// A WhatsApp binding speaks for the client: it ends when the contact details
// it was verified against change, or when the client is made inactive or
// archived (SUP-04). Revoked before the write commits — if the write then
// fails, the subscriber only has to link the number again.
const sameContact = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

async function revokeWhatsappOnContactChange(old, req) {
  const body = req.body || {};
  const reason = (body.phone !== undefined && !sameContact(body.phone, old.phone)) ? 'phone_changed'
    : (body.email !== undefined && !sameContact(body.email, old.email)) ? 'email_changed'
      : (body.status === 'inactive' && old.status !== 'inactive') ? 'client_inactive'
        : null;
  if (reason) {
    await require('../services/whatsappService').revokeClientLinks({ clientId: old.id, organizationId: req.orgId ?? null, reason });
  }
}

const ctrl = crudController(Client, {
  cacheResource: 'clients',
  beforeCreate: async (req) => {
    await assertMayCreateTaxExempt(req);
    await defaultLocaleToOrganization(req);
  },
  beforeUpdate: async (old, req, exec) => {
    await assertMayChangeTaxExemption(old, req, exec);
    await revokeWhatsappOnContactChange(old, req);
  },
  beforeDelete: async (client, req, exec) => {
    await assertClientCanBeArchived(client, req, exec);
    await require('../services/whatsappService').revokeClientLinks({
      clientId: client.id, organizationId: req.orgId ?? null, reason: 'client_archived',
    });
  },
});

router.use(authenticate);
router.use(orgScope);

// List clients with optional free-text search (partial name/email/phone, exact
// numeric id) and a client_group_id filter. Falls back to identical behaviour to
// the generic list when neither is supplied.
// Allowlist of own-table columns that are safe to sort by.
const CLIENT_SORTABLE = ['id', 'name', 'email', 'phone', 'client_type', 'status', 'created_at', 'updated_at'];

router.get('/', requirePermission('clients.view'), httpCache('clients', 60), async (req, res, next) => {
  try {
    const { search, client_group_id, label_id, ids, page = 1, limit = 50, include_deleted, order_by, order } = req.query;
    const conditions = [];
    const params = [];
    if (Client.hasOrgScope && req.orgId) {
      conditions.push('c.organization_id = ?');
      params.push(req.orgId);
    }
    if (include_deleted !== 'true') conditions.push('c.deleted_at IS NULL');

    const term = typeof search === 'string' ? search.trim() : '';
    if (term) {
      // Partial match on name/email/phone; exact match on the numeric id.
      conditions.push('(c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR CAST(c.id AS CHAR) = ?)');
      params.push(`%${term}%`, `%${term}%`, `%${term}%`, term);
    }
    if (client_group_id) {
      conditions.push('c.client_group_id = ?');
      params.push(client_group_id);
    }
    // Clients that carry this label (migration 060).
    if (label_id) {
      conditions.push('EXISTS (SELECT 1 FROM client_label_assignments cla WHERE cla.client_id = c.id AND cla.label_id = ? AND cla.organization_id <=> c.organization_id)');
      params.push(label_id);
    }
    // ids=1,2,3: the names for the rows a list page is showing (FE-04). Pages
    // built id->name maps from one capped page of clients, so any client
    // outside the newest 100 showed as a bare id.
    if (typeof ids === 'string' && ids.trim()) {
      const idList = [...new Set(ids.split(',').map(v => Number(v.trim())))]
        .filter(n => Number.isSafeInteger(n) && n > 0)
        .slice(0, 100);
      if (!idList.length) return res.json({ data: [], meta: { total: 0, page: 1, limit: 100 } });
      conditions.push(`c.id IN (${idList.map(() => '?').join(', ')})`);
      params.push(...idList);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(1, parseInt(limit, 10) || 50), 100);
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeOffset = (safePage - 1) * safeLimit;

    // Validate order_by against the allowlist to prevent SQL injection;
    // fall back to created_at if the supplied value is not in the list.
    const safeOrderBy = CLIENT_SORTABLE.includes(order_by) ? order_by : 'created_at';
    const safeOrder = order === 'ASC' ? 'ASC' : 'DESC';

    // Resolve the account-group name server-side (LEFT JOIN) so the UI doesn't
    // depend on a capped client-side group list. LIMIT/OFFSET inlined as validated
    // ints (never bound — mysqld_stmt_execute rejects placeholder LIMIT); all
    // filter VALUES stay bound.
    const [rows] = await db.query(
      `SELECT c.*, cg.name AS client_group_name
         FROM clients c
         LEFT JOIN client_groups cg ON cg.id = c.client_group_id AND cg.deleted_at IS NULL
         ${where} ORDER BY c.${safeOrderBy} ${safeOrder} LIMIT ${safeLimit} OFFSET ${safeOffset}`,
      params,
    );
    const [[{ total }]] = await db.query(
      `SELECT COUNT(*) AS total FROM clients c ${where}`,
      params,
    );

    // Each row carries its labels, so the list can show them.
    const labels = await clientLabelService.forClients(req.orgId, rows.map(r => r.id));
    res.json({
      data: rows.map(r => ({ ...r, labels: labels.get(Number(r.id)) || [] })),
      meta: { total, page: safePage, limit: safeLimit, totalPages: Math.ceil(total / safeLimit) },
    });
  } catch (err) {
    next(err);
  }
});
// The labels a client carries, and replacing them with a new set.
router.get('/:id/labels', requirePermission('clients.view'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    res.json({ data: (await clientLabelService.forClients(req.orgId, [req.params.id])).get(Number(req.params.id)) || [] });
  } catch (err) { next(err); }
});
router.put('/:id/labels', requirePermission('clients.update'), validate(setClientLabels, { strip: true }), async (req, res, next) => {
  try {
    const labels = await clientLabelService.setForClient(req.orgId, req.params.id, req.body.label_ids);
    await bustCache(req.orgId, 'clients');
    await auditLog.log({
      userId: req.user?.id, organizationId: req.orgId, action: 'update', tableName: 'client_label_assignments',
      recordId: Number(req.params.id), newValues: { label_ids: labels.map(l => l.id) },
    });
    res.json({ data: labels });
  } catch (err) { next(err); }
});
router.get('/:id', requirePermission('clients.view'), ctrl.get);
router.post('/', requirePermission('clients.create'), quotaCheck('clients'), validate(createClient, { strip: false }), ctrl.create);
router.put('/:id', requirePermission('clients.update'), validate(updateClient, { strip: false }), ctrl.update);
router.patch('/:id', requirePermission('clients.update'), validate(patchClient, { strip: false }), ctrl.partialUpdate);
router.delete('/:id', requirePermission('clients.delete'), ctrl.destroy);
router.post('/:id/restore', requirePermission('clients.update'), ctrl.restore);

// Contacts sub-routes. contacts has no organization_id of its own, so both
// routes prove the parent client belongs to the caller's org first (404
// otherwise) — they used to read and write by client id alone.
router.get('/:id/contacts', requirePermission('clients.view'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const contacts = await Client.getContacts(req.params.id, req.orgId);
    res.json({ data: contacts });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/contacts', requirePermission('clients.update'), validate(createContact, { strip: false }), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);  // 404s if the client isn't in this org
    const { name, email, phone, role } = req.body;
    // The contacts table stores first_name + last_name (both NOT NULL), but the
    // UI sends a single `name`. Insert into `name` failed with "Unknown column".
    // Split on the first space ("Ada Lovelace" -> 'Ada','Lovelace'); a single-word
    // name keeps last_name = '' (the GraphQL Contact.name resolver recombines them).
    const fullName = String(name || '').trim();
    const sep = fullName.indexOf(' ');
    const firstName = sep === -1 ? fullName : fullName.slice(0, sep);
    const lastName = sep === -1 ? '' : fullName.slice(sep + 1).trim();
    const [result] = await db.query(
      'INSERT INTO contacts (client_id, first_name, last_name, email, phone, role) VALUES (?, ?, ?, ?, ?, ?)',
      [req.params.id, firstName, lastName, email || null, phone || null, role || null],
    );
    const [rows] = await db.query('SELECT * FROM contacts WHERE id = ?', [result.insertId]);
    res.status(201).json({ data: rows[0] });
  } catch (err) {
    next(err);
  }
});

// Soft-delete a client contact.
router.delete('/:id/contacts/:contactId', requirePermission('clients.update'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);  // 404s if the client isn't in this org
    const [result] = await db.query(
      'UPDATE contacts SET deleted_at = NOW() WHERE id = ? AND client_id = ? AND deleted_at IS NULL',
      [req.params.contactId, req.params.id],
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Contact not found' } });
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// MX Profile sub-routes.
// SECURITY: getMxProfile queries client_mx_profiles by client_id alone, so
// without the org-ownership check first, any caller with clients.view could
// read (or with clients.update, overwrite) another org's client RFC/CURP by
// iterating ids — a cross-tenant PII leak. findByIdOrFail 404s foreign ids.
router.get('/:id/mx-profile', requirePermission('clients.view'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const profile = await Client.getMxProfile(req.params.id, req.orgId);
    res.json({ data: profile });
  } catch (err) {
    next(err);
  }
});

router.put('/:id/mx-profile', requirePermission('clients.update'), validate(updateMxProfile, { strip: false }), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    // curp is optional — an absent key destructures to undefined, and mysql2
    // rejects undefined bind params outright (500). Normalize to NULL.
    const { rfc, curp = null, razon_social, regimen_fiscal, codigo_postal_fiscal } = req.body;
    // The generic RFC is General Public by definition: it cannot ask for
    // invoices in its own name. Left out of the request, the choice is kept.
    const generic = rfc === 'XAXX010101000';
    const wantsCfdi = generic ? 0 : (req.body.wants_cfdi === undefined ? null : (req.body.wants_cfdi ? 1 : 0));
    const existing = await Client.getMxProfile(req.params.id, req.orgId);

    if (existing) {
      await db.query(
        `UPDATE client_mx_profiles SET rfc = ?, curp = ?, razon_social = ?,
         regimen_fiscal = ?, codigo_postal_fiscal = ?, wants_cfdi = COALESCE(?, wants_cfdi)
         WHERE client_id = ? AND deleted_at IS NULL`,
        [rfc, curp, razon_social, regimen_fiscal, codigo_postal_fiscal, wantsCfdi, req.params.id],
      );
    } else {
      await db.query(
        `INSERT INTO client_mx_profiles (client_id, rfc, curp, razon_social, regimen_fiscal, codigo_postal_fiscal, wants_cfdi)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [req.params.id, rfc, curp, razon_social, regimen_fiscal, codigo_postal_fiscal, wantsCfdi || 0],
      );
    }

    const profile = await Client.getMxProfile(req.params.id, req.orgId);
    res.json({ data: profile });
  } catch (err) {
    next(err);
  }
});

// Client contracts
router.get('/:id/contracts', requirePermission('contracts.view'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM contracts WHERE client_id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Client invoices
router.get('/:id/invoices', requirePermission('invoices.view'), async (req, res, next) => {
  try {
    const [rows] = await db.query(
      'SELECT * FROM invoices WHERE client_id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Client's payable open invoices with a computed, live balance_due — the data
// source for RecordPaymentModal's invoice checklist (auto-fill amount +
// FIFO order preview). Shared query with POST /payments/:id/allocate-auto
// (src/services/paymentAllocationService.js) so what the checklist shows is
// exactly what gets paid first.
// Invoice the client's coming months with the credit it holds: a payment
// recorded with nothing to pay it against is money paid ahead
// (services/billAheadService.js). The same runs on its own after a payment is
// applied; this is for the payment that had no invoice to apply to.
router.post('/:id/bill-ahead', requirePermission('payments.create'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const result = await require('../services/billAheadService').billAhead({
      orgId: req.orgId, clientId: Number(req.params.id), actorUserId: req.user?.id ?? null,
    });
    res.json({ data: { invoices: result.invoices, applied: result.applied } });
  } catch (err) { next(err); }
});

router.get('/:id/open-invoices', requirePermission('invoices.view'), async (req, res, next) => {
  try {
    const rows = await paymentAllocationService.getInvoicesWithBalance(
      db.query.bind(db), req.orgId, req.params.id, null, false,
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// Client balance ledger: what the client owes is billing data, so seeing the
// client is not enough (a technician sees clients and no balances).
router.get('/:id/balance-ledger', requirePermission('invoices.view'), async (req, res, next) => {
  try {
    // running_balance is computed on read: the stored column is left at 0.00 by
    // the amount-based writers (invoice/payment/credit_note/gateway); only the
    // refund path sets debit/credit. The signed expression reconciles both.
    const signed = ClientBalanceLedger.signedAmountSql;
    const [rows] = await db.query(
      `SELECT id, organization_id, client_id, entry_type, amount, currency,
              reference_type, reference_id, description, created_at,
              SUM(${signed}) OVER (ORDER BY created_at, id) AS running_balance
         FROM client_balance_ledger
        WHERE client_id = ? AND organization_id = ?
        ORDER BY created_at DESC, id DESC`,
      [req.params.id, req.orgId],
    );
    // Current balance = running_balance of the most-recent entry (rows are DESC).
    const balance = rows.length ? String(rows[0].running_balance) : '0';
    res.json({ data: rows, meta: { balance } });
  } catch (err) { next(err); }
});

// Client activity timeline — unified interactions/tickets/payments/emails/SMS feed (§1.3)
router.get('/:id/timeline', requirePermission('clients.view'), async (req, res, next) => {
  try {
    const interactionService = require('../services/interactionService');
    const { userHasPermission } = require('../middleware/rbac');

    // Prove the client is this tenant's before assembling anything about them.
    // Every branch of the timeline query carries its own org predicate, but
    // relying on five separate predicates staying correct is how the email_logs
    // branch came to be missing one for however long since migration 386 — and
    // the symptom was a 200 with a partly-populated timeline rather than a 404,
    // which reads as "this client has little history" rather than as a refusal.
    await Client.findByIdOrFail(req.params.id, req.orgId);

    const timeline = await interactionService.activityTimeline(req.params.id, req.orgId, {
      limit: req.query.limit,
      // Billing-category tickets are gated by tickets.view_billing (mig 394)
      includeBillingTickets: await userHasPermission(req, 'tickets.view_billing'),
      includePayments: await userHasPermission(req, 'payments.view'),
    });
    res.json({ data: timeline });
  } catch (err) { next(err); }
});

// Set / reset portal password for a client (admin action)
router.put('/:id/portal-password', requirePermission('clients.update'), async (req, res, next) => {
  try {
    const { password } = req.body;
    if (!password || typeof password !== 'string' || password.length < 8) {
      throw new ValidationError('password must be at least 8 characters');
    }
    const portalAuthService = require('../services/portalAuthService');
    // Verify this client belongs to this org
    const [rows] = await db.query(
      'SELECT id FROM clients WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
      [req.params.id, req.orgId],
    );
    if (!rows[0]) throw new NotFoundError('Client');

    await portalAuthService.setPassword(req.params.id, password);
    // Portal login picks the account by password when an email is shared
    // across clients (WHK-10): tell staff, so each account keeps a distinct
    // password. The count spans the install — portal login does too.
    const [[shared]] = await db.query(
      `SELECT COUNT(*) AS n FROM clients c
        JOIN clients me ON me.id = ?
       WHERE c.email = me.email AND c.id <> me.id AND c.deleted_at IS NULL AND c.portal_password_hash IS NOT NULL`,
      [req.params.id],
    );
    const others = Number(shared?.n || 0);
    res.json({
      message: 'Portal password updated',
      ...(others > 0 ? { warning: `This email is also used by ${others} other portal account(s); give each a different password so login can tell them apart.` } : {}),
    });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Custom fields (unlimited key/value pairs) — §1.1
// ---------------------------------------------------------------------------
router.get('/:id/custom-fields', requirePermission('clients.view'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const fields = await Client.getCustomFields(req.params.id, req.orgId);
    res.json({ data: fields });
  } catch (err) { next(err); }
});

router.put('/:id/custom-fields', requirePermission('clients.update'), validate(setCustomField, { strip: false }), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const field = await Client.setCustomField(req.params.id, req.body.field_key, req.body.field_value ?? null, req.orgId);
    await bustCache(req.orgId, 'clients');
    res.json({ data: field });
  } catch (err) { next(err); }
});

router.delete('/:id/custom-fields/:key', requirePermission('clients.update'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const removed = await Client.deleteCustomField(req.params.id, req.params.key, req.orgId);
    if (!removed) throw new NotFoundError('Custom field');
    await bustCache(req.orgId, 'clients');
    res.status(204).send();
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// ID documents / photos (INE, passport, etc.) — §1.1 — backed by files table
// ---------------------------------------------------------------------------
router.get('/:id/documents', requirePermission('clients.view'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const docs = await Client.getDocuments(req.params.id, req.orgId);
    res.json({ data: docs });
  } catch (err) { next(err); }
});

router.post('/:id/documents', requirePermission('clients.update'), (req, res, next) => {
  uploadClientDocument(req, res, async (err) => {
    if (err) {
      return res.status(422).json({ error: { code: 'UPLOAD_ERROR', message: err.message } });
    }
    if (!req.file) {
      return res.status(422).json({ error: { code: 'UPLOAD_ERROR', message: 'No file provided' } });
    }
    try {
      await Client.findByIdOrFail(req.params.id, req.orgId);
      const category = req.body.category === 'notification_log' ? 'notification_log' : 'client_file';
      const relPath = path.relative(STORAGE_ROOT, req.file.path);
      const [result] = await db.query(
        `INSERT INTO files (entity_type, entity_id, category, file_name, file_path, file_size, mime_type, uploaded_by, notes)
         VALUES ('client', ?, ?, ?, ?, ?, ?, ?, ?)`,
        [req.params.id, category, req.file.originalname, relPath, req.file.size, req.file.mimetype, req.user?.id || null, req.body.notes || null],
      );
      const [rows] = await db.query('SELECT * FROM files WHERE id = ?', [result.insertId]);
      res.status(201).json({ data: rows[0] });
    } catch (createErr) {
      // Best-effort cleanup of the orphaned upload if the DB insert failed.
      try { if (req.file) fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      next(createErr);
    }
  });
});

router.get('/:id/documents/:fileId/download', requirePermission('clients.view'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const [rows] = await db.query(
      'SELECT * FROM files WHERE id = ? AND entity_type = \'client\' AND entity_id = ? AND deleted_at IS NULL',
      [req.params.fileId, req.params.id],
    );
    const file = rows[0];
    if (!file) throw new NotFoundError('Document');
    const filePath = path.join(STORAGE_ROOT, file.file_path || '');
    if (!file.file_path || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'File not found on disk' } });
    }
    res.download(filePath, file.file_name);
  } catch (err) { next(err); }
});

router.delete('/:id/documents/:fileId', requirePermission('clients.update'), async (req, res, next) => {
  try {
    await Client.findByIdOrFail(req.params.id, req.orgId);
    const [result] = await db.query(
      'UPDATE files SET deleted_at = NOW() WHERE id = ? AND entity_type = \'client\' AND entity_id = ? AND deleted_at IS NULL',
      [req.params.fileId, req.params.id],
    );
    if (result.affectedRows === 0) throw new NotFoundError('Document');
    res.status(204).send();
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Geocoding — resolve the service address to GPS coordinates — §1.1
// ---------------------------------------------------------------------------
router.post('/:id/geocode', requirePermission('clients.update'), validate(geocodeClient, { strip: false }), async (req, res, next) => {
  try {
    const client = await Client.findByIdOrFail(req.params.id, req.orgId);
    const { geocodeAddress } = require('../services/geocodingService');
    const source = {
      address: req.body.address ?? client.address,
      city: req.body.city ?? client.city,
      state: req.body.state ?? client.state,
      zip_code: req.body.zip_code ?? client.zip_code,
      country: req.body.country ?? client.country,
    };
    const result = await geocodeAddress(source);
    const updated = await Client.update(
      req.params.id,
      { latitude: result.latitude, longitude: result.longitude, geocoded_at: new Date() },
      req.orgId,
    );
    await bustCache(req.orgId, 'clients');
    res.json({ data: updated, geocode: result });
  } catch (err) { next(err); }
});

// ---------------------------------------------------------------------------
// Duplicate detection & account merging — §1.1
// ---------------------------------------------------------------------------
// Global scan: find clients matching the supplied email/phone/tax_id.
router.get('/duplicates/scan', requirePermission('clients.view'), async (req, res, next) => {
  try {
    const { email, phone, tax_id } = req.query;
    const matches = await Client.findDuplicates({ email, phone, tax_id, orgId: req.orgId });
    res.json({ data: matches });
  } catch (err) { next(err); }
});

// Per-client: find other clients that look like duplicates of :id.
router.get('/:id/duplicates', requirePermission('clients.view'), async (req, res, next) => {
  try {
    const client = await Client.findByIdOrFail(req.params.id, req.orgId);
    const matches = await Client.findDuplicates({
      email: client.email,
      phone: client.phone,
      tax_id: client.tax_id,
      excludeId: client.id,
      orgId: req.orgId,
    });
    res.json({ data: matches });
  } catch (err) { next(err); }
});

// Merge: fold body.source_id into the :id client (the survivor), then archive source.
router.post('/:id/merge', requirePermission('clients.delete'), validate(mergeClient, { strip: false }), async (req, res, next) => {
  try {
    const targetId = req.params.id;
    const sourceId = req.body.source_id;
    const result = await Client.merge(sourceId, targetId, req.orgId);
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'merge',
      tableName: 'clients',
      recordId: parseInt(targetId, 10),
      newValues: { source_id: sourceId, target_id: parseInt(targetId, 10), moved: result.moved },
    });
    await bustCache(req.orgId, 'clients');
    res.json({ data: { target_id: parseInt(targetId, 10), source_id: sourceId, ...result } });
  } catch (err) { next(err); }
});

// WhatsApp numbers bound to the client (SUP-04). Staff could not see or end
// a binding, so a recycled or lost number kept reading the account until the
// subscriber unlinked it from that very phone.
router.get('/:id/whatsapp-links', requirePermission('clients.view'), async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id, req.orgId);
    if (!client) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Client not found' } });
    const links = await require('../services/whatsappService').listClientLinks(client.id, req.orgId ?? null);
    res.json({ data: links });
  } catch (err) { next(err); }
});

router.delete('/:id/whatsapp-links/:linkId', requirePermission('clients.update'), async (req, res, next) => {
  try {
    const client = await Client.findById(req.params.id, req.orgId);
    if (!client) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Client not found' } });
    const revoked = await require('../services/whatsappService').revokeLink({
      clientId: client.id, organizationId: req.orgId ?? null, linkId: req.params.linkId,
    });
    if (!revoked) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'WhatsApp link not found' } });
    await auditLog.log({
      userId: req.user?.id,
      organizationId: req.orgId,
      action: 'whatsapp_link_revoked',
      tableName: 'whatsapp_links',
      recordId: parseInt(req.params.linkId, 10),
      newValues: { client_id: client.id, revoked_by: 'staff' },
    });
    res.status(204).end();
  } catch (err) { next(err); }
});

module.exports = router;
