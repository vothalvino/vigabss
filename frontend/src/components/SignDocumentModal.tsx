// =============================================================================
// Sign a legal document on the device
// =============================================================================
// The client reads the frozen text and signs on the screen in front of them.
// Used by the Work Orders page and by field mode; the server decides which
// documents exist and which ones block a visit.
// =============================================================================

import { useEffect, useState, lazy, Suspense } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { styles, modalStyles } from '@/pages/crudStyles';
import {
  CommunicationOptInFields,
  type CommunicationContacts,
  type CommunicationOptIns,
  type SigningPrivacyNotice,
} from '@/components/CommunicationOptInFields';
import {
  MxSandboxDocumentBanner,
  type MxContractEnvironment,
} from '@/components/MxContractEnvironment';
import { SignatureCanvas } from '@/components/SignatureCanvas';

// The markdown renderer is its own chunk (FE-21).
const MarkdownView = lazy(() => import('@/components/MarkdownView'));

export interface SignedDocSummary {
  id: number; template_type: string; title: string; status: string;
  signer_name: string | null; signed_at: string | null;
}

interface SignedDocDetail extends SignedDocSummary {
  rendered_body: string;
  mx_contract_environment?: MxContractEnvironment | null;
  communication_contacts?: CommunicationContacts;
  privacy_notice?: SigningPrivacyNotice | null;
  communication_choices_recorded?: boolean;
}

function capturesCommunicationChoices(templateType: string): boolean {
  return templateType === 'activation_contract' || templateType === 'service_acknowledgment';
}

function needsCommunicationChoices(document: SignedDocDetail): boolean {
  return capturesCommunicationChoices(document.template_type) && document.communication_choices_recorded !== true;
}

export function SignDocumentModal({ docId, onClose, onSigned }: {
  docId: number; onClose: () => void; onSigned: () => void;
}) {
  const { t } = useTranslation();
  const [signerName, setSignerName] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [communicationOptIns, setCommunicationOptIns] = useState<CommunicationOptIns>({
    email: false,
    sms: false,
    whatsapp: false,
  });
  const [communicationChoicesConfirmed, setCommunicationChoicesConfirmed] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const docQ = useQuery({
    queryKey: ['signed-document', docId],
    queryFn: async () => {
      const res = await (api.GET as unknown as (p: string, o: unknown) => Promise<{ data?: unknown; error?: unknown }>)(
        '/signed-documents/{id}', { params: { path: { id: docId } } },
      );
      if (res.error) throw new Error('Failed to load the document');
      return (res.data as { data: SignedDocDetail }).data;
    },
  });

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  async function submit() {
    if (!signerName.trim()) { setErr(t('workOrders.documents.signerRequired')); return; }
    if (!signature) { setErr(t('workOrders.documents.signatureRequired')); return; }
    const captureChoices = Boolean(docQ.data && needsCommunicationChoices(docQ.data));
    const privacyNotice = docQ.data?.privacy_notice;
    if (captureChoices && !privacyNotice) { setErr(t('communicationOptIn.privacyUnavailable')); return; }
    if (captureChoices && !communicationChoicesConfirmed) { setErr(t('communicationOptIn.reviewRequired')); return; }
    const body: Record<string, unknown> = {
      signer_name: signerName.trim(),
      signature_image: signature,
    };
    if (captureChoices && privacyNotice) {
      body.communication_opt_ins = communicationOptIns;
      body.communication_choices_confirmed = true;
      body.privacy_notice_version = privacyNotice.version;
      body.privacy_notice_hash = privacyNotice.hash;
    }
    setErr('');
    setBusy(true);
    try {
      const res = await (api.POST as unknown as (p: string, o: unknown) => Promise<{ error?: { error?: { message?: string } } }>)(
        '/signed-documents/{id}/sign',
        { params: { path: { id: docId } }, body },
      );
      if (res.error) throw new Error(res.error.error?.message || 'Failed to sign');
      onSigned();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to sign');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div style={{ ...modalStyles.panel, maxWidth: 640 }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('workOrders.documents.signTitle')}>
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{docQ.data?.title ?? t('workOrders.documents.signTitle')}</h2>
          <button
            type="button"
            style={{ ...modalStyles.closeBtn, minWidth: 44, minHeight: 44 }}
            onClick={onClose}
            aria-label={t('common.close')}
          >✕</button>
        </div>
        <div style={{ ...modalStyles.form, maxHeight: '70vh', overflowY: 'auto' }}>
          {docQ.isLoading && <p>{t('common.loading')}</p>}
          {docQ.isError && (
            <div>
              <p role="alert" style={{ color: 'var(--danger)', fontSize: '0.85rem' }}>
                {t('workOrders.documents.loadFailed')}
              </p>
              <div style={modalStyles.actions}>
                <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('common.cancel')}</button>
                <button type="button" style={styles.btnPrimary} onClick={() => void docQ.refetch()}>
                  {t('common.retry')}
                </button>
              </div>
            </div>
          )}
          {docQ.data && (
            <>
              <MxSandboxDocumentBanner environment={docQ.data.mx_contract_environment} />
              <div style={{ border: '1px solid var(--border-color, #e5e7eb)', borderRadius: 8, padding: '0.75rem', background: 'var(--bg-subtle, #f9fafb)' }}>
                <Suspense fallback={null}>
                  <MarkdownView markdown={docQ.data.rendered_body} />
                </Suspense>
              </div>
              {docQ.data.status === 'signed' ? (
                <p style={{ margin: 0, fontSize: '0.85rem' }}>
                  ✅ {t('workOrders.documents.alreadySigned', { name: docQ.data.signer_name ?? '' })}
                </p>
              ) : (
                <>
                  <label style={modalStyles.label}>
                    {t('workOrders.documents.signerName')}
                    <input style={modalStyles.input} value={signerName} onChange={e => setSignerName(e.target.value)} maxLength={200} />
                  </label>
                  <span style={modalStyles.label}>{t('workOrders.documents.signHere')}</span>
                  <SignatureCanvas onChange={setSignature} />
                  {needsCommunicationChoices(docQ.data) ? (
                    <CommunicationOptInFields
                      contacts={docQ.data.communication_contacts ?? { email: false, phone: false }}
                      privacyNotice={docQ.data.privacy_notice ?? null}
                      value={communicationOptIns}
                      onChange={setCommunicationOptIns}
                      confirmed={communicationChoicesConfirmed}
                      onConfirmedChange={setCommunicationChoicesConfirmed}
                      disabled={busy}
                    />
                  ) : capturesCommunicationChoices(docQ.data.template_type) ? (
                    <p data-testid="communication-choices-recorded" style={{ color: 'var(--text-secondary)', fontSize: '0.84rem' }}>
                      {t('communicationOptIn.alreadyRecorded')}
                    </p>
                  ) : null}
                  {err && <p style={{ color: 'var(--danger)', fontSize: '0.85rem', margin: 0 }}>{err}</p>}
                  <div style={modalStyles.actions}>
                    <button type="button" style={styles.btnSecondary} onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
                    <button
                      type="button"
                      style={styles.btnPrimary}
                      onClick={submit}
                      disabled={busy || (
                        needsCommunicationChoices(docQ.data)
                        && (!communicationChoicesConfirmed || !docQ.data.privacy_notice)
                      )}
                    >
                      {busy ? t('workOrders.documents.signing') : t('workOrders.documents.signButton')}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
