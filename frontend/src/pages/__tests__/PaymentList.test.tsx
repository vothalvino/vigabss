// =============================================================================
// VigaBSS 5.0 — PaymentList page tests
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PaymentList } from '../PaymentList';

// Payment row actions are gated per slug (FE-13); this suite drives them as an admin.
let mockUser: Record<string, unknown> = { id: 1, role: 'admin' };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));

// ---------------------------------------------------------------------------
// Mock API client + fetch
// ---------------------------------------------------------------------------

const mockApiGet = vi.fn();
vi.mock('@/api/client', () => ({
  // Pages reach the API through authedFetch (FE-20); pass it to the stubbed fetch.
  authedFetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
  api: { GET: (...args: unknown[]) => mockApiGet(...args) },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

const payment1 = {
  id: 1, client_id: 10, amount: '580', currency: 'MXN',
  payment_method: 'cash', reference_number: 'REF-001', status: 'completed',
  payment_date: '2024-01-15', created_at: '2024-01-15',
};

const client10 = { id: 10, name: 'Acme Corp', email: 'acme@example.com' };

function renderPaymentList() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <PaymentList />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('PaymentList page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // PaymentList uses api.GET for /payments and /clients
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/payments')
        return Promise.resolve({ data: { data: [payment1], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } }, error: undefined });
      if (path === '/clients')
        return Promise.resolve({ data: { data: [client10] }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    });
    // fetchInvoices for open invoices in RecordPaymentForm uses raw fetch
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [] }),
    } as Response);
  });

  it('renders the page heading', async () => {
    renderPaymentList();
    await waitFor(() => expect(screen.getByText('💳 Payments')).toBeInTheDocument());
  });

  it('offers Record Payment only to those who may record one', async () => {
    const { unmount } = renderPaymentList();
    expect(await screen.findByRole('button', { name: /Record Payment/ })).toBeInTheDocument();
    unmount();
    mockUser = { id: 2, role: 'support_lead', permissions: ['payments.view', 'payments.export'] };
    try {
      renderPaymentList();
      await screen.findByText('REF-001');
      expect(screen.queryByRole('button', { name: /Record Payment/ })).not.toBeInTheDocument();
    } finally { mockUser = { id: 1, role: 'admin' }; }
  });

  it('renders a payment row after data loads', async () => {
    renderPaymentList();
    await waitFor(() => expect(screen.getByText('REF-001')).toBeInTheDocument());
  });

  it('shows the receipt button by name and the other actions under More', async () => {
    renderPaymentList();
    await waitFor(() => expect(screen.getByText('Receipt')).toBeInTheDocument());
    expect(screen.queryByTitle('Allocate payment to an invoice')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'More ▾' }));
    expect(screen.getByTitle('Allocate payment to an invoice')).toBeInTheDocument();
    expect(screen.getByText('Reassign')).toBeInTheDocument();
  });

  it('renders the client name in the Client column', async () => {
    renderPaymentList();
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
  });

  it('shows the payment\'s own id in the narrow ID column, not the client\'s', async () => {
    renderPaymentList();
    await waitFor(() => expect(screen.getByText('REF-001')).toBeInTheDocument());
    const row = screen.getByText('REF-001').closest('tr') as HTMLTableRowElement;
    const headers = [...(row.closest('table') as HTMLTableElement).querySelectorAll('thead th')].map(th => th.textContent?.trim());
    const idColumn = headers.indexOf('ID');
    expect(idColumn).toBeGreaterThanOrEqual(0);
    // The fixture is payment 1 of client 10.
    expect(row.cells[idColumn].textContent?.trim()).toBe('1');
  });

  it('downloads the receipt PDF from /pdf/payments/:id when the PDF button is clicked', async () => {
    // Serve a PDF blob for the receipt endpoint; JSON for everything else.
    (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (String(url).includes('/pdf/payments/')) {
        return Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob(['%PDF'], { type: 'application/pdf' })) });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
    });
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderPaymentList();
    await waitFor(() => expect(screen.getByText('REF-001')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle('Download receipt PDF'));

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/v1/pdf/payments/1',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
    ));
    await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
    expect(clickSpy).toHaveBeenCalled();
    clickSpy.mockRestore();
  });

  it('filters by who collected: staff, a reseller, a collector, or automatic payments', async () => {
    const base = mockApiGet.getMockImplementation()!;
    mockApiGet.mockImplementation((path: string, ...rest: unknown[]) => (path === '/payments/collectors'
      ? Promise.resolve({ data: { data: { staff: [{ id: 3, name: 'Ana Cashier' }], points: [{ id: 8, name: 'Corner Store', kind: 'collector' }, { id: 9, name: 'North Reseller', kind: 'reseller' }], system: true } }, error: undefined })
      : base(path, ...rest)));
    const lastQuery = () => { const all = mockApiGet.mock.calls.filter(c => c[0] === '/payments'); return (all[all.length - 1][1] as { params: { query: Record<string, unknown> } }).params.query; };
    renderPaymentList();
    const select = await screen.findByLabelText('Collected by');
    await screen.findByRole('option', { name: 'Ana Cashier' });
    expect(screen.getByRole('group', { name: 'Staff' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Resellers' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Collectors' })).toBeInTheDocument();

    fireEvent.change(select, { target: { value: 'staff:3' } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ collected_by: 'staff:3' }));
    fireEvent.change(select, { target: { value: 'system' } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ collected_by: 'system' }));
    // A point is sent the way links from its page send it.
    fireEvent.change(select, { target: { value: 'reseller:8' } });
    await waitFor(() => expect(lastQuery()).toMatchObject({ reseller_id: 8 }));
    expect(lastQuery()).not.toHaveProperty('collected_by');
    // Clear filters takes the collector off too.
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastQuery()).not.toHaveProperty('reseller_id'));
    expect(select).toHaveValue('');
  });

  it('marks a reseller collection and filters by the collecting reseller from the URL', async () => {
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/payments') {
        return Promise.resolve({ data: { data: [{ ...payment1, reseller_id: 4, reseller_name: 'Punto Norte' }], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } }, error: undefined });
      }
      if (path === '/clients') return Promise.resolve({ data: { data: [client10] }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/payments?reseller_id=4']}>
          <Routes><Route path="/payments" element={<PaymentList />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Reseller: Punto Norte')).toBeInTheDocument();
    expect(mockApiGet).toHaveBeenCalledWith('/payments', { params: { query: expect.objectContaining({ reseller_id: 4 }) } });
    expect(screen.getByText('Collected by: Punto Norte')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all payments' }));
    await waitFor(() => expect(screen.queryByText('Collected by: Punto Norte')).not.toBeInTheDocument());
    const paymentCalls = mockApiGet.mock.calls.filter(([p]) => p === '/payments');
    const last = paymentCalls[paymentCalls.length - 1];
    expect((last[1] as { params: { query: Record<string, unknown> } }).params.query).not.toHaveProperty('reseller_id');
  });
});
