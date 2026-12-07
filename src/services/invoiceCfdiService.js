// =============================================================================
// VigaBSS 5.0 — Invoice → CFDI 4.0 conversion ("stamp later")
// =============================================================================
// In an MX-locale org, every invoice starts life as a normal internal invoice
// (identical to a global-locale org). Stamping is the deliberate second step
// that formalizes it: this service converts the invoice into a cfdi_documents
// row + cfdi_conceptos (+ per-concepto IVA traslados), generates the CFDI 4.0
// XML, and submits it to the org's PAC. Once stamped (sat_status = 'vigente')
// the invoice is fiscally bound: line items freeze (assertNoLiveCfdi) and the
// void↔SAT-cancel gating from the terminal-status work takes over.
//
// Field derivation:
//   emisor     — organization_mx_profiles (via cfdiService.getEmisorProfile)
//   receptor   — client_mx_profiles (RFC, razón social, régimen, C.P.)
//   serie/folio— org profile cfdi_serie_ingreso + atomic cfdi_folio_next
//   metodo_pago— PUE when the invoice is already fully paid at stamp time
//                (forma from the settling payment's sat_forma_pago), else PPD
//                (SAT mandates forma_pago '99' Por definir for PPD)
//   conceptos  — invoice_items; per-line SAT codes (migration 408) with ISP
//                defaults 81161700 / E48; ObjetoImp 02 when the invoice
//                carries tax, else 01
//   impuestos  — IVA (002) traslado per concepto at invoices.tax_rate; the
//                last concepto's importe is adjusted so the sum equals the
//                invoice's stored tax_amount exactly (cent-rounding drift)
// =============================================================================

const db = require('../config/database');
const Invoice = require('../models/Invoice');
const { invoiceTaxFraction } = require('./billingService');
const { AppError } = require('../utils/errors');
const { allocateLineTaxes } = require('../utils/cfdiAmounts');
const {
  FORMA_PAGO_BY_METHOD, usoCfdiAllowed, defaultUsoCfdi, cfdiText, nombreProblem, catalogIvaRate,
} = require('../utils/satCatalogs');
const cfdiService = require('./cfdiService');
const auditLog = require('./auditLog');
const logger = require('../utils/logger').child({ service: 'invoiceCfdi' });

const DEFAULT_CLAVE_PROD_SERV = '81161700'; // Servicios de acceso a internet
const DEFAULT_CLAVE_UNIDAD = 'E48';         // Unidad de servicio

// Statuses that may be stamped: a real, issued receivable (or one already
// settled). Draft isn't a fiscal document yet; terminal ones never will be.
const STAMPABLE_STATUSES = ['issued', 'sent', 'overdue', 'paid'];

/**
 * Atomically allocate the next CFDI folio for an org (same LAST_INSERT_ID
 * idiom as nextInvoiceNumber — see billingService for the full rationale).
 */
async function nextCfdiFolio(conn, organizationId) {
  await conn.execute(
    'UPDATE organization_mx_profiles SET cfdi_folio_next = LAST_INSERT_ID(cfdi_folio_next) + 1 WHERE organization_id = ? AND deleted_at IS NULL',
    [organizationId],
  );
  const [[row]] = await conn.query('SELECT LAST_INSERT_ID() AS folio');
  return row.folio;
}

/**
 * Everything the CFDI is built FROM, resolved through one executor.
 *
 * Split out so it can run twice: once before the lock, to fail fast with an
 * actionable message rather than while holding a row lock, and once INSIDE the
 * transaction after SELECT ... FOR UPDATE, which is the authoritative read.
 *
 * It must be the second one that reaches the INSERTs. Everything here is
 * invoice-derived and a concurrent edit can change all of it — amounts, line
 * items, even client_id, which swaps the entire receptor. Reading it before the
 * lock and writing it after means an edit committing in that window is filed at
 * SAT from a stale snapshot: the CFDI then disagrees with the invoice row, and
 * only a cancellation can undo it.
 *
 * `exec` MUST be the transaction connection on the second call. db.query there
 * would acquire a second pooled connection while this one is held — the
 * nested-acquire hang fixed in #584.
 */
