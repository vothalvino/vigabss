// A list the company keeps for its own website: its branches, or its notices.
// Rows are added, changed and removed here and go out in the website feed.
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { useMutation } from '@/api/useMutation';

type Kind = 'branches' | 'notices';
interface Field { key: string; type?: 'text' | 'date' | 'url' | 'textarea' | 'number'; max?: number; required?: boolean }
type Row = { id: number; show_on_website: boolean } & Record<string, string | number | boolean | null>;

const FIELDS: Record<Kind, Field[]> = {
  branches: [
    { key: 'name', max: 150, required: true },
    { key: 'address', max: 255 },
    { key: 'city', max: 100 },
    { key: 'state', max: 100 },
    { key: 'zip_code', max: 20 },
    { key: 'phone', max: 30 },
    { key: 'opening_hours', max: 500 },
    { key: 'map_url', type: 'url', max: 500 },
    { key: 'sort_order', type: 'number' },
  ],
  notices: [
    { key: 'title', max: 200, required: true },
    { key: 'body', type: 'textarea', max: 10000 },
    { key: 'published_on', type: 'date', required: true },
    { key: 'expires_on', type: 'date' },
  ],
};

/** The line that names a row in the list. */
function summary(kind: Kind, row: Row): string {
  if (kind === 'branches') return [row.name, row.address, row.city, row.opening_hours].filter(Boolean).join(' · ');
  return [row.title, row.published_on, row.expires_on ? `→ ${row.expires_on}` : null].filter(Boolean).join(' · ');
}

export function WebsiteListCard({ orgId, kind }: { orgId: number; kind: Kind }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const queryKey = ['organization-website', kind, orgId];
  // null = the form is closed; 'new' = adding; a number = changing that row.
  const [editing, setEditing] = useState<'new' | number | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [shown, setShown] = useState(true);
  const [removing, setRemoving] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useQuery({
    queryKey,
    queryFn: () => apiFetch<{ data: Row[] }>(`/api/v1/organizations/${orgId}/${kind}`).then(r => r.data),
    retry: false,
  });

  const done = () => { setEditing(null); setRemoving(null); setError(null); void qc.invalidateQueries({ queryKey }); };
  const failed = (e: Error) => setError(e.message || t('websiteList.changeError'));

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, string | number | boolean> = { show_on_website: shown };
      for (const field of FIELDS[kind]) {
        const value = (form[field.key] ?? '').trim();
        if (field.type === 'number') body[field.key] = Number(value) || 0;
        // A new row leaves empty fields out; a changed row sends them so they are cleared.
        else if (value || editing !== 'new') body[field.key] = value;
      }
      return editing === 'new'
        ? apiFetch(`/api/v1/organizations/${orgId}/${kind}`, { method: 'POST', body: JSON.stringify(body) })
        : apiFetch(`/api/v1/organizations/${orgId}/${kind}/${editing}`, { method: 'PUT', body: JSON.stringify(body) });
    },
    onSuccess: done,
    onError: failed,
  });

  const remove = useMutation({
    mutationFn: (id: number) => apiFetch(`/api/v1/organizations/${orgId}/${kind}/${id}`, { method: 'DELETE' }),
    onSuccess: done,
    onError: failed,
  });

  const open = (row: Row | null) => {
    setError(null);
    setRemoving(null);
    setEditing(row ? row.id : 'new');
    setShown(row ? row.show_on_website : true);
    setForm(Object.fromEntries(FIELDS[kind].map(f => [f.key, row?.[f.key] == null ? '' : String(row[f.key])])));
  };

  const missing = FIELDS[kind].some(f => f.required && !(form[f.key] ?? '').trim());
  const titleId = `website-${kind}-title`;

  return (
    <section style={box} aria-labelledby={titleId}>
      <h3 id={titleId} style={{ margin: '0 0 4px', fontSize: '1rem' }}>{t(`websiteList.${kind}.title`)}</h3>
      <p style={hint}>{t(`websiteList.${kind}.hint`)}</p>
      {rows.isError && <p role="alert" style={{ ...hint, color: 'var(--danger)' }}>{t('websiteList.loadError')}</p>}
      {rows.data?.length === 0 && editing === null && <p style={hint}>{t(`websiteList.${kind}.empty`)}</p>}

      <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {rows.data?.map(row => (
          <li key={row.id} style={item}>
            <span style={{ flex: 1, minWidth: 200 }}>
              {summary(kind, row)}
              {!row.show_on_website && <em style={{ color: 'var(--text-secondary)' }}> — {t('websiteList.hidden')}</em>}
            </span>
            {removing === row.id ? (
              <>
                <button type="button" className="btn btn-primary" disabled={remove.isPending} onClick={() => remove.mutate(row.id)}>{t('websiteList.removeConfirm')}</button>
                <button type="button" className="btn" onClick={() => setRemoving(null)}>{t('websiteList.cancel')}</button>
              </>
            ) : (
              <>
                <button type="button" className="btn" onClick={() => open(row)}>{t('websiteList.edit')}</button>
                <button type="button" className="btn" onClick={() => { setEditing(null); setRemoving(row.id); }}>{t('websiteList.remove')}</button>
              </>
            )}
          </li>
        ))}
      </ul>

      {editing === null ? (
        <button type="button" className="btn btn-primary" style={{ marginTop: 12 }} onClick={() => open(null)}>{t(`websiteList.${kind}.add`)}</button>
      ) : (
        <form style={{ marginTop: 12 }} onSubmit={e => { e.preventDefault(); if (!missing) save.mutate(); }}>
          {FIELDS[kind].map(field => (
            <label key={field.key} style={label}>
              {t(`websiteList.${kind}.fields.${field.key}`)}{field.required ? ' *' : ''}
              {field.type === 'textarea' ? (
                <textarea style={{ ...input, minHeight: 90 }} maxLength={field.max} value={form[field.key] ?? ''}
                  onChange={e => setForm(f => ({ ...f, [field.key]: e.target.value }))} />
              ) : (
                <input style={input} type={field.type ?? 'text'} maxLength={field.max} value={form[field.key] ?? ''}
                  onChange={e => setForm(f => ({ ...f, [field.key]: e.target.value }))} />
              )}
            </label>
          ))}
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.9rem', margin: '4px 0 12px' }}>
            <input type="checkbox" checked={shown} onChange={e => setShown(e.target.checked)} />
            {t('websiteList.show')}
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" className="btn btn-primary" disabled={missing || save.isPending}>{t('websiteList.save')}</button>
            <button type="button" className="btn" onClick={() => { setEditing(null); setError(null); }}>{t('websiteList.cancel')}</button>
          </div>
        </form>
      )}
      {error && <p role="alert" style={{ ...hint, color: 'var(--danger)', marginTop: 10 }}>{error}</p>}
    </section>
  );
}

const box: React.CSSProperties = {
  border: '1px solid var(--border)', borderRadius: 8, padding: 16, margin: '20px 0', background: 'var(--bg-card)',
};
const hint: React.CSSProperties = { margin: '0 0 12px', color: 'var(--text-secondary)', fontSize: '0.85rem' };
const item: React.CSSProperties = {
  display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderBottom: '1px solid var(--border)', fontSize: '0.9rem',
};
const label: React.CSSProperties = { display: 'block', fontSize: '0.85rem', marginBottom: 10 };
const input: React.CSSProperties = { display: 'block', width: '100%', marginTop: 4, padding: '6px 8px' };
