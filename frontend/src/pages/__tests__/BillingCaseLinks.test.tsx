// =============================================================================
// Disputes, refund requests, chargebacks and adjustments stay four pages; these
// tests cover the steps that carry a case from one to the next.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { BillingDisputeList } from '../BillingDisputeList';
import { RefundRequestList } from '../RefundRequestList';
import { ChargebackList } from '../ChargebackList';
import { BillingAdjustmentList } from '../BillingAdjustmentList';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: (...a: unknown[]) => mockPost(...a), PUT: (...a: unknown[]) => mockPut(...a) },
  authedFetch: vi.fn(),
}));
const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => mockApiFetch(...a) }));
vi.mock('@/auth/useOrgCurrency', () => ({ useOrgCurrency: () => 'MXN' }));
vi.mock('@/api/clientNames', () => ({ useClientNames: () => new Map([[7, 'Ana Ruiz']]) }));
// null: an administrator, who may do everything.
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));

const dispute = { id: 12, client_id: 7, type: 'billing_error', status: 'resolved_favor_client', description: 'Charged twice', opened_by: null, invoice_id: 30, payment_id: 20, resolution_notes: null, created_at: '2026-12-01T10:00:00Z' };
const openDispute = { ...dispute, id: 13, status: 'open', description: 'Slow service' };
const refund = { id: 5, client_id: 7, amount: '50.00', reason: 'duplicate', status: 'approved', requested_by: null, payment_id: 20, invoice_id: 30, review_notes: null, refund_method: null, gateway_refund_reference: null, source_dispute_id: 12, source_chargeback_id: 3, created_at: '2026-12-02T10:00:00Z' };
const chargeback = { id: 3, payment_id: 20, client_id: 7, gateway: 'stripe', gateway_dispute_id: 'dp_1', amount: '100.00', currency: 'MXN', status: 'received', due_by: null, reason_code: null, outcome_notes: null, linked_refund_request_id: null, dispute_id: 12, created_at: '2026-12-03T10:00:00Z' };

const list = (rows: unknown[]) => Promise.resolve({ data: { data: rows, meta: { total: rows.length, page: 1, limit: 25 } }, error: undefined });
const queryOf = (path: string) => mockGet.mock.calls.filter(([p]) => p === path).map(([, init]) => (init as { params: { query: Record<string, unknown> } }).params.query);

beforeEach(() => {
  vi.clearAllMocks();
  permissions = null;
  mockGet.mockImplementation((path: string) => {
    if (path === '/billing-disputes') return list([dispute, openDispute]);
    if (path === '/refund-requests') return list([refund, { ...refund, id: 6, source_dispute_id: null, source_chargeback_id: null }]);
    if (path === '/chargebacks') return list([chargeback]);
    return list([]);
  });
  mockPost.mockResolvedValue({ data: { data: {} }, error: undefined });
  mockPut.mockResolvedValue({ data: { data: {} }, error: undefined });
  mockApiFetch.mockImplementation((path: string) => {
    if (path.startsWith('/refund-requests?client_id=7')) return Promise.resolve({ data: [{ id: 5, amount: '50.00', status: 'approved' }] });
    if (path.startsWith('/invoices?client_id=7')) return Promise.resolve({ data: [{ id: 30, invoice_number: 'INV-0030', total: '500.00', status: 'paid', currency: 'MXN' }] });
    if (path.startsWith('/billing-adjustments/preview')) return Promise.resolve({ data: { currency: 'MXN', outage_bonus_percent: 0, invoice: null } });
    return Promise.resolve({ data: [] });
  });
});