async function resolveStampInputs(exec, invoiceId, orgId, opts) {
  const invoice = await Invoice.findByIdOrFail(invoiceId, orgId, { exec });

  if (!STAMPABLE_STATUSES.includes(invoice.status)) {
    throw new AppError(
      `Only issued, sent, overdue or paid invoices can be stamped (this one is '${invoice.status}').`,
      422, 'INVOICE_NOT_STAMPABLE',
    );
  }

  // A CFDI with Moneda != MXN requires TipoCambio (SAT CFDI40113) and this
  // system has no exchange-rate source — refuse rather than emit invalid XML.
  // (Currency is one-per-org and MX orgs bill MXN; this guards legacy data.)
  if (invoice.currency && invoice.currency !== 'MXN') {
    throw new AppError(
      `Only MXN invoices can be stamped (this one is ${invoice.currency}) — a non-MXN CFDI requires a TipoCambio exchange rate, which is not configured.`,
      422, 'CFDI_UNSUPPORTED_CURRENCY',
    );
  }

  // One CFDI per invoice — fast-path check with the actionable draft-vs-live
  // message. NOT authoritative: the same guard re-runs inside the transaction
  // under a row lock (below) to close the concurrent-stamp race.
  // A substitution (BIL-33) stamps the replacement while the CFDI it
  // replaces is still vigente: that one, and only that one, is allowed.
  const substitutes = opts.substitutes || null;
  if (substitutes) {
    const [original] = await exec(
      "SELECT id FROM cfdi_documents WHERE id = ? AND invoice_id = ? AND organization_id = ? AND sat_status = 'vigente'",
      [substitutes.id, invoiceId, orgId],
    );
    if (!original[0]) {
      throw new AppError('The CFDI to substitute is no longer vigente for this invoice.', 409, 'CFDI_NOT_VIGENTE');
    }
  }
  const [existing] = await exec(
    `SELECT id, sat_status FROM cfdi_documents
      WHERE invoice_id = ? AND organization_id = ? AND sat_status IN ('draft', 'vigente', 'cancel_pending')${substitutes ? ' AND id <> ?' : ''}
      LIMIT 1`,
    substitutes ? [invoiceId, orgId, substitutes.id] : [invoiceId, orgId],
  );
  if (existing[0]) {
    throw new AppError(
      existing[0].sat_status === 'draft'
        ? `A draft CFDI (#${existing[0].id}) already exists for this invoice — retry stamping it, or rebuild it from the invoice if its data was wrong.`
        : `This invoice already has a live CFDI (#${existing[0].id}).`,
      409, 'CFDI_EXISTS',
    );
  }

  // Receptor: the client's MX fiscal profile. Re-resolved from the CURRENT
  // client_id — an edit that re-points the invoice at another client changes
  // who the CFDI is filed against.
  const [profiles] = await exec(
    `SELECT p.rfc, p.razon_social, p.regimen_fiscal, p.codigo_postal_fiscal, p.uso_cfdi_default,
            c.tax_exempt
       FROM client_mx_profiles p
       JOIN clients c ON c.id = p.client_id AND c.organization_id = ? AND c.deleted_at IS NULL
      WHERE p.client_id = ? AND p.deleted_at IS NULL`,
    [orgId, invoice.client_id],
  );
  const receptor = profiles[0];
  if (!receptor || !receptor.rfc || !receptor.razon_social || !receptor.regimen_fiscal || !receptor.codigo_postal_fiscal) {
    throw new AppError(
      'The client has no complete MX fiscal profile (RFC, razón social, régimen fiscal, C.P.). Complete it on the client page before stamping.',
      422, 'CLIENT_MX_PROFILE_MISSING',
    );
  }

  const [storedItems] = await exec(
    'SELECT * FROM invoice_items WHERE invoice_id = ? AND deleted_at IS NULL ORDER BY id',
    [invoiceId],
  );
  // A discount line cannot be a concept: its money comes off the other lines
  // (documentDiscount.foldDiscountLines), so the CFDI carries net prices that
  // still add up to the invoice subtotal.
  const items = require('./documentDiscount').foldDiscountLines(storedItems);
  if (items.length === 0) {
    throw new AppError('The invoice has no line items to convert.', 422, 'NO_LINE_ITEMS');
  }

  // Público en general (XAXX010101000) is a factura global — it must be PUE
  // with a concrete forma de pago (SAT rejects PPD/99 for público), never a
  // deferred-payment invoice with a REP tail.
  const isPublico = receptor.rfc === 'XAXX010101000';

  // PUE (paid in full at stamp time) vs PPD (payment(s) pending → the future
  // payments get REP complements). SAT: PPD must carry forma_pago '99'.
  const isPaid = invoice.status === 'paid';
  let formaPago;
  if (isPaid || isPublico) {
    const [payRows] = await exec(
      `SELECT p.sat_forma_pago, p.payment_method
         FROM payment_allocations pa
         JOIN payments p ON p.id = pa.payment_id AND p.deleted_at IS NULL
        WHERE pa.invoice_id = ? AND pa.deleted_at IS NULL
        ORDER BY pa.id DESC LIMIT 1`,
      [invoiceId],
    );
    // The settling payment's own forma, else its method's SAT code: a cash
    // payment is 01, not the 03 transfer default (BIL-26).
    formaPago = opts.forma_pago || payRows[0]?.sat_forma_pago
      || FORMA_PAGO_BY_METHOD[payRows[0]?.payment_method]
      || (isPublico ? '01' : '03'); // 01 efectivo / 03 transferencia
  } else {
    formaPago = '99';
  }
  const metodoPago = (isPaid || isPublico) ? 'PUE' : 'PPD';

  // G03 is not admitted for every receptor (605 sueldos, 616 sin
  // obligaciones): default by régimen and refuse a mismatched pair here,
  // with a reason, instead of a PAC rejection (BIL-26).
  const usoCfdi = opts.uso_cfdi || receptor.uso_cfdi_default || defaultUsoCfdi(receptor.regimen_fiscal);
  if (!usoCfdiAllowed(usoCfdi, receptor.regimen_fiscal)) {
    throw new AppError(
      `UsoCFDI ${usoCfdi} is not allowed for a receptor in régimen ${receptor.regimen_fiscal}. Choose another use (S01 is always valid) or correct the client's fiscal profile.`,
      422, 'CFDI_USO_REGIMEN_MISMATCH',
    );
  }
  // invoices.tax_rate can carry percent-style values on manually-created
  // invoices (a stored '8' means 8%) — normalize to a fraction exactly like
  // every other totals path (billingService.invoiceTaxFraction), otherwise the
  // per-line IVA math explodes and tasa_o_cuota stores a non-catalog rate.
  // It must also be a c_TasaOCuota value: a rate back-derived from
  // tax_amount / subtotal snaps to the catalog rate it stands for, and any
  // other value is refused here, before a folio is spent (CFD-12).
  const taxRate = catalogIvaRate(invoiceTaxFraction(Number(invoice.tax_rate || 0)));
  if (taxRate === null) {
    throw new AppError(
      `The invoice tax rate (${(invoiceTaxFraction(Number(invoice.tax_rate || 0)) * 100).toFixed(4)}%) is not an IVA rate SAT accepts (16%, 8% or 0%). Correct the invoice's tax rate before stamping.`,
      422, 'CFDI_TASA_NOT_IN_CATALOG',
    );
  }
  const receptorNameProblem = nombreProblem(receptor.razon_social);
  if (receptorNameProblem) {
    throw new AppError(
      `The client's fiscal name (razón social) ${receptorNameProblem}. Correct it in the client's MX fiscal profile.`,
      422, 'CFDI_NOMBRE_INVALID',
    );
  }
  // An IVA-exempt client (invoice tax_rate = 0 because billingService zero-rated
  // it) must be represented as ObjetoImp='02' + a TipoFactor='Exento' traslado —
  // NOT ObjetoImp='01' (no object of tax). A telecom service IS an object of IVA;
  // the client is exempt from it. '01' would misstate the concept's tax nature.
  const clientExempt = Boolean(receptor.tax_exempt) && taxRate === 0;
  const subtotal = Number(invoice.subtotal || 0);
  const taxAmount = Number(invoice.tax_amount || 0);
  const total = Number(invoice.total || 0);

  return {
    invoice, receptor, items, isPublico, formaPago, metodoPago, usoCfdi,
    taxRate, clientExempt, subtotal, taxAmount, total,
  };
}

