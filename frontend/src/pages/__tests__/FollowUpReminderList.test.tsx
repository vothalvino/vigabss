// =============================================================================
// VigaBSS 5.0 — FollowUpReminderList page tests (§1.3)
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { FollowUpReminderList } from '../FollowUpReminderList';

const mockApiGet = vi.fn();
const mockApiPut = vi.fn();
const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => mockApiFetch(...a) }));
// null: an administrator, who may do everything.
let permissions: string[] | null = null;
vi.mock('@/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockApiGet(...args),
    POST: vi.fn(),
    PUT: (...args: unknown[]) => mockApiPut(...args),
    DELETE: vi.fn(),
  },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));

const reminder1 = {
  id: 1, client_id: 5, ticket_id: null, assigned_to: 1,
  title: 'Call Jane about upgrade', notes: null, priority: 'high', status: 'pending',
  due_at: '2099-01-01 10:00:00', notified_at: null, completed_at: null, created_at: '2026-06-01',
};

function mockResponses() {
  mockApiGet.mockImplementation(() => Promise.resolve({
    data: { data: [reminder1], meta: { total: 1, page: 1, limit: 200, totalPages: 1 } },
    error: undefined,
  }));
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <FollowUpReminderList />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('FollowUpReminderList page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResponses();
  });

  it('renders the page heading', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Follow-up Reminders')).toBeInTheDocument());
  });

  it('renders a reminder row after data loads', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Call Jane about upgrade')).toBeInTheDocument());
  });

  it('shows a Complete action for a pending reminder', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Complete')).toBeInTheDocument());
  });

  it('shows the empty state when there are no reminders', async () => {
    mockApiGet.mockImplementation(() => Promise.resolve({
      data: { data: [], meta: { total: 0, page: 1, limit: 200, totalPages: 0 } },
      error: undefined,
    }));
    renderPage();
    await waitFor(() => expect(screen.getByText('No follow-ups yet.')).toBeInTheDocument());
  });
});

describe('a follow-up and its ticket', () => {
  const withTicket = {
    ...reminder1, id: 2, title: 'Check the new antenna', client_name: 'Ana Ruiz', ticket_id: 40, ticket_subject: 'No signal',
    assignee_first_name: 'Sam', assignee_last_name: 'Admin',
  };
  beforeEach(() => {
    vi.clearAllMocks();
    permissions = null;
    mockApiGet.mockImplementation(() => Promise.resolve({ data: { data: [withTicket], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } }, error: undefined }));
    mockApiPut.mockResolvedValue({ data: { data: {} }, error: undefined });
    mockApiFetch.mockResolvedValue({ data: [
      { id: 41, subject: 'Slow at night', status: 'open' },
      { id: 40, subject: 'No signal', status: 'in_progress' },
      { id: 39, subject: 'Old problem', status: 'closed' },
    ] });
  });

  it('the list links the ticket and names who it is assigned to', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: '#40 · No signal' });
    expect(link.getAttribute('href')).toBe('/tickets/40');
    expect(screen.getByText('Sam Admin')).toBeInTheDocument();
  });

  it('shows the ticket number as plain text to someone who may not open tickets', async () => {
    permissions = ['follow_ups.view', 'follow_ups.update'];
    mockApiGet.mockImplementation(() => Promise.resolve({ data: { data: [{ ...withTicket, ticket_subject: null }], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } }, error: undefined }));
    renderPage();
    expect(await screen.findByText('#40')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /#40/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByLabelText('Ticket')).toBeNull();
  });

  it('the form lists the client\'s open tickets and can untie the follow-up', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const select = await screen.findByLabelText('Ticket');
    await within(select).findByRole('option', { name: '#41 · Slow at night' });
    expect(mockApiFetch.mock.calls[0][0]).toBe('/tickets?client_id=5&limit=100&order_by=id&order=DESC');
    expect(within(select).queryByRole('option', { name: /Old problem/ })).toBeNull();
    expect((select as HTMLSelectElement).value).toBe('40');
    fireEvent.change(select, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockApiPut).toHaveBeenCalled());
    expect(mockApiPut.mock.calls[0][1].body).toMatchObject({ client_id: 5, ticket_id: null });
  });
});

describe('due times (tests run in Mexico City)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissions = null;
    const saved = { ...reminder1, client_name: 'Ana Ruiz', due_at: '2099-01-01T21:00:00.000Z' };
    mockApiGet.mockImplementation(() => Promise.resolve({ data: { data: [saved], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } }, error: undefined }));
    mockApiPut.mockResolvedValue({ data: { data: {} }, error: undefined });
    mockApiFetch.mockResolvedValue({ data: [] });
  });

  it('edits in local time and sends UTC', async () => {
    const { container } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const due = container.querySelector<HTMLInputElement>('input[type="datetime-local"]')!;
    expect(due.value).toBe('2099-01-01T15:00');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockApiPut).toHaveBeenCalled());
    expect(mockApiPut.mock.calls[0][1].body.due_at).toBe('2099-01-01 21:00:00');
  });
});
