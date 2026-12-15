// =============================================================================
// VigaBSS 5.0 — Follow-up Reminders — §1.3
// =============================================================================
// CRUD for client follow-up reminders. Due reminders are notified automatically
// by the `follow_up_reminders` scheduled task; this page is the work queue.
// =============================================================================

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMutation } from '@/api/useMutation';
import { api } from '@/api/client';
import { apiFetch } from '@/api/apiFetch';
import { Link } from 'react-router-dom';
import { Pagination } from '@/components/Pagination';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import {
  extractApiError,
  overlay,
  modalBox,
  errorBox,
  labelStyle,
  inputStyle,
  submitBtn,
  cancelBtn,
} from '@/components/ClientFormModal';
import { ClientPicker } from '@/components/ClientPicker';
import { useTranslation } from 'react-i18next';

interface FollowUpReminder {
  id: number;
  client_id: number;
  client_name?: string | null;
  ticket_id: number | null;
  /** Null for someone who may not read the ticket. */
  ticket_subject?: string | null;
  assigned_to: number | null;
  assignee_first_name?: string | null;
  assignee_last_name?: string | null;
  title: string;
  notes: string | null;
  priority: string;
  status: string;
  due_at: string;
  notified_at: string | null;
  completed_at: string | null;
  created_at: string;
}