/**
 * Convert + stamp an invoice. Returns { cfdi_document_id, uuid, sat_status,
 * serie, folio, stamped } — `stamped: false` with `stamp_error` when the doc
 * was created (sat_status 'draft', XML stored) but the PAC call failed; the
 * operator can retry from the CFDI page without re-converting.
 *
 * @param {number|string} invoiceId
 * @param {number}        orgId
 * @param {object}        opts  { uso_cfdi?, forma_pago?, userId? }
 */
async function stampInvoice(invoiceId, orgId, opts = {}) {
  // Emisor gate FIRST (throws 422 ORG_MX_PROFILE_MISSING with guidance).
  // Org-level configuration, not invoice-derived, so it is not part of the
  // re-read below — but it must be checked before the invoice-level pre-flight,
  // or a brand-new MX org whose fiscal profile is not filled in gets told to
  // fix the CLIENT profile instead. That is the most common first-run failure
  // and pointing it at the wrong thing costs two support round-trips.
  const emisor = await cfdiService.getEmisorProfile(orgId);
  const emisorNameProblem = nombreProblem(emisor?.razon_social);
  if (emisorNameProblem) {
    throw new AppError(
      `The organization's fiscal name (razón social) ${emisorNameProblem}. Correct it under Organization → Fiscal (SAT).`,
      422, 'CFDI_NOMBRE_INVALID',
    );
  }

  // Pre-flight, on the pool. Its job is to reject bad requests BEFORE a row
  // lock is taken — an unstampable status, a missing fiscal profile, no line
  // items. Its VALUES are deliberately discarded; only the post-lock read
  // below may reach the INSERTs.
  await resolveStampInputs(db.query, invoiceId, orgId, opts);

  const conn = await db.getConnection();
  let docId;
  // Captured from the POST-LOCK read for the audit line below, so it describes
  // what was actually filed. Held as plain values rather than reaching into a
  // `resolved` object after the try: they are only ever read on the success
  // path today, but a future catch that swallows would turn that into a
  // TypeError on a fiscal path.
  // Plain values, not a `resolved` object reached into after the try: if a
  // future catch ever swallows, these interpolate harmlessly instead of
  // throwing a TypeError on a fiscal path.
  let filedInvoiceNumber;
  let filedMetodoPago;
  try {
    await conn.beginTransaction();

    // ORDERING INVARIANT — DO NOT PUT A PLAIN SELECT BETWEEN HERE AND THE
    // `FOR UPDATE` BELOW.
    //
    // Under REPEATABLE READ (MySQL's default; nothing here sets otherwise)
    // InnoDB establishes the transaction's consistent read view at the first
    // NON-LOCKING read. `SELECT ... FOR UPDATE` is a locking read and creates
    // none, so as written the view is established by the re-read — after the
    // lock is granted, hence after any conflicting editor has committed.
    //
    // Insert any innocuous plain SELECT here — a feature-flag check, a
    // permission lookup — and the view snaps early: the re-read then returns
    // PRE-EDIT data and this entire fix silently reverts. It would not fail a
    // single test, because the suite mocks mysql2 and cannot model MVCC.
    await conn.execute(
      'SELECT id FROM invoices WHERE id = ? AND organization_id = ? FOR UPDATE',
      [invoiceId, orgId],
    );

    // THE re-read. Everything written below comes from here, not from the
    // pre-flight above: an edit that committed between the two — new amounts,
    // changed line items, a different client_id — is now visible, and the CFDI
    // is built from what the invoice ACTUALLY says at the moment it is filed.
    // Reading before the lock and writing after is how a CFDI ends up
    // disagreeing with its own invoice, which only a cancellation can undo.
    //
    // It also re-checks deleted_at and the stampable statuses, so an invoice
    // voided or archived in that same window is now refused rather than filed.
    //
    // This subsumes the old post-lock "already has a CFDI" guard: the
    // cfdi_documents check inside resolveStampInputs runs on this connection,
    // under this read view, after this lock — which is exactly what that guard
    // was for, and it carries the better draft-vs-live message.
    const exec = conn.execute.bind(conn);
    const {
      invoice, receptor, items, formaPago, metodoPago, usoCfdi,
      taxRate, clientExempt, subtotal, taxAmount, total,
    } = await resolveStampInputs(exec, invoiceId, orgId, opts);
    filedInvoiceNumber = invoice.invoice_number || invoiceId;
    filedMetodoPago = metodoPago;

    const folio = await nextCfdiFolio(conn, orgId);
    const serie = emisor.cfdi_serie_ingreso || 'A';

    const [docResult] = await conn.execute(
      `INSERT INTO cfdi_documents
         (organization_id, client_id, invoice_id, tipo_comprobante, serie, folio,
          uso_cfdi, metodo_pago, forma_pago, moneda, exportacion,
          receptor_rfc, receptor_nombre, receptor_regimen, receptor_cp,
          subtotal, total_impuestos, total, sat_status)
       VALUES (?, ?, ?, 'I', ?, ?, ?, ?, ?, ?, '01', ?, ?, ?, ?, ?, ?, ?, 'draft')`,
      [orgId, invoice.client_id, invoiceId, serie, folio,
        usoCfdi, metodoPago, formaPago, invoice.currency || 'MXN',
        receptor.rfc, receptor.razon_social, receptor.regimen_fiscal, receptor.codigo_postal_fiscal,
        subtotal, taxAmount, total],
    );
    docId = docResult.insertId;

    // The replacement names the CFDI it substitutes (TipoRelacion 04).
    if (opts.substitutes) {
      await conn.execute(
        "INSERT INTO cfdi_related_documents (cfdi_document_id, related_uuid, relationship_type) VALUES (?, ?, '04')",
        [docId, opts.substitutes.uuid],
      );
    }

    // Conceptos + per-line IVA. The traslado importes sum exactly to the
    // invoice's stored tax_amount — never recompute invoice totals (they are
    // the billing source of truth). The split gives each line the floor or
    // ceiling of base × rate, so every line stays inside its Anexo 20 limits;
    // the old last-line plug could fall outside them (CFD-03).
    const lineTaxes = taxRate > 0
      ? allocateLineTaxes(items.map(item => Number(item.amount || 0)), taxRate, taxAmount)
      : null;
    if (taxRate > 0 && !lineTaxes) {
      throw new AppError(
        `The invoice tax (${Number(taxAmount).toFixed(2)}) cannot be split over its lines at ${(taxRate * 100).toFixed(2)}% within SAT's limits — correct the invoice tax amount.`,
        422, 'CFDI_TAX_OUT_OF_BOUNDS',
      );
    }
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const importe = Number(item.amount || 0);
      // '02' = object of tax (taxed OR exempt); '01' = not an object of tax
      // (used only for a genuinely non-taxable zero-rate that isn't an exemption).
      const objetoImp = (taxRate > 0 || clientExempt) ? '02' : '01';
      const [cResult] = await conn.execute(
        `INSERT INTO cfdi_conceptos
           (cfdi_document_id, clave_prod_serv, clave_unidad, cantidad, descripcion, valor_unitario, importe, objeto_imp)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [docId,
          item.clave_prod_serv || DEFAULT_CLAVE_PROD_SERV,
          item.clave_unidad || DEFAULT_CLAVE_UNIDAD,
          // '|' and control characters break the CFDI XSD (CFD-12).
          Number(item.quantity || 1), cfdiText(item.description || '') || 'Servicio',
          Number(item.unit_price || 0), importe, objetoImp],
      );

      if (taxRate > 0) {
        const lineTax = lineTaxes[i];
        await conn.execute(
          `INSERT INTO cfdi_concepto_impuestos
             (cfdi_concepto_id, tax_type, impuesto, tipo_factor, base, tasa_o_cuota, importe)
           VALUES (?, 'traslado', '002', 'Tasa', ?, ?, ?)`,
          [cResult.insertId, importe, taxRate.toFixed(6), lineTax],
        );
      } else if (clientExempt) {
        // Exento traslado: object of tax, exempt — no TasaOCuota/Importe.
        await conn.execute(
          `INSERT INTO cfdi_concepto_impuestos
             (cfdi_concepto_id, tax_type, impuesto, tipo_factor, base, tasa_o_cuota, importe)
           VALUES (?, 'traslado', '002', 'Exento', ?, NULL, NULL)`,
          [cResult.insertId, importe],
        );
      }
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  // From the post-lock read, so the audit line describes what was actually
  // filed rather than the pre-flight snapshot.
  await auditLog.log({
    userId: opts.userId ?? null, organizationId: orgId, action: 'stamp_request',
    tableName: 'cfdi_documents', recordId: docId,
    summary: `Invoice ${filedInvoiceNumber} converted to CFDI #${docId} (${filedMetodoPago})`,
  });

  // Generate XML, then stamp via the org's PAC. A PAC failure leaves the doc
  // in 'draft' with its XML stored — retryable, never a lost conversion.
  await cfdiService.generateXml(docId);
  try {
    const stampResult = await cfdiService.stamp(docId, { userId: opts.userId ?? null });
    return {
      cfdi_document_id: docId, serie: emisor.cfdi_serie_ingreso || 'A',
      uuid: stampResult.uuid, sat_status: stampResult.status || 'vigente', stamped: true,
      pac_provider: stampResult.provider || null,
    };
  } catch (err) {
    logger.warn({ invoiceId, docId, err: err.message }, 'CFDI created but PAC stamping failed — retry from the CFDI page');
    return {
      cfdi_document_id: docId, serie: emisor.cfdi_serie_ingreso || 'A',
      uuid: null, sat_status: 'draft', stamped: false, stamp_error: err.message,
    };
  }
}

