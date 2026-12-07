// =============================================================================
// VigaBSS 5.0 — Invoice Settings (§2.2B)
// =============================================================================
// Admin/billing page for configuring per-org invoice branding:
// logo URL, header color, footer legal text, payment instructions.
// These are applied by pdfService.generateInvoicePdf at PDF render time.
// =============================================================================

import { useState, useEffect, useId } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { authedFetch } from '@/api/client';
import { useAuth } from '@/auth/AuthContext';
import { Link } from 'react-router-dom';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface InvoiceSettingsData {
  id?: number;
  organization_id?: number;
  logo_url: string | null;
  header_color: string | null;
  footer_legal: string | null;
  payment_instructions: string | null;
  /** The letters before invoice numbers; empty = the organization's default. */
  number_prefix?: string | null;
  default_number_prefix?: string;
  effective_number_prefix?: string;
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

const API = '/api/v1';

async function fetchSettings(): Promise<InvoiceSettingsData> {
  const res = await authedFetch(`${API}/invoice-settings`);
  if (!res.ok) throw new Error('Failed to load invoice settings');
  return res.json();
}

async function saveSettings(body: Partial<InvoiceSettingsData>): Promise<InvoiceSettingsData> {
  const res = await authedFetch(`${API}/invoice-settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    // The server's reason (a prefix it does not accept), when it gave one.
    const reply = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(reply.error?.message || '');
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const card: React.CSSProperties = {
  background: 'var(--bg-card)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  padding: '24px',
  maxWidth: 640,
};
const fieldGroup: React.CSSProperties = { marginBottom: 16 };
const labelStyle: React.CSSProperties = { display: 'block', fontWeight: 600, marginBottom: 4, fontSize: 14 };
const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  border: '1px solid var(--border-strong)',
  borderRadius: 6,
  fontSize: 14,
  boxSizing: 'border-box',
};
const textareaStyle: React.CSSProperties = { ...inputStyle, minHeight: 80, resize: 'vertical' };
const saveBtn: React.CSSProperties = {
  padding: '9px 20px',
  background: '#1a5276',
  color: '#fff',
  border: 'none',
  borderRadius: 6,
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function InvoiceSettings() {
  const fieldId = useId();
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();

  const [form, setForm] = useState<InvoiceSettingsData>({
    logo_url: '',
    header_color: '#1a5276',
    footer_legal: '',
    payment_instructions: '',
    number_prefix: '',
  });
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const { data, isLoading, isError, isSuccess, refetch } = useQuery({
    queryKey: ['invoice-settings'],
    queryFn: fetchSettings,
  });

  useEffect(() => {
    if (data) {
      setForm({
        logo_url: data.logo_url || '',
        header_color: data.header_color || '#1a5276',
        footer_legal: data.footer_legal || '',
        payment_instructions: data.payment_instructions || '',
        number_prefix: data.number_prefix || '',
      });
    }
  }, [data]);

  const mutation = useMutation({
    mutationFn: saveSettings,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['invoice-settings'] });
      setMsg({ type: 'success', text: t('invoiceSettings.saved') });
      setTimeout(() => setMsg(null), 3000);
    },
    onError: (err: unknown) => {
      setMsg({ type: 'error', text: (err instanceof Error && err.message) || t('invoiceSettings.saveError') });
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!isSuccess) return;
    mutation.mutate(form);
  };

  if (!user) return null;

  return (
    <div style={{ padding: '24px 32px' }}>
      <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 20 }}>
        {t('invoiceSettings.title')}
      </h1>

      {/* The tax-invoice (CFDI) series and the fiscal identity live on the
          organization, not here; this takes the reader there. */}
      {user?.organization_locale === 'MX' && user.organization_id != null && (
        <p style={{ margin: '0 0 16px', fontSize: 14 }}>
          {t('invoiceSettings.fiscalHint')}{' '}
          <Link to={`/organizations/${user.organization_id}?tab=fiscal`}>{t('invoiceSettings.fiscalLink')}</Link>
        </p>
      )}

      {isLoading && <p>{t('common.loading')}</p>}
      {/* Without the stored settings the form only holds defaults; saving
          them would overwrite the real configuration. */}
      {isError && (
        <p role="alert" style={{ color: 'var(--danger)' }}>
          {t('common.loadError')}{' '}
          <button type="button" onClick={() => refetch()}>{t('common.retry')}</button>
        </p>
      )}

      <form onSubmit={handleSubmit} style={card}>
        {msg && (
          <div style={{
            padding: '10px 14px',
            borderRadius: 6,
            marginBottom: 16,
            background: msg.type === 'success' ? '#d1fae5' : '#fee2e2',
            color: msg.type === 'success' ? '#065f46' : '#991b1b',
            fontSize: 14,
          }}>
            {msg.text}
          </div>
        )}

        <div style={fieldGroup}>
          <label htmlFor={`${fieldId}-0`} style={labelStyle}>{t('invoiceSettings.numberPrefix')}</label>
          <input id={`${fieldId}-0`}
            style={{ ...inputStyle, maxWidth: 180, textTransform: 'uppercase' }}
            maxLength={10}
            value={form.number_prefix ?? ''}
            placeholder={data?.default_number_prefix ?? ''}
            aria-describedby={`${fieldId}-0-hint`}
            onChange={e => setForm(f => ({ ...f, number_prefix: e.target.value.toUpperCase() }))}
          />
          <p id={`${fieldId}-0-hint`} style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            {t('invoiceSettings.numberPrefixHint', {
              example: `${(form.number_prefix || '').trim().replace(/-+$/, '') || data?.default_number_prefix || 'INV'}-000123`,
              fallback: data?.default_number_prefix ?? 'INV',
            })}
          </p>
        </div>

        <div style={fieldGroup}>
          <label htmlFor={`${fieldId}-1`} style={labelStyle}>{t('invoiceSettings.logoUrl')}</label>
          <input id={`${fieldId}-1`}
            style={inputStyle}
            type="url"
            placeholder={t('invoiceSettings.logoUrlPlaceholder')}
            value={form.logo_url || ''}
            onChange={e => setForm(f => ({ ...f, logo_url: e.target.value || null }))}
          />
        </div>

        <div style={fieldGroup}>
          <label htmlFor={`${fieldId}-2`} style={labelStyle}>{t('invoiceSettings.headerColor')}</label>
          <input id={`${fieldId}-2`}
            style={{ ...inputStyle, width: 120 }}
            type="color"
            value={form.header_color || '#1a5276'}
            onChange={e => setForm(f => ({ ...f, header_color: e.target.value }))}
          />
          <span style={{ marginLeft: 10, fontSize: 13, color: 'var(--text-muted)' }}>
            {form.header_color || '#1a5276'}
          </span>
        </div>

        <div style={fieldGroup}>
          <label htmlFor={`${fieldId}-3`} style={labelStyle}>{t('invoiceSettings.footerLegal')}</label>
          <textarea id={`${fieldId}-3`}
            style={textareaStyle}
            placeholder={t('invoiceSettings.footerLegalPlaceholder')}
            value={form.footer_legal || ''}
            onChange={e => setForm(f => ({ ...f, footer_legal: e.target.value || null }))}
          />
        </div>

        <div style={fieldGroup}>
          <label htmlFor={`${fieldId}-4`} style={labelStyle}>{t('invoiceSettings.paymentInstructions')}</label>
          <textarea id={`${fieldId}-4`}
            style={textareaStyle}
            placeholder={t('invoiceSettings.paymentInstructionsPlaceholder')}
            value={form.payment_instructions || ''}
            onChange={e => setForm(f => ({ ...f, payment_instructions: e.target.value || null }))}
          />
        </div>

        <button type="submit" style={saveBtn} disabled={!isSuccess || mutation.isPending}>
          {mutation.isPending ? t('common.saving') : t('common.save')}
        </button>
      </form>
    </div>
  );
}
