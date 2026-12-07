// =============================================================================
// VigaBSS 5.0 — Promotions
// =============================================================================
// Page at /promotions. A promotion is one of two things:
//   • install — chosen on a new contract; lowers the installation charge, the
//     monthly price of the first invoices, or both;
//   • product — lowers the price of one inventory product while it is in force.
// The form shows only the fields its kind uses. The server checks that a
// promotion makes sense as a whole before saving it.
// =============================================================================
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import { apiFetch } from '@/api/apiFetch';
import { fetchSellableInventoryItems } from '@/api/addonCatalog';
import { styles, modalStyles, RequiredMark } from './crudStyles';

type DiscountType = 'percentage' | 'fixed_amount';
type Kind = 'install' | 'product';

export interface Promotion {
  id: number;
  name: string;
  description: string | null;
  kind: Kind;
  install_discount_type: DiscountType | null;
  install_discount_value: number | string | null;
  monthly_discount_type: DiscountType | null;
  monthly_discount_value: number | string | null;
  monthly_discount_months: number | null;
  inventory_item_id: number | null;
  discount_type: DiscountType | null;
  discount_value: number | string | null;
  starts_at: string | null;
  ends_at: string | null;
  is_active: number | boolean;
  times_used?: number;
}

interface ListResponse { data: Promotion[]; meta: { total: number; page: number; totalPages: number } }

const amount = (type: DiscountType | null, value: number | string | null) =>
  (type === 'percentage' ? `${Number(value)}%` : `$${Number(value).toFixed(2)}`);

/** One line saying what a promotion gives, e.g. "Installation −100% · Monthly −50% for 3 months". */
export function describePromotion(p: Pick<Promotion, 'kind' | 'install_discount_type' | 'install_discount_value' | 'monthly_discount_type' | 'monthly_discount_value' | 'monthly_discount_months' | 'discount_type' | 'discount_value'>, t: (key: string, opts?: Record<string, unknown>) => string): string {
  if (p.kind === 'product') {
    return p.discount_type ? t('promotions.gives.product', { amount: amount(p.discount_type, p.discount_value) }) : '—';
  }
  const parts: string[] = [];
  if (p.install_discount_type) parts.push(t('promotions.gives.install', { amount: amount(p.install_discount_type, p.install_discount_value) }));
  if (p.monthly_discount_type) {
    parts.push(t('promotions.gives.monthly', { amount: amount(p.monthly_discount_type, p.monthly_discount_value), count: Number(p.monthly_discount_months) || 0 }));
  }
  return parts.join(' · ') || '—';
}