/**
 * Rebuild an invoice's refused draft CFDI (CFD-02). Retrying a draft resends
 * the XML it was built with — the same Fecha, receptor name/régimen/CP,
 * UsoCFDI and conceptos — so a rejection those caused (a corrected client
 * fiscal profile, a retry more than 72 hours after Fecha) could never be
 * fixed. This discards the draft (refused while its last stamp attempt may
 * have been stamped) and converts the invoice again from what it says now,
 * with a new folio and Fecha, then submits it.
 *
 * @param {number} cfdiDocumentId
 * @param {number} orgId
 * @param {{ userId?: number|null, uso_cfdi?: string, forma_pago?: string }} [opts]
 */
async function rebuildDraft(cfdiDocumentId, orgId, opts = {}) {
  const [rows] = await db.query(
    'SELECT id, invoice_id, tipo_comprobante FROM cfdi_documents WHERE id = ? AND organization_id = ?',
    [cfdiDocumentId, orgId],
  );
  const doc = rows[0];
  if (!doc) throw new AppError('CFDI document not found', 404, 'CFDI_NOT_FOUND');
  if (!doc.invoice_id || doc.tipo_comprobante !== 'I') {
    throw new AppError(
      'Only an invoice (ingreso) draft can be rebuilt — discard this draft and issue the document again.',
      422, 'CFDI_NOT_REBUILDABLE',
    );
  }
  await cfdiService.discardDraft(cfdiDocumentId, orgId, { userId: opts.userId ?? null });
  return stampInvoice(doc.invoice_id, orgId, opts);
}