interface RemindersResponse {
  data: FollowUpReminder[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

interface ReminderFormBody {
  client_id: number;
  title: string;
  due_at: string;
  priority: string;
  notes?: string;
  /** null unties the follow-up from its ticket. */
  ticket_id?: number | null;
}

interface TicketOption { id: number; subject: string; status: string }
const CLOSED_TICKET = ['resolved', 'closed'];

const PRIORITIES = ['low', 'medium', 'high'];
const STATUSES = ['pending', 'completed', 'cancelled'];

// datetime-local gives "YYYY-MM-DDTHH:mm" — normalise to a MySQL DATETIME literal.
function toSqlDatetime(value: string): string {
  return value.replace('T', ' ') + (value.length === 16 ? ':00' : '');
}

async function fetchReminders(page: number, pageSize: number, status: string): Promise<RemindersResponse> {
  const query: Record<string, unknown> = { page, limit: pageSize, order_by: 'due_at', order: 'ASC' };
  if (status) query.status = status;
  const res = await api.GET('/follow-up-reminders', { params: { query: query } });
  if (res.error) throw new Error('Failed to load follow-up reminders');
  return res.data as unknown as RemindersResponse;
}

function ReminderFormModal({
  mode,
  initial,
  onClose,
  onSaved,
}: {
  mode: 'create' | 'edit';
  initial?: FollowUpReminder;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    client_id: initial?.client_id ? String(initial.client_id) : '',
    title: initial?.title ?? '',
    due_at: initial?.due_at ? initial.due_at.slice(0, 16).replace(' ', 'T') : '',
    priority: initial?.priority ?? 'medium',
    notes: initial?.notes ?? '',
    ticket_id: initial?.ticket_id ? String(initial.ticket_id) : '',
  });
  const [error, setError] = useState('');
  // The ticket is chosen from the client's open tickets, not typed as a number.
  const { user } = useAuth();
  const canPickTicket = can(user, 'tickets.view');
  const tickets = useQuery({
    queryKey: ['follow-up-reminders', 'tickets', form.client_id],
    queryFn: () => apiFetch<{ data: TicketOption[] }>(`/tickets?client_id=${form.client_id}&limit=100&order_by=id&order=DESC`),
    enabled: canPickTicket && form.client_id !== '',
  });
  const ticketOptions = (tickets.data?.data ?? []).filter(tk => !CLOSED_TICKET.includes(tk.status) || String(tk.id) === form.ticket_id);
  const linkedMissing = form.ticket_id !== '' && !ticketOptions.some(tk => String(tk.id) === form.ticket_id);

  const mutation = useMutation({
    mutationFn: async (body: ReminderFormBody) => {
      if (mode === 'create') {
        const { error } = await api.POST('/follow-up-reminders', { body: body as never });
        if (error) throw new Error(extractApiError(error, 'Failed to create reminder'));
      } else {
        const { error } = await api.PUT('/follow-up-reminders/{id}', {
          params: { path: { id: initial!.id } },
          body: body as never,
        });
        if (error) throw new Error(extractApiError(error, 'Failed to update reminder'));
      }
    },
    onSuccess: () => { onSaved(); onClose(); },
    onError: (err: unknown) => setError(err instanceof Error ? err.message : 'Failed to save reminder'),
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.client_id || !form.title.trim() || !form.due_at) {
      setError('Client, title, and due date are required.');
      return;
    }
    const body: ReminderFormBody = {
      client_id: Number(form.client_id),
      title: form.title.trim(),
      due_at: toSqlDatetime(form.due_at),
      priority: form.priority,
    };
    if (form.notes.trim()) body.notes = form.notes.trim();
    if (form.ticket_id) body.ticket_id = Number(form.ticket_id);
    else if (initial?.ticket_id) body.ticket_id = null;
    setError('');
    mutation.mutate(body);
  }

  const title = mode === 'create' ? 'New Follow-up' : `Edit "${initial?.title ?? 'Follow-up'}"`;
  return (
    <div style={overlay} role="dialog" aria-modal="true" aria-label={title}>
      <div style={{ ...modalBox, width: 480, maxHeight: '90vh', overflowY: 'auto' }}>
        <h3 style={{ margin: '0 0 1rem' }}>{title}</h3>
        {error && <div style={errorBox}>{error}</div>}
        <form onSubmit={handleSubmit}>
          <ClientPicker
            value={form.client_id ? Number(form.client_id) : ''}
            initialName={initial?.client_name ?? undefined}
            onChange={(id) => setForm(p => ({ ...p, client_id: id ? String(id) : '', ticket_id: String(id) === p.client_id ? p.ticket_id : '' }))}
          />

          <label style={labelStyle}>{t('ui.followUpReminderList.title')}</label>
          <input style={inputStyle} type="text" value={form.title}
            onChange={e => setForm(p => ({ ...p, title: e.target.value }))} required />

          <label style={labelStyle}>{t('ui.followUpReminderList.due')}</label>
          <input style={inputStyle} type="datetime-local" value={form.due_at}
            onChange={e => setForm(p => ({ ...p, due_at: e.target.value }))} required />

          <label style={labelStyle}>{t('ui.followUpReminderList.priority')}</label>
          <select style={inputStyle} value={form.priority}
            onChange={e => setForm(p => ({ ...p, priority: e.target.value }))}>
            {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>

          {canPickTicket && (
            <>
              <label style={labelStyle} htmlFor="follow-up-ticket">{t('ui.followUpReminderList.ticket')}</label>
              <select id="follow-up-ticket" style={inputStyle} value={form.ticket_id} disabled={form.client_id === ''}
                onChange={e => setForm(p => ({ ...p, ticket_id: e.target.value }))}>
                <option value="">{form.client_id === '' ? t('ui.followUpReminderList.pickClientFirst') : t('ui.followUpReminderList.noTicket')}</option>
                {linkedMissing && <option value={form.ticket_id}>#{form.ticket_id}{initial?.ticket_subject ? ` · ${initial.ticket_subject}` : ''}</option>}
                {ticketOptions.map(tk => <option key={tk.id} value={tk.id}>#{tk.id} · {tk.subject}</option>)}
              </select>
              {form.client_id !== '' && tickets.isSuccess && ticketOptions.length === 0 && !linkedMissing && (
                <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('ui.followUpReminderList.noOpenTickets')}</p>
              )}
            </>
          )}

          <label style={labelStyle}>{t('ui.followUpReminderList.notes')}</label>
          <textarea style={{ ...inputStyle, minHeight: 70 }} value={form.notes}
            onChange={e => setForm(p => ({ ...p, notes: e.target.value }))} />

          <div style={{ display: 'flex', gap: 8, marginTop: '1.25rem', justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={cancelBtn}>{t('ui.followUpReminderList.cancel')}</button>
            <button type="submit" style={submitBtn} disabled={mutation.isPending}>
              {mutation.isPending ? 'Saving…' : mode === 'create' ? 'Create' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function FollowUpReminderList() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('pending');
  const [showCreate, setShowCreate] = useState(false);
  const [editReminder, setEditReminder] = useState<FollowUpReminder | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const canCreate = can(user, 'follow_ups.create');
  const canUpdate = can(user, 'follow_ups.update');
  const canOpenTickets = can(user, 'tickets.view');

  const { data, isLoading, error } = useQuery({
    queryKey: ['follow-up-reminders', page, pageSize, statusFilter],
    queryFn: () => fetchReminders(page, pageSize, statusFilter),
  });

  const completeMutation = useMutation({
    mutationFn: async (id: number) => {
      const { error: e } = await api.POST('/follow-up-reminders/{id}/complete', {
        params: { path: { id } },
      });
      if (e) throw new Error(extractApiError(e, 'Failed to complete reminder'));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['follow-up-reminders'] }),
  });

  const refresh = () => qc.invalidateQueries({ queryKey: ['follow-up-reminders'] });
  const now = Date.now();

  return (
    <div style={{ padding: '1.5rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0 }}>{t('ui.followUpReminderList.followUpReminders')}</h2>
        {canCreate && (
          <button type="button" style={submitBtn} onClick={() => setShowCreate(true)}>{t('ui.followUpReminderList.newFollowUp')}</button>
        )}
      </div>

      <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: 0 }}>
        {t('ui.followUpReminderList.scheduleFollowUpsWithClients')}
      </p>

      <div style={{ margin: '0.5rem 0 1rem' }}>
        <select style={{ ...inputStyle, width: 200, marginBottom: 0 }} value={statusFilter}
          onChange={e => { setStatusFilter(e.target.value); setPage(1); }} aria-label={t('ui.followUpReminderList.filterByStatus')}>
          <option value="">{t('ui.followUpReminderList.allStatuses')}</option>
          {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {isLoading && <p>{t('ui.followUpReminderList.loading')}</p>}
      {error && <div style={errorBox}>{(error as Error).message}</div>}

      {data && (
        <>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-strong)' }}>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.title2')}</th>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.client')}</th>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.ticket')}</th>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.assignedTo')}</th>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.priority')}</th>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.status')}</th>
              <th style={{ padding: '8px' }}>{t('ui.followUpReminderList.due2')}</th>
              <th style={{ padding: '8px', textAlign: 'right' }}>{t('ui.followUpReminderList.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {data.data.length === 0 && (
              <tr><td colSpan={8} style={{ padding: '1rem', color: 'var(--text-secondary)' }}>{t('ui.followUpReminderList.noFollowUpsYet')}</td></tr>
            )}
            {data.data.map(r => {
              const overdue = r.status === 'pending' && new Date(r.due_at).getTime() < now;
              return (
                <tr key={r.id} style={{ borderBottom: '1px solid var(--border)' }}>
                  <td style={{ padding: '8px', fontWeight: 600 }}>{r.title}</td>
                  <td style={{ padding: '8px' }}>{r.client_name || `#${r.client_id}`}</td>
                  <td style={{ padding: '8px' }}>
                    {!r.ticket_id ? '—' : canOpenTickets
                      ? <Link to={`/tickets/${r.ticket_id}`} style={{ color: 'var(--accent)', textDecoration: 'none' }}>#{r.ticket_id}{r.ticket_subject ? ` · ${r.ticket_subject}` : ''}</Link>
                      : `#${r.ticket_id}`}
                  </td>
                  <td style={{ padding: '8px' }}>{[r.assignee_first_name, r.assignee_last_name].filter(Boolean).join(' ') || (r.assigned_to ? `#${r.assigned_to}` : '—')}</td>
                  <td style={{ padding: '8px', textTransform: 'capitalize' }}>{r.priority}</td>
                  <td style={{ padding: '8px', textTransform: 'capitalize' }}>{r.status}</td>
                  <td style={{ padding: '8px', color: overdue ? 'var(--danger, #dc2626)' : undefined }}>
                    {new Date(r.due_at).toLocaleString()}{overdue ? ' ⚠️' : ''}
                  </td>
                  <td style={{ padding: '8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {canUpdate && r.status === 'pending' && (
                      <>
                        <button type="button" style={{ ...cancelBtn, padding: '4px 10px', marginRight: 6 }}
                          onClick={() => setEditReminder(r)}>{t('ui.followUpReminderList.edit')}</button>
                        <button type="button" style={{ ...submitBtn, padding: '4px 10px' }}
                          disabled={completeMutation.isPending}
                          onClick={() => completeMutation.mutate(r.id)}>{t('ui.followUpReminderList.complete')}</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {/* Pagination */}
        <Pagination
          page={page}
          totalPages={data?.meta?.totalPages ?? 1}
          total={data?.meta?.total}
          pageSize={pageSize}
          onPageChange={(p) => { setPage(p); }}
          onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
        />
        </>
      )}

      {showCreate && (
        <ReminderFormModal mode="create" onClose={() => setShowCreate(false)} onSaved={refresh} />
      )}
      {editReminder && (
        <ReminderFormModal mode="edit" initial={editReminder} onClose={() => setEditReminder(null)} onSaved={refresh} />
      )}
    </div>
  );
}
