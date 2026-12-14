// =============================================================================
// Billing adjustments — the form picks a client and one of its records, and the
// list names the client, the record and the approver.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BillingAdjustmentList, outageCredit } from '../BillingAdjustmentList';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: (...a: unknown[]) => mockPost(...a) },
}));
const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => mockApiFetch(...a) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'admin' } }) }));

let preview: Record<string, unknown>;
let invoices: Record<string, unknown>[];

const ROWS = [
  { id: 1, client_id: 5, client_name: 'Ana Ruiz', entity_type: 'invoice', entity_id: 20, entity_label: 'INV-0020',
    credit_note_id: 31, credit_note_number: 'NC-000031', credit_note_status: 'applied', cfdi_status: null, invoice_stamped: true,
    adjustment_type: 'discount', amount_delta: '50.00', reason: 'Goodwill', approved_by: 3, approved_by_name: 'Sam Admin', created_by: 3, created_at: '2026-12-01T10:00:00Z' },
  { id: 2, client_id: 6, client_name: null, entity_type: 'balance', entity_id: 6, entity_label: null, invoice_id: 77, invoice_number: 'INV-0077',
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
  preview = {
    balance: 580, currency: 'MXN', mixed_currency: false, outage_bonus_percent: 20,
    invoice: { id: 20, total: 580, open_amount: 580, creditable: 580, currency: 'MXN', stamped: true, will_stamp: true, will_stamp_write_off: false },
  };
  invoices = [
    { id: 20, invoice_number: 'INV-0020', issue_date: '2026-11-01T00:00:00Z', total: '580.00', currency: 'MXN', status: 'issued' },
    { id: 21, invoice_number: 'INV-0021', issue_date: '2026-11-02T00:00:00Z', total: '10.00', currency: 'MXN', status: 'draft' },
  ];
  mockApiFetch.mockImplementation((path: string) => Promise.resolve(path.startsWith('/billing-adjustments/preview')
    ? { data: path.includes('invoice_id') ? preview : { ...preview, invoice: null } }
    : { data: invoices }));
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

  it('shows the document each adjustment issued, and a credit whose invoice is stamped but has no CFDI', async () => {
    mount();
    expect(await screen.findByRole('link', { name: 'NC-000031' })).toBeInTheDocument();
    expect(screen.getByText('No CFDI')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INV-0077' })).toBeInTheDocument();
    expect(screen.queryByText(/Not applied yet/)).not.toBeInTheDocument();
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
    // A draft invoice cannot carry an adjustment.
    expect(screen.queryByRole('option', { name: /INV-0021/ })).not.toBeInTheDocument();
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

  it('offers an invoice or the account, never a payment or a credit note', async () => {
    await openForm();
    const options = Array.from((screen.getByLabelText('What is this about? *') as HTMLSelectElement).options).map(o => o.value);
    expect(options).toEqual(['invoice', 'balance']);
  });

  it('shows what the client owes now and after, and what will be issued', async () => {
    await openForm();
    await pickClient();
    fireEvent.change(await screen.findByLabelText('Invoice *'), { target: { value: '20' } });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/billing-adjustments/preview?client_id=5&invoice_id=20'));
    expect(await screen.findByText('This invoice still owes $580.00. Up to $580.00 can be credited on it.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '80' } });
    expect(screen.getByText('The client owes $580.00 now. After this adjustment: $500.00.')).toBeInTheDocument();
    expect(screen.getByText(/its CFDI de egreso stamped, linked to this invoice/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Effect *'), { target: { value: 'charge' } });
    expect(screen.getByText('The client owes $580.00 now. After this adjustment: $660.00.')).toBeInTheDocument();
    expect(screen.getByText(/A new invoice will be issued/)).toBeInTheDocument();
  });

  it('a write-off is always a credit and says when no CFDI will be stamped', async () => {
    await openForm();
    await pickClient();
    fireEvent.change(await screen.findByLabelText('Invoice *'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Type of adjustment *'), { target: { value: 'write_off' } });
    expect(screen.queryByLabelText('Effect *')).not.toBeInTheDocument();
    expect(await screen.findByText(/without a CFDI de egreso/)).toBeInTheDocument();
  });

  it('refuses a credit above what is left on the invoice', async () => {
    (preview.invoice as Record<string, unknown>).creditable = 100;
    await openForm();
    await pickClient();
    fireEvent.change(await screen.findByLabelText('Invoice *'), { target: { value: '20' } });
    await screen.findByText(/Up to \$100\.00 can be credited/);
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Reason *'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manual Adjustment' }));
    expect((await screen.findAllByText('Only $100.00 can still be credited on this invoice.')).length).toBeGreaterThan(0);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('suggests a credit for time without service and fills it in', async () => {
    await openForm();
    await pickClient();
    fireEvent.change(await screen.findByLabelText('Invoice *'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Type of adjustment *'), { target: { value: 'outage_credit' } });
    fireEvent.change(screen.getByLabelText('Days without service'), { target: { value: '3' } });
    // 580 x 3/30 = 58, plus 20% = 69.60
    expect(await screen.findByText(/Suggested credit: \$69\.60 \(the days without service plus 20%\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use this amount' }));
    expect(screen.getByLabelText('Amount *')).toHaveValue(69.6);
    fireEvent.change(screen.getByLabelText('Reason *'), { target: { value: 'Outage 3 days' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manual Adjustment' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].body).toMatchObject({ adjustment_type: 'outage_credit', amount_delta: 69.6, entity_id: 20 });
  });

  it('says so when the credit was applied but its CFDI was not stamped', async () => {
    mockPost.mockResolvedValue({ data: { data: { id: 9, credit_note: { credit_note_number: 'NC-000031' }, cfdi: { state: 'pending', error: 'PAC unreachable.' } } } });
    await openForm();
    await pickClient();
    fireEvent.change(await screen.findByLabelText('Invoice *'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Amount *'), { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Reason *'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Manual Adjustment' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The credit NC-000031 was applied, but its CFDI de egreso could not be stamped: PAC unreachable.');
  });

  it('says so when the client has no such record, and does not save', async () => {
    invoices = [];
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

describe('outageCredit', () => {
  it('is the share of the invoice for the days out, plus the bonus', () => {
    expect(outageCredit(580, 3, 30, 20)).toBe(69.6);
    expect(outageCredit(580, 3, 30, 0)).toBe(58);
  });
  it('never credits more days than the period has, and is zero without days', () => {
    expect(outageCredit(580, 45, 30, 20)).toBe(696);
    expect(outageCredit(580, 0, 30, 20)).toBe(0);
    expect(outageCredit(580, 3, 0, 20)).toBe(0);
  });
});