/**
 * Substitute an invoice's vigente CFDI (BIL-33): stamp a replacement for the
 * same invoice, relating the original with TipoRelacion 04, then cancel the
 * original with motivo 01 naming the replacement. The invoice is not settled
 * to cancelled: syncInvoiceCancelled sees the live replacement. When the
 * replacement does not stamp, the original is left vigente; when the
 * cancellation fails, the replacement stands and the original can be
 * cancelled from its page with motivo 01.
 *
 * @param {number} cfdiDocumentId the vigente CFDI de ingreso to replace
 * @param {number} orgId
 * @param {{ userId?: number|null, uso_cfdi?: string, forma_pago?: string }} [opts]
 */
async function substituteInvoiceCfdi(cfdiDocumentId, orgId, opts = {}) {
  const [rows] = await db.query(
    'SELECT id, invoice_id, tipo_comprobante, sat_status, uuid FROM cfdi_documents WHERE id = ? AND organization_id = ?',
    [cfdiDocumentId, orgId],
  );
  const original = rows[0];
  if (!original) throw new AppError('CFDI document not found', 404, 'CFDI_NOT_FOUND');
  if (original.tipo_comprobante !== 'I' || !original.invoice_id) {
    throw new AppError('Only an invoice (ingreso) CFDI can be substituted from its invoice.', 422, 'CFDI_NOT_SUBSTITUTABLE');
  }
  if (original.sat_status !== 'vigente' || !original.uuid) {
    throw new AppError(`Only a vigente CFDI can be substituted — this one is ${original.sat_status}.`, 409, 'CFDI_NOT_VIGENTE');
  }
  // SAT refuses to cancel a CFDI a live REP still cites; refuse before a
  // replacement is filed that could then not take over.
  const [liveReps] = await db.query(
    `SELECT d.uuid
       FROM cfdi_payment_complement_items pci
       JOIN cfdi_payment_complements pc ON pc.id = pci.complement_id
       JOIN cfdi_documents d ON d.id = pc.cfdi_document_id
      WHERE pci.related_cfdi_uuid = ? AND d.organization_id = ? AND d.sat_status IN ('vigente', 'cancel_pending')
      LIMIT 1`,
    [original.uuid, orgId],
  );
  if (liveReps[0]) {
    throw new AppError(
      `This CFDI has a payment complement (REP ${liveReps[0].uuid}) that is still valid at SAT — cancel the REP first, then substitute.`,
      422, 'CFDI_HAS_LIVE_REP',
    );
  }

  const replacement = await stampInvoice(original.invoice_id, orgId, {
    ...opts, substitutes: { id: original.id, uuid: original.uuid },
  });
  if (!replacement.stamped) return { ...replacement, substituted_cfdi_document_id: original.id, original_cancellation: null };

  try {
    const cancellation = await cfdiService.cancel(original.id, '01', replacement.uuid, { userId: opts.userId ?? null });
    return { ...replacement, substituted_cfdi_document_id: original.id, original_cancellation: cancellation };
  } catch (err) {
    logger.warn({ cfdiDocumentId, replacementUuid: replacement.uuid, err: err.message },
      'Replacement CFDI stamped but the original could not be cancelled — cancel it with motivo 01');
    return {
      ...replacement, substituted_cfdi_document_id: original.id, original_cancellation: null,
      cancel_error: err.message,
    };
  }
}

