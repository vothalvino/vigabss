// =============================================================================
// VigaBSS 5.0 — Ticket List
// =============================================================================
// Standalone page at /tickets. Shows all support tickets with:
//   • Filtering by status and priority
//   • Paginated table (subject, client, priority, status, assigned to, date)
//   • "New Ticket" button opens an inline modal form
//   • Click a row to navigate to /tickets/:id for full detail
// =============================================================================

import { ListSearch } from '@/components/ListSearch';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import type { TicketRow } from '@/api/rows';
import { extractApiError } from '@/components/ClientFormModal';
import { useTableSort, SortableTh } from '@/components/SortableTh';
import { Pagination } from '@/components/Pagination';
import { ClientPicker } from '@/components/ClientPicker';
import { useClientNames } from '@/api/clientNames';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Ticket = TicketRow;

interface TicketsResponse {
  data: Ticket[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface User {
  id: number;
  first_name: string;
  last_name: string;
}

interface CreateTicketBody {
  subject: string;
  description?: string;
  client_id?: number;
  contract_id?: number;
  assigned_to?: number;
  priority?: string;
  category?: string;
  status?: string;
}

// ---------------------------------------------------------------------------
// Fetch / mutate helpers
// ---------------------------------------------------------------------------

async function fetchTickets(
  page: number,
  pageSize: number,
  statusFilter: string,
  priorityFilter: string,
  categoryFilter: string,
  orderBy: string,
  order: string,
  search: string,
): Promise<TicketsResponse> {
  const query: Record<string, string | number> = { page, limit: pageSize, order_by: orderBy, order };
  if (statusFilter) query.status = statusFilter;
  if (priorityFilter) query.priority = priorityFilter;
  if (categoryFilter) query.category = categoryFilter;
  if (search) query.search = search;
  const res = await api.GET('/tickets', { params: { query: query } });
  if (res.error) throw new Error('Failed to load tickets');
  return res.data;
}

async function fetchUsers(): Promise<User[]> {
  const res = await api.GET('/users', { params: { query: { limit: 200 } } });
  if ((res as { error?: unknown }).error) return [];
  return (res.data as unknown as { data: User[] }).data ?? [];
}

async function createTicket(body: CreateTicketBody): Promise<void> {
  const { error } = await api.POST('/tickets', { body: body as never });
  if (error) throw new Error(extractApiError(error, 'Failed to create ticket'));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmt(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('es-MX', {
    year: 'numeric', month: 'short', day: 'numeric',
  });
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    open:        { bg: 'var(--info-soft)', color: 'var(--info)' },
    in_progress: { bg: '#ede9fe', color: '#5b21b6' },
    waiting:     { bg: 'var(--warning-soft)', color: 'var(--warning)' },
    resolved:    { bg: 'var(--success-soft)', color: 'var(--success)' },
    closed:      { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' },
  };
  const s = map[status] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{
      background: s.bg, color: s.color,
      padding: '2px 8px', borderRadius: 12,
      fontSize: '0.72rem', fontWeight: 600, textTransform: 'capitalize',
    }}>
      {status.replace('_', ' ')}
    </span>
  );
}

function PriorityBadge({ priority }: { priority: string }) {
  const map: Record<string, { bg: string; color: string }> = {
    low:      { bg: 'var(--success-soft)', color: 'var(--success)' },
    medium:   { bg: '#fff7ed', color: '#c2410c' },
    high:     { bg: 'var(--danger-soft)', color: 'var(--danger)' },
    critical: { bg: 'var(--danger-soft)', color: 'var(--danger)' },
  };
  const s = map[priority] ?? { bg: 'var(--bg-subtle)', color: 'var(--text-secondary)' };
  return (
    <span style={{
      background: s.bg, color: s.color,
      padding: '2px 8px', borderRadius: 12,
      fontSize: '0.72rem', fontWeight: 600, textTransform: 'capitalize',
    }}>
      {priority}
    </span>
  );
}

// ---------------------------------------------------------------------------
// New Ticket Modal
// ---------------------------------------------------------------------------

interface NewTicketModalProps {
  users: User[];
  onClose: () => void;
  onCreated: () => void;
}

const PRIORITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];
// Mirrors the tickets.category ENUM (migration 394) — required on create.
const CATEGORIES = ['technical', 'billing', 'installation', 'general'];