function mount(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path="/billing-disputes" element={<BillingDisputeList />} />
          <Route path="/refund-requests" element={<RefundRequestList />} />
          <Route path="/chargebacks" element={<ChargebackList />} />
          <Route path="/billing-adjustments" element={<BillingAdjustmentList />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const row = (text: string) => within(screen.getByText(text).closest('tr') as HTMLElement);

describe('a dispute settled for the client', () => {
  it('opens the refund form with its client, invoice and payment filled in', async () => {
    mount('/billing-disputes');
    await screen.findByText('Charged twice');
    expect(row('Slow service').queryByRole('button', { name: 'Create refund request' })).toBeNull();
    fireEvent.click(row('Charged twice').getByRole('button', { name: 'Create refund request' }));
    const form = await screen.findByRole('dialog', { name: 'New Refund Request' });
    expect(within(form).getByText('Ana Ruiz')).toBeInTheDocument();
    fireEvent.change(within(form).getAllByRole('spinbutton')[0], { target: { value: '50' } });
    fireEvent.click(within(form).getByRole('button', { name: 'New Refund Request' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0]).toEqual(['/refund-requests', { body: { client_id: 7, amount: 50, reason: 'overcharge', payment_id: 20, invoice_id: 30 } }]);
  });

  it('opens the adjustment form with its client and invoice chosen', async () => {
    mount('/billing-disputes');
    await screen.findByText('Charged twice');
    fireEvent.click(row('Charged twice').getByRole('button', { name: 'Create adjustment' }));
    const form = await screen.findByRole('dialog');
    expect(within(form).getByText('Ana Ruiz')).toBeInTheDocument();
    await waitFor(() => expect(mockApiFetch.mock.calls.some(([p]) => String(p).startsWith('/billing-adjustments/preview') && String(p).includes('30'))).toBe(true));
  });

  it('offers neither step to someone who may create neither', async () => {
    permissions = ['billing_disputes.view', 'billing_disputes.update'];
    mount('/billing-disputes');
    await screen.findByText('Charged twice');
    expect(screen.queryByRole('button', { name: 'Create refund request' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create adjustment' })).toBeNull();
  });
});

describe('a refund request', () => {
  it('links to the dispute and the chargeback it settles', async () => {
    mount('/refund-requests');
    const link = await screen.findByRole('link', { name: 'Dispute #12' });
    expect(link.getAttribute('href')).toBe('/billing-disputes?show=12');
    expect(screen.getByRole('link', { name: 'Chargeback #3' }).getAttribute('href')).toBe('/chargebacks?show=3');
  });

  it('names them as plain text to someone who may not open those pages', async () => {
    permissions = ['refund_requests.view'];
    mount('/refund-requests');
    expect(await screen.findByText('Dispute #12')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Dispute #12' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Chargeback #3' })).toBeNull();
  });

  it('opened from another page, asks for that one record and can show all again', async () => {
    mount('/refund-requests?show=5');
    await screen.findByText('Showing one record.');
    expect(queryOf('/refund-requests')[0]).toMatchObject({ id: 5 });
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(queryOf('/refund-requests').some(q => q.id === undefined)).toBe(true));
  });
});

describe('a chargeback', () => {
  it('links to the dispute about the same payment', async () => {
    mount('/chargebacks');
    expect((await screen.findByRole('link', { name: 'Dispute #12' })).getAttribute('href')).toBe('/billing-disputes?show=12');
  });

  it('is tied to one of the client\'s refund requests from its update form', async () => {
    mount('/chargebacks');
    fireEvent.click(await screen.findByRole('button', { name: 'Update' }));
    const select = await screen.findByLabelText('Refund request that settles it');
    await within(select).findByRole('option', { name: /#5/ });
    fireEvent.change(select, { target: { value: '5' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(mockPut).toHaveBeenCalled());
    expect(mockPut.mock.calls[0][1]).toMatchObject({ body: { status: 'received', linked_refund_request_id: 5 } });
  });

  it('leaves the tie alone when it was not changed', async () => {
    mount('/chargebacks');
    fireEvent.click(await screen.findByRole('button', { name: 'Update' }));
    await screen.findByLabelText('Refund request that settles it');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(mockPut).toHaveBeenCalled());
    expect(mockPut.mock.calls[0][1].body).not.toHaveProperty('linked_refund_request_id');
  });
});
