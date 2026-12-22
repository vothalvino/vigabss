// =============================================================================
// VigaBSS 5.0 — ClientDetail page tests
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { ClientDetail } from '../ClientDetail';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockGql = vi.fn();
vi.mock('@/api/graphql', () => ({
  gql: (...a: unknown[]) => mockGql(...a),
}));

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockApiGet(...a), POST: (...a: unknown[]) => mockApiPost(...a), PUT: vi.fn(), DELETE: vi.fn() },
  authedFetch: vi.fn(),
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

let mockRole = 'admin';
// The server-resolved list a real session carries; unset falls back by role.
let mockPermissions: string[] | undefined;
let mockOrganizationLocale: 'global' | 'MX' = 'MX';
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: mockRole, permissions: mockPermissions, organization_locale: mockOrganizationLocale } }),
}));

const client = {
  id: '5', name: 'Acme Corp', email: 'ops@acme.com', phone: null,
  clientType: 'business', status: 'active', address: null, city: 'CDMX',
  state: null, zipCode: null, country: 'MX', taxId: null, locale: 'MX',
  notes: null, createdAt: '2024-01-01',
  contracts: [], invoices: [], payments: [], devices: [], ledger: [],
  contacts: [{ id: '1', name: 'Jane Doe', email: null, phone: null, role: 'Billing' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRole = 'admin';
  mockPermissions = undefined;
  mockOrganizationLocale = 'MX';
  mockGql.mockResolvedValue({ client });
  mockApiGet.mockResolvedValue({ data: { data: [] }, error: undefined });
});

function renderDetail() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/clients/5']}>
        <Routes>
          <Route path="/clients/:id" element={<ClientDetail />} />
          <Route path="/contracts/:id" element={<div>Contract activation destination</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('ClientDetail page', () => {
  it('renders the client name', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());
  });

  // GQL-07: for a support or technician user the server returns the guarded
  // nested fields empty or null; the page must still show the client.
  it.each(['support', 'technician', 'readonly'])('renders for %s with guarded fields empty or null', async (role) => {
    mockRole = role;
    mockGql.mockResolvedValue({ client: {
      ...client, invoices: [], payments: [], contracts: [], devices: [],
      balance: null, balanceCurrency: null, balances: [], mixedCurrency: false, ledger: null,
    } });
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());
    expect(screen.queryByText(/not found/i)).not.toBeInTheDocument();
  });

  it('shows a technician no balance and no invoice, payment or ledger tab', async () => {
    mockRole = 'technician';
    mockPermissions = ['clients.view', 'contracts.view', 'quotes.view', 'tickets.view'];
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());
    expect(screen.queryByText(/Settled|Owed by client|Client in credit/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Billing' }));
    expect(screen.getByRole('button', { name: 'Quotes' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Invoices', 'Payments', 'Credit Notes', 'Ledger']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  // GQL-10: an MXN debt and a USD credit are shown apart, never summed.
  it('shows one amount per currency when the balance is mixed', async () => {
    mockGql.mockResolvedValue({ client: {
      ...client, balance: null, balanceCurrency: null, mixedCurrency: true,
      balances: [{ currency: 'MXN', balance: '500.00' }, { currency: 'USD', balance: '-20.00' }],
    } });
    renderDetail();
    await waitFor(() => expect(screen.getByText(/⚠ Owed by client/)).toBeInTheDocument());
    expect(screen.getByText(/500\.00/)).toBeInTheDocument();
    expect(screen.getByText(/20\.00/)).toBeInTheDocument();
    expect(screen.queryByText(/480/)).not.toBeInTheDocument();
  });

  it('shows Edit/MX/Portal actions for admin', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByText('✏️ Edit')).toBeInTheDocument());
    expect(screen.getByText('🧾 MX Profile')).toBeInTheDocument();
    expect(screen.getByText('🔑 Portal Password')).toBeInTheDocument();
  });

  it('does not expose the MX fiscal profile in a global organization', async () => {
    mockOrganizationLocale = 'global';
    renderDetail();
    await waitFor(() => expect(screen.getByText('✏️ Edit')).toBeInTheDocument());
    expect(screen.queryByText('🧾 MX Profile')).not.toBeInTheDocument();
  });

  it('hides write actions for readonly role', async () => {
    mockRole = 'readonly';
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());
    expect(screen.queryByText('✏️ Edit')).not.toBeInTheDocument();
  });

  it('Tickets tab lists the client tickets and links to each ticket', async () => {
    mockApiGet.mockImplementation((path: string) =>
      path === '/tickets'
        ? Promise.resolve({ data: { data: [{ id: 42, subject: 'No internet', priority: 'high', status: 'open', created_at: '2024-05-01' }] }, error: undefined })
        : Promise.resolve({ data: { data: [] }, error: undefined }),
    );
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('tab', { name: 'Support' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tickets' }));

    await waitFor(() => expect(screen.getByText('No internet')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: 'No internet' });
    expect(link).toHaveAttribute('href', '/tickets/42');
  });

  it('tabs are sorted into four named groups, and a group lists its own tabs', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());

    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Service', 'Billing', 'Support', 'Details']);
    // Service is open first, on Contracts.
    expect(screen.getByRole('tab', { name: 'Service' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Contracts' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: 'Invoices' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: 'Billing' }));
    expect(screen.getByRole('button', { name: 'Invoices' })).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Payments', 'Credit Notes', 'Ledger']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Contracts' })).not.toBeInTheDocument();
  });

  it('navigates directly to the new pending contract activation page after creation', async () => {
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/plans') return Promise.resolve({ data: { data: [{ id: 8, name: 'Fiber 200' }] }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    });
    mockApiPost.mockResolvedValue({ data: { data: { id: 77, status: 'pending' } }, error: undefined });
    renderDetail();

    fireEvent.click(await screen.findByText('+ New Contract'));
    const option = await screen.findByRole('option', { name: 'Fiber 200' });
    fireEvent.change(option.closest('select')!, { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Contract' }));

    expect(await screen.findByText('Contract activation destination')).toBeInTheDocument();
    expect(mockApiPost).toHaveBeenCalledWith(
      '/contracts',
      expect.objectContaining({ body: expect.objectContaining({ client_id: 5, plan_id: 8 }) }),
    );
  });

  it('Credit Notes tab lists the client credit notes and opens the pinned create modal', async () => {
    mockApiGet.mockImplementation((path: string) =>
      path === '/credit-notes'
        ? Promise.resolve({
            data: { data: [{ id: 7, client_id: 5, invoice_id: null, credit_note_number: 'CN-001', reason: 'billing_error', subtotal: '100.00', tax_rate: '0.16', tax_amount: '16.00', total: '116.00', currency: 'MXN', notes: null, status: 'issued', issue_date: '2026-07-01' }] },
            error: undefined,
          })
        : Promise.resolve({ data: { data: [] }, error: undefined }),
    );
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('tab', { name: 'Billing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Credit Notes' }));

    await waitFor(() => expect(screen.getByText('CN-001')).toBeInTheDocument());
    expect(screen.getByText('Billing Error')).toBeInTheDocument();
    expect(mockApiGet).toHaveBeenCalledWith(
      '/credit-notes',
      expect.objectContaining({ params: { query: expect.objectContaining({ client_id: 5 }) } }),
    );

    // Create modal opens locked to this client.
    fireEvent.click(screen.getByText('+ New Credit Note'));
    expect(await screen.findByRole('dialog', { name: 'New credit note' })).toBeInTheDocument();
    // The client is shown by name and cannot be changed.
    const dialog = screen.getByRole('dialog', { name: 'New credit note' });
    expect(within(dialog).getByText('Acme Corp')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /change/i })).not.toBeInTheDocument();
  });

  it('hides credit note write actions for readonly role', async () => {
    mockRole = 'readonly';
    mockPermissions = ['clients.view', 'invoices.view', 'payments.view', 'credit_notes.view'];
    mockApiGet.mockImplementation((path: string) =>
      path === '/credit-notes'
        ? Promise.resolve({
            data: { data: [{ id: 7, client_id: 5, invoice_id: null, credit_note_number: 'CN-001', reason: 'billing_error', subtotal: '100.00', tax_rate: '0.16', tax_amount: '16.00', total: '116.00', currency: 'MXN', notes: null, status: 'issued', issue_date: '2026-07-01' }] },
            error: undefined,
          })
        : Promise.resolve({ data: { data: [] }, error: undefined }),
    );
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Acme Corp' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('tab', { name: 'Billing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Credit Notes' }));

    await waitFor(() => expect(screen.getByText('CN-001')).toBeInTheDocument());
    expect(screen.queryByText('+ New Credit Note')).not.toBeInTheDocument();
    expect(screen.queryByText('✏️ Edit')).not.toBeInTheDocument();
  });
});