function NewTicketModal({ users, onClose, onCreated }: NewTicketModalProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    subject: '',
    description: '',
    client_id: '',
    assigned_to: '',
    priority: 'medium',
    category: '',
    status: 'open',
  });
  const [err, setErr] = useState('');

  const mutation = useMutation({
    mutationFn: () => {
      const body: CreateTicketBody = { subject: form.subject.trim(), client_id: Number(form.client_id) };
      if (form.description.trim()) body.description = form.description.trim();
      if (form.assigned_to) body.assigned_to = Number(form.assigned_to);
      if (form.priority) body.priority = form.priority;
      body.category = form.category;
      if (form.status) body.status = form.status;
      return createTicket(body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
      onCreated();
    },
    onError: (e: Error) => setErr(e.message),
  });

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }));

  return (
    <div style={modalOverlay} role="dialog" aria-modal="true" aria-label={t('ui.ticketList.newTicket')}>
      <div style={modalBox}>
        <h3 style={{ margin: '0 0 1rem' }}>{t('ui.ticketList.newTicket')}</h3>
        {err && <div style={errStyle}>{err}</div>}

        <label style={labelStyle}>{t('ui.ticketList.subject')}</label>
        <input style={inputStyle} value={form.subject} onChange={set('subject')} placeholder={t('ui.ticketList.briefDescriptionOfTheIssue')} />

        <label style={labelStyle}>{t('ui.ticketList.description')}</label>
        <textarea
          style={{ ...inputStyle, height: 80, resize: 'vertical' }}
          value={form.description}
          onChange={set('description')}
          placeholder={t('ui.ticketList.detailedDescriptionOptional')}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div>
            {/* tickets.client_id is NOT NULL. Search, not a <select>: the list
                endpoint returns at most 100 clients (FE-04). */}
            <ClientPicker
              label={t('ui.ticketList.client')}
              value={form.client_id ? Number(form.client_id) : ''}
              onChange={id => setForm(f => ({ ...f, client_id: id ? String(id) : '' }))}
            />
          </div>
          <div>
            <label style={labelStyle}>{t('ui.ticketList.assignTo')}</label>
            <select style={inputStyle} value={form.assigned_to} onChange={set('assigned_to')}>
              <option value="">{t('ui.ticketList.unassigned')}</option>
              {users.map(u => <option key={u.id} value={u.id}>{u.first_name} {u.last_name}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>{t('ui.ticketList.priority')}</label>
            <select style={inputStyle} value={form.priority} onChange={set('priority')}>
              {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>{t('ui.ticketList.status')}</label>
            <select style={inputStyle} value={form.status} onChange={set('status')}>
              {STATUSES.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
            </select>
          </div>
        </div>

        <label style={labelStyle}>{t('ui.ticketList.category')}</label>
        <select style={inputStyle} value={form.category} onChange={set('category')}>
          <option value="" disabled>{t('ticketList.selectCategory')}</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{t(`ticketCategory.${c}`)}</option>)}
        </select>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: '1rem' }}>
          <button style={btnSecondary} onClick={onClose}>{t('ui.ticketList.cancel')}</button>
          <button
            style={btnPrimary}
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || !form.subject.trim() || !form.category || !form.client_id}
          >
            {mutation.isPending ? 'Creating…' : 'Create Ticket'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export function TicketList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  // Deep-linkable filters (?status=open from the dashboard KPI tile)
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState(() => {
    const s = searchParams.get('status');
    return s && STATUSES.includes(s) ? s : '';
  });
  const [priorityFilter, setPriorityFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [showNew, setShowNew] = useState(false);
  const sort = useTableSort('created_at', 'DESC');

  useEffect(() => { setPage(1); }, [sort.sortBy, sort.sortDir]);

  const { data, isLoading, error } = useQuery({
    queryKey: ['tickets', page, pageSize, statusFilter, priorityFilter, categoryFilter, sort.sortBy, sort.sortDir, search],
    queryFn: () => fetchTickets(page, pageSize, statusFilter, priorityFilter, categoryFilter, sort.order_by, sort.order, search),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users-mini'],
    queryFn: fetchUsers,
  });

  const userMap = Object.fromEntries(users.map(u => [u.id, `${u.first_name} ${u.last_name}`]));

  const tickets = data?.data ?? [];
  // Names for the clients on this page (FE-04).
  const clientNames = useClientNames(tickets.map(tk => tk.client_id));
  const meta = data?.meta;

  function handleFilterChange(setter: (v: string) => void) {
    return (e: React.ChangeEvent<HTMLSelectElement>) => {
      setter(e.target.value);
      setPage(1);
    };
  }

  // Resolved outside the row map — the map param shadows the translation fn.
  const categoryLabels: Record<string, string> = Object.fromEntries(
    CATEGORIES.map(c => [c, t(`ticketCategory.${c}`)]),
  );

  return (
    <div style={{ padding: '1.5rem', maxWidth: 1100 }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
        <h1 style={{ margin: 0, fontSize: '1.4rem' }}>🎫 {t('ticketList.title')}</h1>
        {/* Shown only to who may create one (FE-06): the API refuses the rest. */}
        {can(user, 'tickets.create') && (
          <button style={btnPrimary} onClick={() => setShowNew(true)}>{t('ticketList.newTicket')}</button>
        )}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, marginBottom: '1rem', flexWrap: 'wrap' }}>
        <ListSearch placeholder={t('listSearch.tickets')} onSearch={term => { setSearch(term); setPage(1); }} />
        <select aria-label={t('ticketList.filterStatus')} style={filterSelect} value={statusFilter} onChange={handleFilterChange(setStatusFilter)}>
          <option value="">{t('ticketList.allStatuses')}</option>
          {STATUSES.map(s => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
        <select aria-label={t('ticketList.filterPriority')} style={filterSelect} value={priorityFilter} onChange={handleFilterChange(setPriorityFilter)}>
          <option value="">{t('ticketList.allPriorities')}</option>
          {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
        </select>
        <select aria-label={t('ticketList.filterCategory')} style={filterSelect} value={categoryFilter} onChange={handleFilterChange(setCategoryFilter)}>
          <option value="">{t('ticketList.allCategories')}</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{t(`ticketCategory.${c}`)}</option>)}
        </select>
        {(statusFilter || priorityFilter || categoryFilter) && (
          <button style={btnSecondary} onClick={() => { setStatusFilter(''); setPriorityFilter(''); setCategoryFilter(''); setPage(1); }}>
            {t('ticketList.clearFilters')}
          </button>
        )}
      </div>

      {/* Table */}
      {isLoading && <p style={{ color: 'var(--text-muted)' }}>{t('ticketList.loading')}</p>}
      {error && <p style={{ color: 'var(--danger)' }}>{t('ticketList.error')}</p>}
      {!isLoading && !error && (
        <>
          <div style={{ overflowX: 'auto' }}>
            <table style={tableStyle}>
              <thead>
                <tr>
                  <SortableTh label={t('ticketList.table.id')} col="id" sort={sort} style={th} />
                  <SortableTh label={t('ticketList.table.subject')} col="subject" sort={sort} style={th} />
                  {/* client names come from useClientNames for the ids on this page (not a JOIN) — client_id IS sortable */}
                  <SortableTh label={t('ticketList.table.client')} col="client_id" sort={sort} style={th} />
                  <SortableTh label={t('ticketList.table.priority')} col="priority" sort={sort} style={th} />
                  <SortableTh label={t('ticketList.table.status')} col="status" sort={sort} style={th} />
                  {/* assigned_to name resolved client-side; assigned_to FK IS sortable */}
                  <SortableTh label={t('ticketList.table.assignedTo')} col="assigned_to" sort={sort} style={th} />
                  <SortableTh label={t('ticketList.table.created')} col="created_at" sort={sort} style={th} />
                </tr>
              </thead>
              <tbody>
                {tickets.length === 0 && (
                  <tr><td colSpan={7} style={{ ...td, textAlign: 'center', color: 'var(--text-muted)', padding: '2rem' }}>{t('ticketList.noTickets')}</td></tr>
                )}
                {tickets.map(t => (
                  <tr
                    key={t.id}
                    style={{ cursor: 'pointer' }}
                    onClick={() => navigate(`/tickets/${t.id}`)}
                    onMouseEnter={e => (e.currentTarget.style.background = '#f0f4ff')}
                    onMouseLeave={e => (e.currentTarget.style.background = '')}
                  >
                    <td style={td}>
                      <Link
                        to={`/tickets/${t.id}`}
                        style={{ color: 'var(--link)', textDecoration: 'none', fontWeight: 600 }}
                        onClick={e => e.stopPropagation()}
                      >
                        #{t.id}
                      </Link>
                    </td>
                    <td style={{ ...td, maxWidth: 300 }}>
                      <span style={{ fontWeight: 500 }}>{t.subject}</span>
                      {t.category && <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem', marginLeft: 6 }}>[{categoryLabels[t.category] ?? t.category}]</span>}
                    </td>
                    <td style={td}>{t.client_id ? (clientNames.get(t.client_id) ?? `#${t.client_id}`) : '—'}</td>
                    <td style={td}><PriorityBadge priority={t.priority} /></td>
                    <td style={td}><StatusBadge status={t.status} /></td>
                    <td style={td}>{t.assigned_to ? (userMap[t.assigned_to] ?? `#${t.assigned_to}`) : '—'}</td>
                    <td style={td}>{fmt(t.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <Pagination
            page={page}
            totalPages={meta?.totalPages ?? 1}
            total={meta?.total}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
          />
        </>
      )}

      {showNew && (
        <NewTicketModal
          users={users}
          onClose={() => setShowNew(false)}
          onCreated={() => setShowNew(false)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const btnPrimary: React.CSSProperties = {
  background: 'var(--accent)', color: '#fff', border: 'none',
  padding: '7px 16px', borderRadius: 6, cursor: 'pointer',
  fontSize: '0.85rem', fontWeight: 600,
};
const btnSecondary: React.CSSProperties = {
  background: 'var(--bg-card)', color: 'var(--text-secondary)', border: '1px solid var(--border-strong)',
  padding: '6px 14px', borderRadius: 6, cursor: 'pointer', fontSize: '0.85rem',
};
const filterSelect: React.CSSProperties = {
  padding: '6px 10px', borderRadius: 6, border: '1px solid var(--input-border)',
  fontSize: '0.85rem', background: 'var(--input-bg)',
};
const tableStyle: React.CSSProperties = {
  width: '100%', borderCollapse: 'collapse', background: 'var(--bg-card)',
  borderRadius: 8, overflow: 'hidden',
  boxShadow: '0 0 0 1px var(--border)',
};
const th: React.CSSProperties = {
  padding: '10px 12px', textAlign: 'left', fontSize: '0.78rem',
  fontWeight: 700, color: 'var(--text-muted)', background: 'var(--bg-body)',
  borderBottom: '1px solid var(--border)',
};
const td: React.CSSProperties = {
  padding: '10px 12px', fontSize: '0.85rem', color: 'var(--text-secondary)',
  borderBottom: '1px solid var(--border-subtle)',
};
const modalOverlay: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(0,0,0,.45)',
  display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
};
const modalBox: React.CSSProperties = {
  background: 'var(--bg-card)', borderRadius: 10, padding: '1.5rem',
  width: 560, maxHeight: '90vh', overflowY: 'auto',
  boxShadow: '0 8px 32px rgba(0,0,0,.18)',
};
const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: '0.78rem', fontWeight: 600,
  color: 'var(--text-secondary)', marginBottom: 3, marginTop: 10,
};
const inputStyle: React.CSSProperties = {
  width: '100%', padding: '7px 10px', border: '1px solid var(--input-border)',
  borderRadius: 6, fontSize: '0.85rem', boxSizing: 'border-box',
};
const errStyle: React.CSSProperties = {
  background: 'var(--danger-soft)', color: 'var(--danger)',
  padding: '8px 12px', borderRadius: 6, fontSize: '0.83rem', marginBottom: 8,
};
