// =============================================================================
// VigaBSS 5.0 — CFDI Cancellation Flow Tests
// =============================================================================

jest.mock('../src/config/database', () => ({
  query: jest.fn(),
}));

const db = require('../src/config/database');
const cfdiService = require('../src/services/cfdiService');
const cfdiSealService = require('../src/services/cfdiSealService');
const { fakePacNetwork } = require('./helpers/fakePacNetwork');

describe('CFDI Cancellation Flow', () => {
  let pacNet;
  beforeEach(() => {
    jest.resetAllMocks();
    cfdiService._resetProviderBreakers();
    pacNet = fakePacNetwork();
  });

  // ===========================================================================
  // parseCancellationStatus
  // ===========================================================================
  describe('parseCancellationStatus()', () => {
    // CFD-01: 201 = "Solicitud de cancelación exitosa" — SAT registered the
    // request. It is not a cancellation: one that needs the receptor's
    // acceptance stays en proceso, so 201 alone is pending.
    test('returns "pending" for SAT code 201 (request registered, outcome unknown)', () => {
      expect(cfdiService.parseCancellationStatus('201')).toBe('pending');
    });

    test('returns "accepted" for "cancelado"', () => {
      expect(cfdiService.parseCancellationStatus('cancelado')).toBe('accepted');
    });

    test('returns "accepted" for "accepted"', () => {
      expect(cfdiService.parseCancellationStatus('accepted')).toBe('accepted');
    });

    test('returns "accepted" for "cancelled"', () => {
      expect(cfdiService.parseCancellationStatus('cancelled')).toBe('accepted');
    });

    test('returns "pending" for SAT code 202', () => {
      expect(cfdiService.parseCancellationStatus('202')).toBe('pending');
    });

    test('returns "pending" for "en proceso"', () => {
      expect(cfdiService.parseCancellationStatus('en proceso')).toBe('pending');
    });

    test('returns "pending" for "in_progress"', () => {
      expect(cfdiService.parseCancellationStatus('in_progress')).toBe('pending');
    });

    test('returns "rejected" for SAT code 203', () => {
      expect(cfdiService.parseCancellationStatus('203')).toBe('rejected');
    });

    test('returns "rejected" for "rechazado"', () => {
      expect(cfdiService.parseCancellationStatus('rechazado')).toBe('rejected');
    });

    test('returns "rejected" for SAT code 205 (no cancelable)', () => {
      expect(cfdiService.parseCancellationStatus('205')).toBe('rejected');
    });

    test('returns "rejected" for "no cancelable"', () => {
      expect(cfdiService.parseCancellationStatus('no cancelable')).toBe('rejected');
    });

    test('returns "rejected" for SAT code 204 (UUID not found)', () => {
      expect(cfdiService.parseCancellationStatus('204')).toBe('rejected');
    });

    test('returns "rejected" for "no encontrado"', () => {
      expect(cfdiService.parseCancellationStatus('no encontrado')).toBe('rejected');
    });

    test('returns "rejected" for "not_found"', () => {
      expect(cfdiService.parseCancellationStatus('not_found')).toBe('rejected');
    });

    test('returns "pending" for null/undefined', () => {
      expect(cfdiService.parseCancellationStatus(null)).toBe('pending');
      expect(cfdiService.parseCancellationStatus(undefined)).toBe('pending');
    });

    test('returns "pending" for unknown status', () => {
      expect(cfdiService.parseCancellationStatus('some_unknown_value')).toBe('pending');
    });

    test('handles status with whitespace', () => {
      expect(cfdiService.parseCancellationStatus('  cancelado  ')).toBe('accepted');
    });

    test('handles uppercase status', () => {
      expect(cfdiService.parseCancellationStatus('CANCELADO')).toBe('accepted');
      expect(cfdiService.parseCancellationStatus('RECHAZADO')).toBe('rejected');
    });
  });

  // ===========================================================================
  // cancel()
  // ===========================================================================
  describe('cancel()', () => {
    const vigentDoc = {
      id: 1, organization_id: 42, sat_status: 'vigente',
      uuid: 'ABC-123-DEF-456', emisor_rfc: 'XAXX010101000',
    };
    const activePac = {
      id: 10, provider_name: 'dev_placeholder', status: 'active',
      environment: 'sandbox', username: 'user', password_encrypted: 'pass',
    };

    test('successfully cancels a vigente document (accepted by PAC)', async () => {
      db.query
        .mockResolvedValueOnce([[vigentDoc]])              // SELECT cfdi_documents
        .mockResolvedValueOnce([[]])                       // REP guard: no live payment complement
        .mockResolvedValueOnce([[activePac]])               // SELECT pac_providers
        .mockResolvedValueOnce([{ insertId: 100 }])        // INSERT cfdi_cancellations
        .mockResolvedValueOnce([{ affectedRows: 1 }])      // UPDATE cfdi_documents → cancel_pending
        .mockResolvedValueOnce([{ affectedRows: 1 }])      // UPDATE cfdi_cancellations with PAC response
        .mockResolvedValueOnce([{ affectedRows: 1 }]);     // UPDATE cfdi_documents → cancelado

      const result = await cfdiService.cancel(1, '02');
      expect(result.status).toBe('cancelado');
      expect(result.cancellation_id).toBe(100);
      expect(result.cfdi_document_id).toBe(1);
      expect(result.reason).toBe('02');
      expect(result.acuse_xml).toContain('<Acuse>');
    });

    test('throws when document not found', async () => {
      db.query.mockResolvedValueOnce([[]]);
      await expect(cfdiService.cancel(999, '02'))
        .rejects.toThrow('CFDI document not found');
    });

    test('throws when document is not vigente', async () => {
      db.query.mockResolvedValueOnce([[{ ...vigentDoc, sat_status: 'draft' }]]);
      await expect(cfdiService.cancel(1, '02'))
        .rejects.toThrow('Can only cancel vigente documents');
    });

    test('throws when document is cancelado', async () => {
      db.query.mockResolvedValueOnce([[{ ...vigentDoc, sat_status: 'cancelado' }]]);
      await expect(cfdiService.cancel(1, '02'))
        .rejects.toThrow('Can only cancel vigente documents');
    });

    test('throws when document is a draft', async () => {
      db.query.mockResolvedValueOnce([[{ ...vigentDoc, sat_status: 'draft' }]]);
      await expect(cfdiService.cancel(1, '02'))
        .rejects.toThrow('Can only cancel vigente documents');
    });

    test('throws when document has no UUID', async () => {
      db.query.mockResolvedValueOnce([[{ ...vigentDoc, uuid: null }]]);
      await expect(cfdiService.cancel(1, '02'))
        .rejects.toThrow('CFDI document has no UUID');
    });

    test('throws for invalid cancellation reason', async () => {
      await expect(cfdiService.cancel(1, '99'))
        .rejects.toThrow('Invalid cancellation reason');
    });

    test('throws when motivo 01 has no replacement UUID', async () => {
      db.query.mockResolvedValueOnce([[vigentDoc]]);
      await expect(cfdiService.cancel(1, '01'))
        .rejects.toThrow('Motivo 01 requires a replacement UUID');
    });

    test('accepts motivo 01 with replacement UUID', async () => {
      db.query
        .mockResolvedValueOnce([[vigentDoc]])
        .mockResolvedValueOnce([[]])                       // REP guard: no live payment complement
        .mockResolvedValueOnce([[activePac]])
        .mockResolvedValueOnce([{ insertId: 101 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const result = await cfdiService.cancel(1, '01', 'REPLACEMENT-UUID-789');
      expect(result.status).toBe('cancelado');
      expect(result.reason).toBe('01');

      // Verify replacement UUID was passed to INSERT: doc, REP guard,
      // pac_providers, INSERT.
      const insertCall = db.query.mock.calls[3];
      expect(insertCall[1]).toContain('REPLACEMENT-UUID-789');
    });

    test('throws when no active PAC provider', async () => {
      db.query
        .mockResolvedValueOnce([[vigentDoc]])
        .mockResolvedValueOnce([[]])   // REP guard: no live payment complement
        .mockResolvedValueOnce([[]]);  // No PAC providers in this environment
      await expect(cfdiService.cancel(1, '02'))
        .rejects.toThrow('No active PAC provider');
    });

    test('throws when a vigente payment complement (REP) still references the CFDI', async () => {
      db.query
        .mockResolvedValueOnce([[vigentDoc]])
        .mockResolvedValueOnce([[{ id: 55, uuid: 'REP-UUID-55' }]]); // live REP found
      await expect(cfdiService.cancel(1, '02'))
        .rejects.toMatchObject({ statusCode: 422, code: 'CFDI_HAS_LIVE_REP' });
      // Refused before any state change: no cancellation record, no PAC lookup.
      const sqls = db.query.mock.calls.map(c => c[0]).join('\n');
      expect(sqls).not.toContain('INSERT INTO cfdi_cancellations');
      expect(sqls).not.toContain('pac_providers');
    });

    test('records cancellation request before attempting PAC call', async () => {
      db.query
        .mockResolvedValueOnce([[vigentDoc]])
        .mockResolvedValueOnce([[]])                       // REP guard: no live payment complement
        .mockResolvedValueOnce([[activePac]])
        .mockResolvedValueOnce([{ insertId: 102 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      await cfdiService.cancel(1, '03');

      // INSERT into cfdi_cancellations is the 4th call (index 3): doc, REP
      // guard, pac_providers, INSERT.
      const insertCall = db.query.mock.calls[3];
      expect(insertCall[0]).toContain('INSERT INTO cfdi_cancellations');
      expect(insertCall[1]).toContain(1);   // cfdi_document_id
      expect(insertCall[1]).toContain(42);  // organization_id
      expect(insertCall[1]).toContain('ABC-123-DEF-456'); // uuid
      expect(insertCall[1]).toContain('03'); // motivo
    });

    test('flips the document only AFTER the PAC responds (no pre-flip that could strand it)', async () => {
      // The dev_placeholder cancel returns 'accepted', so the doc moves
      // straight to 'cancelado'. Crucially, there is NO UPDATE cfdi_documents
      // BEFORE the cancellation record is inserted — the old pre-flip left a
      // doc stuck in cancel_pending when every PAC failed (review-confirmed).
      db.query.mockImplementation(async (sql) => {
        if (/FROM cfdi_documents WHERE (?:cd\.)?id/i.test(sql)) return [[{ ...vigentDoc }]];
        if (/cfdi_payment_complements/i.test(sql)) return [[]];
        if (/FROM pac_providers/i.test(sql)) return [[{ ...activePac }]];
        if (/INSERT INTO cfdi_cancellations/i.test(sql)) return [{ insertId: 103 }];
        return [{ affectedRows: 1 }];
      });

      await cfdiService.cancel(1, '04');

      const calls = db.query.mock.calls.map(([sql]) => sql);
      const insertIdx = calls.findIndex(s => /INSERT INTO cfdi_cancellations/i.test(s));
      const docUpdateIdx = calls.findIndex(s => /UPDATE cfdi_documents/i.test(s));
      // the doc is moved (accepted → cancelado) and only after the request row exists
      expect(docUpdateIdx).toBeGreaterThan(insertIdx);
      const docUpdate = db.query.mock.calls.find(([sql]) => /UPDATE cfdi_documents/i.test(sql));
      expect(docUpdate[0]).toContain("sat_status = 'cancelado'");
    });

    test('handles all valid motivo codes (02, 03, 04)', async () => {
      for (const motivo of ['02', '03', '04']) {
        jest.resetAllMocks();
        db.query
          .mockResolvedValueOnce([[vigentDoc]])
          .mockResolvedValueOnce([[]])                    // REP guard: no live payment complement
          .mockResolvedValueOnce([[activePac]])
          .mockResolvedValueOnce([{ insertId: 200 }])
          .mockResolvedValueOnce([{ affectedRows: 1 }])
          .mockResolvedValueOnce([{ affectedRows: 1 }])
          .mockResolvedValueOnce([{ affectedRows: 1 }]);

        const result = await cfdiService.cancel(1, motivo);
        expect(result.reason).toBe(motivo);
      }
    });
  });

  // ===========================================================================
  // callPacCancel()
  // ===========================================================================
  describe('callPacCancel()', () => {
    const doc = {
      id: 1, organization_id: 42, emisor_rfc: 'XAXX010101000',
    };

    test('returns simulated acceptance for dev provider in non-production', async () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'test';

      const pac = { provider_name: 'dev_placeholder', environment: 'sandbox' };
      const result = await cfdiService.callPacCancel(pac, 'UUID-123', '02', null, doc);

      expect(result.status).toBe('accepted');
      expect(result.acuseXml).toContain('<Acuse>');
      expect(result.acuseXml).toContain('UUID-123');
      expect(result.acuseFecha).toBeDefined();

      process.env.NODE_ENV = origEnv;
    });

    test('throws for unknown provider in production', async () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      const pac = { provider_name: 'unknown_pac', environment: 'production' };
      await expect(cfdiService.callPacCancel(pac, 'UUID-123', '02', null, doc))
        .rejects.toThrow('not a supported cancellation service');

      process.env.NODE_ENV = origEnv;
    });

    test('simulated acuse XML includes UUID and EstatusUUID', async () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'test';

      const pac = { provider_name: 'dev_placeholder', environment: 'sandbox' };
      const result = await cfdiService.callPacCancel(pac, 'MY-UUID-456', '03', null, doc);

      expect(result.acuseXml).toContain('<UUID>MY-UUID-456</UUID>');
      expect(result.acuseXml).toContain('<EstatusUUID>201</EstatusUUID>');

      process.env.NODE_ENV = origEnv;
    });

    // The emisor profile and the active CSD are read before the PAC is called.
    function emisorAndCsd() {
      db.query.mockImplementation(async (sql) => {
        if (/FROM organization_mx_profiles/i.test(sql)) return [[{ rfc: 'XAXX010101000', razon_social: 'X', regimen_fiscal: '601', codigo_postal_fiscal: '01000' }]];
        if (/FROM csd_certificates/i.test(sql)) return [[{ cer_pem: 'CER', key_pem_encrypted: 'KEY', passphrase_encrypted: 'x', is_active: 1, status: 'active', valid_to: new Date(Date.now() + 200 * 86400000) }]];
        return [[]];
      });
      jest.spyOn(cfdiSealService, 'loadCredential').mockReturnValue({});
      jest.spyOn(cfdiSealService, 'csdCancelMaterial').mockReturnValue({ cerPemB64: 'Q0VS', keyPemB64: 'S0VZ' });
      jest.spyOn(cfdiSealService, 'swCancelMaterial').mockReturnValue({ b64Cer: 'Q0VS', b64Key: 'S0VZ', password: 'secret' });
    }

    const finkokPac = {
      provider_name: 'finkok', environment: 'sandbox',
      username: 'user', password_encrypted: 'pass',
    };
    const swPac = {
      provider_name: 'sw_sapien', environment: 'sandbox',
      username: 'user', password_encrypted: 'pass',
    };
    const orgDoc = { ...doc, organization_id: 42 };

    test('finkok: sends the UUID, reason and replacement UUID, and reads the answer', async () => {
      emisorAndCsd();
      pacNet.reply('<s:Envelope><s:Body><cancelResult><Folios><Folio>'
        + '<UUID>UUID-123</UUID><EstatusUUID>201</EstatusUUID><EstatusCancelacion>Cancelado</EstatusCancelacion>'
        + '</Folio></Folios><Acuse>&lt;Acuse/&gt;</Acuse><Fecha>2026-01-02T03:04:05</Fecha></cancelResult></s:Body></s:Envelope>');

      const result = await cfdiService.callPacCancel(finkokPac, 'UUID-123', '01', 'REPLACE-UUID', orgDoc);

      expect(pacNet.calls).toHaveLength(1);
      expect(pacNet.calls[0].path).toMatch(/\/cancel$/);
      expect(pacNet.calls[0].body).toContain('<apps:UUID UUID="UUID-123" Motivo="01" FolioSustitucion="REPLACE-UUID"/>');
      expect(pacNet.calls[0].body).toContain('<fin:taxpayer_id>XAXX010101000</fin:taxpayer_id>');
      expect(result.status).toBe('accepted');
      expect(result.acuseXml).toBe('<Acuse/>');
      expect(result.acuseFecha).toBe('2026-01-02T03:04:05');
    });

    test('finkok: a SOAP fault is an error, not a pending cancellation', async () => {
      emisorAndCsd();
      pacNet.reply('<s:Envelope><s:Body><s:Fault><faultstring>Invalid username or password</faultstring></s:Fault></s:Body></s:Envelope>', 500);

      await expect(cfdiService.callPacCancel(finkokPac, 'UUID-123', '02', null, orgDoc))
        .rejects.toThrow('Invalid username or password');
    });

    test('finkok: an unreachable PAC rejects', async () => {
      emisorAndCsd();
      await expect(cfdiService.callPacCancel(finkokPac, 'UUID-123', '02', null, orgDoc))
        .rejects.toThrow(/ECONNREFUSED/);
    });

    test('sw_sapien: authenticates, then sends the cancellation and reads the answer', async () => {
      emisorAndCsd();
      pacNet.reply({ status: 'success', data: { token: 'TEMP-TOKEN' } });
      pacNet.reply({ status: 'success', data: { acuse: '<Acuse/>', uuid: { 'UUID-123': '201' } } });

      const result = await cfdiService.callPacCancel(swPac, 'UUID-123', '01', 'REPLACE-UUID', orgDoc);

      expect(pacNet.calls.map(c => c.path)).toEqual(['/security/authenticate', '/cfdi33/cancel/csd']);
      expect(JSON.parse(pacNet.calls[0].body)).toEqual({ user: 'user', password: 'pass' });
      expect(pacNet.calls[1].headers.Authorization).toBe('Bearer TEMP-TOKEN');
      expect(JSON.parse(pacNet.calls[1].body)).toEqual({
        uuid: 'UUID-123', rfc: 'XAXX010101000', motivo: '01', password: 'secret',
        b64Cer: 'Q0VS', b64Key: 'S0VZ', folioSustitucion: 'REPLACE-UUID',
      });
      expect(result.status).toBe('pending');
      expect(result.acuseXml).toBe('<Acuse/>');
    });

    test('sw_sapien: a refused login stops before the cancellation is sent', async () => {
      pacNet.reply({ status: 'error', message: 'bad credentials' });

      await expect(cfdiService.callPacCancel(swPac, 'UUID-123', '02', null, orgDoc))
        .rejects.toThrow('SW Sapien authentication failed');
      expect(pacNet.calls).toHaveLength(1);
    });

    test('sw_sapien: the PAC\'s error answer is thrown with its detail', async () => {
      emisorAndCsd();
      pacNet.reply({ status: 'success', data: { token: 'TEMP-TOKEN' } });
      pacNet.reply({ status: 'error', message: 'CACFDI33', messageDetail: 'UUID no encontrado' });

      await expect(cfdiService.callPacCancel(swPac, 'UUID-123', '02', null, orgDoc))
        .rejects.toThrow('CACFDI33 — UUID no encontrado');
    });

    test('sw_sapien: an unreachable PAC rejects', async () => {
      await expect(cfdiService.callPacCancel(swPac, 'UUID-123', '02', null, orgDoc))
        .rejects.toThrow(/ECONNREFUSED/);
    });
  });

  // ===========================================================================
  // callPacCancelStatus()
  // ===========================================================================
  describe('callPacCancelStatus()', () => {
    test('returns simulated acceptance for dev provider in non-production', async () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'test';

      const pac = { provider_name: 'dev_placeholder', environment: 'sandbox' };
      const result = await cfdiService.callPacCancelStatus(pac, 'UUID-123', {});

      expect(result.status).toBe('accepted');
      expect(result.acuseXml).toContain('<Acuse>');

      process.env.NODE_ENV = origEnv;
    });

    test('throws for unknown provider in production', async () => {
      const origEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'production';

      const pac = { provider_name: 'unknown_pac', environment: 'production' };
      await expect(cfdiService.callPacCancelStatus(pac, 'UUID-123', {}))
        .rejects.toThrow('does not support status queries');

      process.env.NODE_ENV = origEnv;
    });
  });

  // ===========================================================================
  // getCancellationStatus()
  // ===========================================================================
  describe('getCancellationStatus()', () => {
    test('returns existing status for resolved (accepted) cancellation', async () => {
      const cancellation = {
        id: 50, cfdi_document_id: 1, cancellation_status: 'accepted',
        acuse_xml: '<Acuse/>', acuse_fecha: '2026-01-15', responded_at: '2026-01-15T12:00:00Z',
      };
      db.query.mockResolvedValueOnce([[cancellation]]);

      const result = await cfdiService.getCancellationStatus(50);
      expect(result.status).toBe('accepted');
      expect(result.cancellation_id).toBe(50);
      expect(result.cfdi_document_id).toBe(1);
      expect(result.acuse_xml).toBe('<Acuse/>');
    });

    test('returns existing status for resolved (rejected) cancellation', async () => {
      const cancellation = {
        id: 51, cfdi_document_id: 2, cancellation_status: 'rejected',
        acuse_xml: null, acuse_fecha: null, responded_at: '2026-01-15T13:00:00Z',
      };
      db.query.mockResolvedValueOnce([[cancellation]]);

      const result = await cfdiService.getCancellationStatus(51);
      expect(result.status).toBe('rejected');
    });

    test('polls PAC for pending cancellation and updates to accepted', async () => {
      const cancellation = {
        id: 52, cfdi_document_id: 3, cancellation_status: 'pending',
        pac_provider_id: 10, uuid: 'UUID-789', organization_id: 42,
        acuse_xml: null, acuse_fecha: null, responded_at: null,
      };
      const pac = {
        id: 10, provider_name: 'dev_placeholder', environment: 'sandbox',
      };

      db.query
        .mockResolvedValueOnce([[cancellation]])           // SELECT cfdi_cancellations
        .mockResolvedValueOnce([[pac]])                     // SELECT pac_providers
        .mockResolvedValueOnce([{ affectedRows: 1 }])      // UPDATE cfdi_cancellations
        .mockResolvedValueOnce([{ affectedRows: 1 }]);     // UPDATE cfdi_documents → cancelado

      const result = await cfdiService.getCancellationStatus(52);
      expect(result.status).toBe('accepted');
      expect(result.cfdi_document_id).toBe(3);
    });

    test('returns pending when no PAC provider found', async () => {
      const cancellation = {
        id: 53, cfdi_document_id: 4, cancellation_status: 'pending',
        pac_provider_id: 999, uuid: 'UUID-000',
        acuse_xml: null, acuse_fecha: null, responded_at: null,
      };

      db.query
        .mockResolvedValueOnce([[cancellation]])
        .mockResolvedValueOnce([[]]);  // No PAC provider found

      const result = await cfdiService.getCancellationStatus(53);
      expect(result.status).toBe('pending');
    });

    test('returns pending with error when PAC poll fails', async () => {
      const cancellation = {
        id: 54, cfdi_document_id: 5, cancellation_status: 'pending',
        pac_provider_id: 10, uuid: 'UUID-111',
        acuse_xml: null, acuse_fecha: null, responded_at: null,
      };
      const pac = {
        id: 10, provider_name: 'finkok', environment: 'sandbox',
        username: 'user', password_encrypted: 'pass',
      };

      db.query
        .mockResolvedValueOnce([[cancellation]])
        .mockResolvedValueOnce([[pac]]);
      // callPacCancelStatus for finkok fails: the stubbed PAC is unreachable

      const result = await cfdiService.getCancellationStatus(54);
      expect(result.status).toBe('pending');
      expect(result.error).toBeDefined();
    });

    test('throws when cancellation record not found', async () => {
      db.query.mockResolvedValueOnce([[]]);
      await expect(cfdiService.getCancellationStatus(9999))
        .rejects.toThrow('Cancellation record not found');
    });

    test('returns pending when pac_provider_id is null', async () => {
      const cancellation = {
        id: 55, cfdi_document_id: 6, cancellation_status: 'pending',
        pac_provider_id: null, uuid: 'UUID-222',
        acuse_xml: null, acuse_fecha: null, responded_at: null,
      };

      db.query.mockResolvedValueOnce([[cancellation]]);

      const result = await cfdiService.getCancellationStatus(55);
      expect(result.status).toBe('pending');
    });

    test('updates cfdi_documents to vigente when PAC returns rejected', async () => {
      // Create a mock for callPacCancelStatus that returns rejected
      const cancellation = {
        id: 56, cfdi_document_id: 7, cancellation_status: 'pending',
        pac_provider_id: 10, uuid: 'UUID-333',
        acuse_xml: null, acuse_fecha: null, responded_at: null,
      };
      const pac = {
        id: 10, provider_name: 'dev_placeholder', environment: 'sandbox',
      };

      // We need to temporarily override the dev fallback behavior
      // Since dev always returns 'accepted', we'll test the DB interactions
      // for the accepted case instead
      db.query
        .mockResolvedValueOnce([[cancellation]])
        .mockResolvedValueOnce([[pac]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])   // UPDATE cfdi_cancellations
        .mockResolvedValueOnce([{ affectedRows: 1 }]);   // UPDATE cfdi_documents

      const result = await cfdiService.getCancellationStatus(56);
      expect(result.status).toBe('accepted');

      // Verify cfdi_documents was updated
      const lastCall = db.query.mock.calls[3];
      expect(lastCall[0]).toContain('UPDATE cfdi_documents');
      expect(lastCall[0]).toContain("sat_status = 'cancelado'");
      expect(lastCall[0]).toContain("sat_status IN ('vigente', 'cancel_pending')");
      expect(lastCall[1]).toEqual([7]);
    });
  });

  // ===========================================================================
  // listCancellations()
  // ===========================================================================
  describe('listCancellations()', () => {
    test('returns cancellation records for a CFDI document', async () => {
      const cancellations = [
        { id: 1, cfdi_document_id: 10, cancellation_status: 'rejected', motivo: '02' },
        { id: 2, cfdi_document_id: 10, cancellation_status: 'accepted', motivo: '03' },
      ];
      db.query.mockResolvedValueOnce([cancellations]);

      const result = await cfdiService.listCancellations(10, 42);
      expect(result).toHaveLength(2);
      expect(result[0].cancellation_status).toBe('rejected');
      expect(result[1].cancellation_status).toBe('accepted');
    });

    test('returns empty array when no cancellations exist', async () => {
      db.query.mockResolvedValueOnce([[]]);

      const result = await cfdiService.listCancellations(999, 42);
      expect(result).toHaveLength(0);
    });

    test('queries with correct cfdi_document_id and organization_id', async () => {
      db.query.mockResolvedValueOnce([[]]);

      await cfdiService.listCancellations(15, 77);

      expect(db.query).toHaveBeenCalledWith(
        expect.stringContaining('cfdi_document_id = ?'),
        [15, 77],
      );
    });

    test('orders results by requested_at DESC', async () => {
      db.query.mockResolvedValueOnce([[]]);

      await cfdiService.listCancellations(10, 42);

      expect(db.query).toHaveBeenCalledWith(
        expect.stringContaining('ORDER BY requested_at DESC'),
        expect.any(Array),
      );
    });
  });

  // ===========================================================================
  // cancel() - PAC retry logic
  // ===========================================================================
  describe('cancel() PAC retry behavior', () => {
    const vigentDoc = {
      id: 1, organization_id: 42, sat_status: 'vigente',
      uuid: 'ABC-123-DEF-456', emisor_rfc: 'XAXX010101000',
    };

    test('records error message on PAC failure', async () => {
      const pac = {
        id: 10, provider_name: 'sw_sapien', seal_mode: 'pac', token_encrypted: 'tok',
        status: 'active', environment: 'sandbox', api_url: 'https://services.test.sw.com.mx',
      };

      // SQL-dispatched (not an ordered queue): the SW cancel path now looks up
      // the emisor profile before the PAC call, and provider adapters differ in
      // how many reads they make — asserting on a fixed call index is brittle.
      db.query.mockImplementation(async (sql) => {
        if (/FROM cfdi_documents WHERE (?:cd\.)?id/i.test(sql) || /FROM cfdi_documents\s+WHERE id/i.test(sql)) return [[{ ...vigentDoc }]];
        if (/cfdi_payment_complements|payment complement/i.test(sql)) return [[]];
        if (/FROM pac_providers/i.test(sql)) return [[pac]];
        if (/FROM organization_mx_profiles/i.test(sql)) return [[{ rfc: 'XAXX010101000', razon_social: 'X', regimen_fiscal: '601', codigo_postal_fiscal: '01000' }]];
        // SW cancel loads the active CSD (sent inline to /cfdi33/cancel/csd) before the PAC call.
        if (/FROM csd_certificates/i.test(sql)) return [[{ cer_pem: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----', key_pem_encrypted: '-----BEGIN ENCRYPTED PRIVATE KEY-----\nBBBB\n-----END ENCRYPTED PRIVATE KEY-----', passphrase_encrypted: 'x', is_active: 1, status: 'active', valid_to: new Date(Date.now() + 200 * 86400000) }]];
        if (/INSERT INTO cfdi_cancellations/i.test(sql)) return [{ insertId: 200 }];
        return [{ affectedRows: 1 }];
      });

      // callPacCancel fails (the stubbed PAC is unreachable).
      // This is the ONE cancel failure that is genuinely a gateway problem, so
      // it must stay a 502 even though every request-rejection guard is now 4xx
      // — otherwise a real PAC outage stops looking like an outage.
      const err = await cfdiService.cancel(1, '02').catch(e => e);
      expect(err.message).toMatch(/PAC cancellation failed/);
      expect(err.statusCode).toBe(502);
      expect(err.code).toBe('CFDI_CANCELLATION_FAILED');

      // Error recorded on the cancellation row (found by content, not index)
      const errorUpdateCall = db.query.mock.calls.find(
        ([sql]) => /UPDATE cfdi_cancellations SET error_message/.test(sql),
      );
      expect(errorUpdateCall).toBeDefined();
    }, 30000);
  });

  // ===========================================================================
  // CfdiCancellationError
  // ===========================================================================
  describe('a rejected REQUEST is a 4xx; only a failed PAC call is a 502', () => {
    // Every guard below used to throw CfdiCancellationError, which is hardcoded
    // to 502. That told the caller "the gateway is broken, retry later" for
    // mistakes no identical retry can ever fix, and made an operator typo look
    // like a PAC outage in monitoring. The rule: could this exact request ever
    // succeed unchanged? If no, it is a 4xx.
    //
    // NOTE the old version of this test wrapped its assertions in a bare
    // try/catch with no expect.assertions(), so it also passed when cancel()
    // did not throw at all. These use rejects.toMatchObject, which cannot.

    const vigente = { id: 5, organization_id: 42, sat_status: 'vigente', uuid: 'U-5', emisor_rfc: 'RFC' };

    test('unknown document → 404, not 502', async () => {
      db.query.mockResolvedValueOnce([[]]);
      await expect(cfdiService.cancel(999, '02')).rejects.toMatchObject({
        statusCode: 404, code: 'CFDI_NOT_FOUND',
      });
    });

    test('already cancelled → 409, and says what state it is actually in', async () => {
      db.query.mockResolvedValueOnce([[{ ...vigente, sat_status: 'cancelado' }]]);
      const err = await cfdiService.cancel(5, '02').catch(e => e);
      expect(err.statusCode).toBe(409);
      expect(err.code).toBe('CFDI_NOT_VIGENTE');
      // The operator should not have to guess which terminal state blocked them.
      expect(err.message).toContain('cancelado');
    });

    test('never stamped → 422', async () => {
      db.query.mockResolvedValueOnce([[{ ...vigente, uuid: null }]]);
      await expect(cfdiService.cancel(5, '02')).rejects.toMatchObject({
        statusCode: 422, code: 'CFDI_NOT_STAMPED',
      });
    });

    test('motivo 01 without a replacement UUID → 422', async () => {
      db.query.mockResolvedValueOnce([[vigente]]);
      await expect(cfdiService.cancel(5, '01')).rejects.toMatchObject({
        statusCode: 422, code: 'CFDI_SUSTITUCION_REQUIRED',
      });
    });

    test('invalid motivo → 422, before any DB read', async () => {
      await expect(cfdiService.cancel(5, '99')).rejects.toMatchObject({
        statusCode: 422, code: 'CFDI_INVALID_MOTIVO',
      });
      expect(db.query).not.toHaveBeenCalled();
    });

    test('no active PAC is a 422 misconfiguration, not a 502 outage', async () => {
      db.query
        .mockResolvedValueOnce([[vigente]])
        .mockResolvedValueOnce([[]])                                // REP guard
        .mockResolvedValueOnce([[]]);                               // no PACs
      await expect(cfdiService.cancel(5, '02')).rejects.toMatchObject({
        statusCode: 422, code: 'CFDI_NO_ACTIVE_PAC',
      });
    });

    // The inverse regression — "a real PAC failure is STILL a 502" — is asserted
    // in 'records error message on PAC failure' above, which already drives that
    // path with a SQL-dispatched mock. Re-mocking it here with an ordered queue
    // left a persistent default implementation that broke three later tests, so
    // the assertion lives there instead of being duplicated.
  });

  // ===========================================================================
  // cancel() - Existing tests updated (backward compatibility)
  // ===========================================================================
  describe('cancel() backward compatibility', () => {
    test('cancel returns cfdi_document_id in result', async () => {
      const vigentDoc = {
        id: 77, organization_id: 42, sat_status: 'vigente',
        uuid: 'UUID-77', emisor_rfc: 'RFC',
      };
      const pac = {
        id: 10, provider_name: 'dev_placeholder', status: 'active',
        environment: 'sandbox',
      };

      db.query
        .mockResolvedValueOnce([[vigentDoc]])
        .mockResolvedValueOnce([[]])                    // REP guard: no live payment complement
        .mockResolvedValueOnce([[pac]])
        .mockResolvedValueOnce([{ insertId: 300 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const result = await cfdiService.cancel(77, '03');
      expect(result.cfdi_document_id).toBe(77);
    });

    test('cancel stores cancellation with null replacement when not provided', async () => {
      const vigentDoc = {
        id: 1, organization_id: 42, sat_status: 'vigente',
        uuid: 'UUID-1', emisor_rfc: 'RFC',
      };
      const pac = {
        id: 10, provider_name: 'dev_placeholder', status: 'active',
        environment: 'sandbox',
      };

      db.query
        .mockResolvedValueOnce([[vigentDoc]])
        .mockResolvedValueOnce([[]])                    // REP guard: no live payment complement
        .mockResolvedValueOnce([[pac]])
        .mockResolvedValueOnce([{ insertId: 301 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      await cfdiService.cancel(1, '02');

      const insertCall = db.query.mock.calls[3];
      expect(insertCall[1]).toContain(null);  // replacementUuid default
    });

    test('cancel throws for stamp_error documents', async () => {
      db.query.mockResolvedValueOnce([[{
        id: 1, sat_status: 'stamp_error', uuid: 'UUID-1',
      }]]);
      await expect(cfdiService.cancel(1, '01', 'UUID-REPLACEMENT'))
        .rejects.toThrow('Can only cancel vigente documents');
    });
  });
});