const row: React.CSSProperties = { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' };
const grow: React.CSSProperties = { ...modalStyles.label, flex: '1 1 150px' };
const hint: React.CSSProperties = { fontSize: '0.78rem', color: 'var(--text-secondary)', margin: 0 };

function PromotionModal({ promotion, onClose, onSaved }: { promotion: Promotion | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useTranslation();
  const str = (v: number | string | null | undefined) => (v === null || v === undefined ? '' : String(v));
  const [form, setForm] = useState({
    name: promotion?.name ?? '',
    description: promotion?.description ?? '',
    kind: (promotion?.kind ?? 'install') as Kind,
    install_type: (promotion?.install_discount_type ?? '') as DiscountType | '',
    install_value: str(promotion?.install_discount_value),
    monthly_type: (promotion?.monthly_discount_type ?? '') as DiscountType | '',
    monthly_value: str(promotion?.monthly_discount_value),
    monthly_months: str(promotion?.monthly_discount_months),
    item_id: str(promotion?.inventory_item_id),
    product_type: (promotion?.discount_type ?? 'percentage') as DiscountType,
    product_value: str(promotion?.discount_value),
    starts_at: promotion?.starts_at ? promotion.starts_at.slice(0, 10) : '',
    ends_at: promotion?.ends_at ? promotion.ends_at.slice(0, 10) : '',
    is_active: promotion ? Boolean(promotion.is_active) : true,
  });
  const [error, setError] = useState('');
  const set = (patch: Partial<typeof form>) => setForm(prev => ({ ...prev, ...patch }));
  const itemsQ = useQuery({ queryKey: ['sellable-inventory-items'], queryFn: fetchSellableInventoryItems, enabled: form.kind === 'product' });

  const mutation = useMutation({
    mutationFn: () => {
      const install = form.kind === 'install';
      const body = {
        name: form.name.trim(),
        description: form.description.trim() || null,
        kind: form.kind,
        install_discount_type: install && form.install_type ? form.install_type : null,
        install_discount_value: install && form.install_type ? Number(form.install_value) : null,
        monthly_discount_type: install && form.monthly_type ? form.monthly_type : null,
        monthly_discount_value: install && form.monthly_type ? Number(form.monthly_value) : null,
        monthly_discount_months: install && form.monthly_type ? Number(form.monthly_months) : null,
        inventory_item_id: install ? null : Number(form.item_id) || null,
        discount_type: install ? null : form.product_type,
        discount_value: install ? null : Number(form.product_value),
        starts_at: form.starts_at ? `${form.starts_at} 00:00:00` : null,
        ends_at: form.ends_at ? `${form.ends_at} 23:59:59` : null,
        is_active: form.is_active,
      };
      return promotion
        ? apiFetch(`/promotions/${promotion.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : apiFetch('/promotions', { method: 'POST', body: JSON.stringify(body) });
    },
    onSuccess: () => { onSaved(); onClose(); },
    onError: (err: Error) => setError(err.message || t('promotions.saveFailed')),
  });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.kind === 'install' && !form.install_type && !form.monthly_type) { setError(t('promotions.needsDiscount')); return; }
    setError('');
    mutation.mutate();
  }

  const typeSelect = (value: string, onChange: (v: string) => void, label: string, allowNone: boolean) => (
    <label style={grow}>
      {label}
      <select style={modalStyles.input} value={value} onChange={e => onChange(e.target.value)}>
        {allowNone && <option value="">{t('promotions.noDiscount')}</option>}
        <option value="percentage">{t('promotions.percent')}</option>
        <option value="fixed_amount">{t('promotions.fixed')}</option>
      </select>
    </label>
  );
  const number = (value: string, onChange: (v: string) => void, label: string, step = '0.01') => (
    <label style={grow}>
      {label}<RequiredMark />
      <input style={modalStyles.input} type="number" min={step === '1' ? '1' : '0.01'} step={step} required value={value} onChange={e => onChange(e.target.value)} />
    </label>
  );

  const title = promotion ? t('promotions.edit') : t('promotions.new');
  return (
    <div style={modalStyles.backdrop} onClick={onClose}>
      <div style={{ ...modalStyles.panel, maxWidth: 620 }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <div style={modalStyles.header}>
          <h2 style={modalStyles.title}>{title}</h2>
          <button type="button" style={modalStyles.closeBtn} onClick={onClose} aria-label={t('promotions.close')}>✕</button>
        </div>
        <form style={modalStyles.form} onSubmit={submit}>
          <label style={modalStyles.label}>
            {t('promotions.name')}<RequiredMark />
            <input style={modalStyles.input} required maxLength={150} value={form.name} onChange={e => set({ name: e.target.value })} />
          </label>
          <label style={modalStyles.label}>
            {t('promotions.kind')}
            <select style={modalStyles.input} value={form.kind} disabled={!!promotion} onChange={e => set({ kind: e.target.value as Kind })}>
              <option value="install">{t('promotions.kinds.install')}</option>
              <option value="product">{t('promotions.kinds.product')}</option>
            </select>
          </label>
          <p style={hint}>{t(`promotions.kindHint.${form.kind}`)}</p>

          {form.kind === 'install' ? (
            <>
              <div style={row}>
                {typeSelect(form.install_type, v => set({ install_type: v as DiscountType | '' }), t('promotions.installDiscount'), true)}
                {form.install_type && number(form.install_value, v => set({ install_value: v }), form.install_type === 'percentage' ? t('promotions.percentOff') : t('promotions.amountOff'))}
              </div>
              <div style={row}>
                {typeSelect(form.monthly_type, v => set({ monthly_type: v as DiscountType | '' }), t('promotions.monthlyDiscount'), true)}
                {form.monthly_type && number(form.monthly_value, v => set({ monthly_value: v }), form.monthly_type === 'percentage' ? t('promotions.percentOff') : t('promotions.amountOff'))}
                {form.monthly_type && number(form.monthly_months, v => set({ monthly_months: v }), t('promotions.months'), '1')}
              </div>
            </>
          ) : (
            <>
              <label style={modalStyles.label}>
                {t('promotions.product')}<RequiredMark />
                <select style={modalStyles.input} required value={form.item_id} onChange={e => set({ item_id: e.target.value })}>
                  <option value="">{itemsQ.isLoading ? t('promotions.loading') : t('promotions.chooseProduct')}</option>
                  {(itemsQ.data ?? []).map(i => <option key={i.id} value={i.id}>{i.name}{i.sale_price !== null ? ` — $${Number(i.sale_price).toFixed(2)}` : ''}</option>)}
                </select>
              </label>
              <div style={row}>
                {typeSelect(form.product_type, v => set({ product_type: v as DiscountType }), t('promotions.productDiscount'), false)}
                {number(form.product_value, v => set({ product_value: v }), form.product_type === 'percentage' ? t('promotions.percentOff') : t('promotions.amountOff'))}
              </div>
            </>
          )}

          <div style={row}>
            <label style={grow}>
              {t('promotions.startsAt')}
              <input style={modalStyles.input} type="date" value={form.starts_at} onChange={e => set({ starts_at: e.target.value })} />
            </label>
            <label style={grow}>
              {t('promotions.endsAt')}
              <input style={modalStyles.input} type="date" value={form.ends_at} onChange={e => set({ ends_at: e.target.value })} />
            </label>
          </div>
          <p style={hint}>{t('promotions.datesHint')}</p>
          <label style={modalStyles.label}>
            {t('promotions.description')}
            <textarea style={{ ...modalStyles.input, minHeight: 56 }} value={form.description} onChange={e => set({ description: e.target.value })} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.875rem' }}>
            <input type="checkbox" checked={form.is_active} onChange={e => set({ is_active: e.target.checked })} />
            {t('promotions.active')}
          </label>

          {error && <p style={modalStyles.error} role="alert">{error}</p>}
          <div style={modalStyles.actions}>
            <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('promotions.cancel')}</button>
            <button type="submit" style={styles.btnPrimary} disabled={mutation.isPending}>{t('promotions.save')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function PromotionList() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Promotion | 'new' | null>(null);
  const [removing, setRemoving] = useState<Promotion | null>(null);

  const listQ = useQuery({
    queryKey: ['promotions', page],
    queryFn: () => apiFetch<ListResponse>(`/promotions?page=${page}&limit=25&order_by=id&order=DESC`),
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['promotions'] });
  const removeMutation = useMutation({
    mutationFn: (id: number) => apiFetch(`/promotions/${id}`, { method: 'DELETE' }),
    onSuccess: () => { setRemoving(null); refresh(); },
  });

  const promotions = listQ.data?.data ?? [];
  const meta = listQ.data?.meta;
  const day = (v: string | null) => (v ? v.slice(0, 10) : '—');

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('promotions.title')}</h1>
        {meta && <span style={styles.countBadge}>{meta.total}</span>}
        <button type="button" style={{ ...styles.btnPrimary, marginLeft: 'auto' }} onClick={() => setEditing('new')}>{t('promotions.new')}</button>
      </div>
      <p style={{ ...hint, marginBottom: '0.75rem', fontSize: '0.85rem' }}>{t('promotions.intro')}</p>

      <div style={styles.tableCard}>
        {listQ.isLoading ? <p style={styles.msg}>{t('promotions.loading')}</p>
          : listQ.error ? <p style={styles.msgError} role="alert">{t('promotions.loadFailed')}</p>
            : promotions.length === 0 ? <p style={styles.msg}>{t('promotions.none')}</p> : (
              <div style={{ overflowX: 'auto' }}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.th}>{t('promotions.name')}</th>
                      <th style={styles.th}>{t('promotions.kind')}</th>
                      <th style={styles.th}>{t('promotions.whatItGives')}</th>
                      <th style={styles.th}>{t('promotions.startsAt')}</th>
                      <th style={styles.th}>{t('promotions.endsAt')}</th>
                      <th style={styles.th}>{t('promotions.used')}</th>
                      <th style={styles.th}>{t('promotions.status')}</th>
                      <th style={styles.th} />
                    </tr>
                  </thead>
                  <tbody>
                    {promotions.map(p => (
                      <tr key={p.id} style={styles.tr}>
                        <td style={{ ...styles.td, fontWeight: 500 }}>{p.name}</td>
                        <td style={styles.td}>{t(`promotions.kinds.${p.kind}`)}</td>
                        <td style={styles.td}>{describePromotion(p, t)}</td>
                        <td style={styles.td}>{day(p.starts_at)}</td>
                        <td style={styles.td}>{day(p.ends_at)}</td>
                        <td style={styles.td}>{p.kind === 'install' ? p.times_used ?? 0 : '—'}</td>
                        <td style={styles.td}>{p.is_active ? t('promotions.on') : t('promotions.off')}</td>
                        <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                          <button type="button" style={styles.actionBtn} onClick={() => setEditing(p)}>{t('promotions.editBtn')}</button>
                          <button type="button" style={{ ...styles.actionBtn, color: 'var(--danger)' }} onClick={() => setRemoving(p)}>{t('promotions.remove')}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        {meta && meta.totalPages > 1 && (
          <div style={styles.pagination}>
            <button type="button" style={styles.pageBtn} onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>{t('promotions.prev')}</button>
            <span style={styles.pageInfo}>{page} / {meta.totalPages}</span>
            <button type="button" style={styles.pageBtn} onClick={() => setPage(p => Math.min(meta.totalPages, p + 1))} disabled={page === meta.totalPages}>{t('promotions.next')}</button>
          </div>
        )}
      </div>

      {editing && <PromotionModal promotion={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={refresh} />}
      {removing && (
        <div style={modalStyles.backdrop} onClick={() => setRemoving(null)}>
          <div style={{ ...modalStyles.panel, maxWidth: 420 }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('promotions.remove')}>
            <p style={{ margin: '0 0 1rem' }}>{t('promotions.removeConfirm', { name: removing.name })}</p>
            {removeMutation.isError && <p style={modalStyles.error} role="alert">{t('promotions.saveFailed')}</p>}
            <div style={modalStyles.actions}>
              <button type="button" style={styles.btnSecondary} onClick={() => setRemoving(null)}>{t('promotions.cancel')}</button>
              <button type="button" style={styles.btnDanger} disabled={removeMutation.isPending} onClick={() => removeMutation.mutate(removing.id)}>{t('promotions.remove')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
