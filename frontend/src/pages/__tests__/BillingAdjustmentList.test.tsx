// =============================================================================
// Billing adjustments — the form picks a client and one of its records, and the
// list names the client, the record and the approver.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BillingAdjustmentList } from '../BillingAdjustmentList';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: (...a: unknown[]) => mockPost(...a) },
}));
const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => mockApiFetch(...a) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'admin' } }) }));

const ROWS = [
  { id: 1, client_id: 5, client_name: 'Ana Ruiz', entity_type: 'invoice', entity_id: 20, entity_label: 'INV-0020',
    adjustment_type: 'discount', amount_delta: '50.00', reason: 'Goodwill', approved_by: 3, approved_by_name: 'Sam Admin', created_by: 3, created_at: '2026-12-01T10:00:00Z' },
  { id: 2, client_id: 6, client_name: null, entity_type: 'balance', entity_id: 6, entity_label: null,
    adjustment_type: 'correction', amount_delta: '-10.00', reason: 'Fix', approved_by: null, approved_by_name: null, created_by: 3, created_at: '2026-12-02T10:00:00Z' },
];

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={qc}><BillingAdjustmentList /></QueryClientProvider>
    </MemoryRouter>,
  );
}

async function openForm() {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /Manual Adjustment/ }));
  return screen.getByRole('dialog');
}

async function pickClient() {
  const search = screen.getByLabelText('Client');
  fireEvent.focus(search);
  fireEvent.click(await screen.findByRole('option', { name: /Ana Ruiz/ }));
}

beforeEach(() => {
  mockGet.mockReset(); mockPost.mockReset(); mockApiFetch.mockReset();
  mockGet.mockImplementation((path: string) => Promise.resolve(path === '/clients'
    ? { data: { data: [{ id: 5, name: 'Ana Ruiz', email: null }] } }
    : { data: { data: ROWS, meta: { total: 2, page: 1, limit: 25 } } }));
  mockPost.mockResolvedValue({ data: { data: { id: 9 } } });
  mockApiFetch.mockResolvedValue({ data: [{ id: 20, invoice_number: 'INV-0020', issue_date: '2026-11-01T00:00:00Z', total: '580.00', currency: 'MXN' }] });
});

describe('Billing adjustments list', () => {
  it('names the client, the record and the approver', async () => {
    mount();
    expect(await screen.findByRole('link', { name: 'Ana Ruiz' })).toHaveAttribute('href', '/clients/5');
    expect(screen.getByText('Invoice INV-0020')).toBeInTheDocument();
    expect(screen.getByText('Sam Admin')).toBeInTheDocument();
    // A row the server could not name still shows which client it is.
    expect(screen.getByRole('link', { name: '#6' })).toBeInTheDocument();
    expect(screen.getByText('Account balance')).toBeInTheDocument();
  });
});

describe('New adjustment form', () => {
  it('asks for the client before listing records, and never for a typed id', async () => {
    await openForm();
    expect(screen.getByText('Choose a client first.')).toBeInTheDocument();
    expect(screen.queryByText(/Entity/)).not.toBeInTheDocument();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('lists the chosen client\'s invoices and saves the one picked', async () => {
    await openForm();
    await pickClient();
    const record = await screen.findByLabelText('Invoice *');
    expect(mockApiFetch).toHaveBeenCalledWith('/invoices?client_id=5&limit=100&order_by=id&order=DESC');
    expect(screen.getByRole('option', { name: /INV-0020 · 2026-11-01 · \$580\.00/ })).toBeInTheDocument();
    fireEvent.change(record, { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Reason *'), { target: { value: ' Goodwill ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manual Adjustment' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].body).toEqual({
      client_id: 5, entity_type: 'invoice', entity_id: 20, adjustment_type: 'correction', amount_delta: 50, reason: 'Goodwill',
    });
  });

  it('a charge is sent as a negative amount, and the account needs no record', async () => {
    await openForm();
    await pickClient();
    fireEvent.change(screen.getByLabelText('What is this about? *'), { target: { value: 'balance' } });
    expect(screen.queryByLabelText('Invoice *')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Effect *'), { target: { value: 'charge' } });
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Reason *'), { target: { value: 'Fix' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manual Adjustment' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].body).toEqual({
      client_id: 5, entity_type: 'balance', adjustment_type: 'correction', amount_delta: -10, reason: 'Fix',
    });
  });

  it('asks the right list for a payment or a credit note', async () => {
    await openForm();
    await pickClient();
    fireEvent.change(screen.getByLabelText('What is this about? *'), { target: { value: 'payment' } });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/payments?client_id=5&limit=100&order_by=id&order=DESC'));
    fireEvent.change(screen.getByLabelText('What is this about? *'), { target: { value: 'credit_note' } });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/credit-notes?client_id=5&limit=100&order_by=id&order=DESC'));
  });

  it('says so when the client has no such record, and does not save', async () => {
    mockApiFetch.mockResolvedValue({ data: [] });
    await openForm();
    await pickClient();
    expect(await screen.findByText('This client has none.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Reason *'), { target: { value: 'x' } });
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);
    expect(await screen.findByText(/Choose a client and what this is about/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });
});