/**
 * Stamp an invoice the billing run just generated, when the organization
 * opted in (organization_mx_profiles.cfdi_auto_stamp, BIL-33). Best effort:
 * a refusal or PAC failure is returned, never thrown, so it cannot undo the
 * invoice. One CFDI per invoice still holds (CFDI_EXISTS), so a rerun does
 * not stamp twice.
 *
 * @returns {Promise<{ attempted: boolean, stamped?: boolean, cfdi_document_id?: number, error?: string }>}
 */
async function autoStampInvoice(invoiceId, orgId) {
  const [rows] = await db.query(
    'SELECT cfdi_auto_stamp FROM organization_mx_profiles WHERE organization_id = ? AND deleted_at IS NULL',
    [orgId],
  );
  if (!rows[0] || !Number(rows[0].cfdi_auto_stamp)) return { attempted: false };
  // Only a client that asked for formal invoices gets a CFDI in its own RFC
  // (client_mx_profiles.wants_cfdi). Everyone else's invoice waits, and once
  // paid goes into the period's General Public invoice.
  const [wants] = await db.query(
    `SELECT p.wants_cfdi
       FROM invoices i
       JOIN client_mx_profiles p ON p.client_id = i.client_id AND p.deleted_at IS NULL
      WHERE i.id = ? AND i.organization_id = ? AND i.deleted_at IS NULL`,
    [invoiceId, orgId],
  );
  if (!wants[0] || !Number(wants[0].wants_cfdi)) return { attempted: false, reason: 'not_requested' };
  try {
    const result = await stampInvoice(invoiceId, orgId, { userId: null });
    return {
      attempted: true, stamped: result.stamped, cfdi_document_id: result.cfdi_document_id,
      ...(result.stamped ? {} : { error: result.stamp_error }),
    };
  } catch (err) {
    if (err.code === 'CFDI_EXISTS') return { attempted: true, stamped: false, already: true };
    logger.warn({ invoiceId, orgId, code: err.code, err: err.message }, 'Automatic CFDI stamping refused');
    return { attempted: true, stamped: false, error: err.message };
  }
}

module.exports = {
  stampInvoice, rebuildDraft, substituteInvoiceCfdi, autoStampInvoice, nextCfdiFolio, STAMPABLE_STATUSES,
};
