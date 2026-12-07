// =============================================================================
// VigaBSS 5.0 — public referral form (/referido/:code)
// =============================================================================
// Opened from a client's personal link, with no login. Shows who invites and
// takes a name and a way to be reached; the company then gets in touch. A link
// of a company that has referrals off reads as a link that does not exist.
// =============================================================================
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

interface Invite { referrer: string; organization: string | null }

async function readInvite(code: string): Promise<Invite | null> {
  const res = await fetch(`/api/v1/public/referral/${encodeURIComponent(code)}`, { credentials: 'omit', headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  return ((await res.json()) as { data: Invite }).data;
}

const page: React.CSSProperties = { minHeight: '100vh', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '2rem 1rem', background: 'var(--bg)', color: 'var(--text)' };
const card: React.CSSProperties = { width: '100%', maxWidth: 440, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 12, padding: '1.5rem' };
const field: React.CSSProperties = { display: 'block', width: '100%', boxSizing: 'border-box', marginTop: 4, marginBottom: 12, padding: '0.55rem 0.7rem', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: '1rem' };

export default function PublicReferral() {
  const { t } = useTranslation();
  const { code = '' } = useParams<{ code: string }>();
  const { data: invite, isLoading } = useQuery({ queryKey: ['public-referral', code], queryFn: () => readInvite(code), retry: false });
  const [form, setForm] = useState({ name: '', phone: '', email: '', address: '', city: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(prev => ({ ...prev, [key]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form.phone.trim() && !form.email.trim()) { setError(t('publicReferral.needContact')); return; }
    setBusy(true); setError('');
    try {
      const res = await fetch(`/api/v1/public/referral/${encodeURIComponent(code)}`, {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(form),
      });
      if (res.ok) { setDone(true); return; }
      const body = await res.json().catch(() => ({})) as { error?: { message?: string } };
      setError(body.error?.message || t('publicReferral.failed'));
    } catch {
      setError(t('publicReferral.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={page}>
      <div style={card}>
        {isLoading && <p>{t('publicReferral.loading')}</p>}
        {!isLoading && !invite && <p role="alert">{t('publicReferral.unknown')}</p>}
        {invite && done && (
          <>
            <h1 style={{ fontSize: '1.3rem', margin: '0 0 0.5rem' }}>{t('publicReferral.thanks')}</h1>
            <p style={{ margin: 0 }}>{t('publicReferral.thanksBody', { organization: invite.organization ?? '' })}</p>
          </>
        )}
        {invite && !done && (
          <form onSubmit={submit}>
            <h1 style={{ fontSize: '1.3rem', margin: '0 0 0.25rem' }}>{invite.organization ?? t('publicReferral.title')}</h1>
            <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)' }}>{t('publicReferral.invitedBy', { name: invite.referrer })}</p>
            <label>{t('publicReferral.name')}
              <input style={field} required maxLength={200} autoComplete="name" value={form.name} onChange={set('name')} />
            </label>
            <label>{t('publicReferral.phone')}
              <input style={field} type="tel" maxLength={30} autoComplete="tel" value={form.phone} onChange={set('phone')} />
            </label>
            <label>{t('publicReferral.email')}
              <input style={field} type="email" maxLength={255} autoComplete="email" value={form.email} onChange={set('email')} />
            </label>
            <label>{t('publicReferral.address')}
              <input style={field} maxLength={500} autoComplete="street-address" value={form.address} onChange={set('address')} />
            </label>
            <label>{t('publicReferral.city')}
              <input style={field} maxLength={100} autoComplete="address-level2" value={form.city} onChange={set('city')} />
            </label>
            {error && <p role="alert" style={{ color: 'var(--danger)', margin: '0 0 0.75rem' }}>{error}</p>}
            <button type="submit" disabled={busy}
              style={{ width: '100%', padding: '0.7rem', borderRadius: 8, border: 'none', background: 'var(--accent)', color: 'var(--accent-fg)', fontWeight: 700, fontSize: '1rem', cursor: 'pointer' }}>
              {busy ? t('publicReferral.sending') : t('publicReferral.send')}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
