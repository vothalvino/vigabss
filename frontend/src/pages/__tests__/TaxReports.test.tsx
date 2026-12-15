// Tax Reports shows a period on screen with its totals; it used to be an
// export form only.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TaxReports } from '../TaxReports';

const mockFetch = vi.fn();
vi.mock('@/api/client', () => ({ authedFetch: (...a: unknown[]) => mockFetch(...a) }));

const invoices = [
  { id: 1, invoice_number: 'INV-0001', subtotal: '1000.00', tax_amount: '160.00', total: '1160.00', currency: 'MXN', status: 'paid', created_at: '2026-03-02T10:00:00Z', client_name: 'Ana Ruiz', client_tax_id: 'RUAA800101AB1', cfdi_uuid: null },
  { id: 2, invoice_number: 'INV-0002', subtotal: '500.00', tax_amount: '80.00', total: '580.00', currency: 'MXN', status: 'sent', created_at: '2026-03-05T10:00:00Z', client_name: 'Luis Mora', client_tax_id: null, cfdi_uuid: null },
  { id: 3, invoice_number: 'INV-0003', subtotal: '100.00', tax_amount: '0.00', total: '100.00', currency: 'USD', status: 'sent', created_at: '2026-03-06T10:00:00Z', client_name: 'Eva Sol', client_tax_id: null, cfdi_uuid: null },
];
const reply = (rows: unknown[]) => ({ ok: true, json: () => Promise.resolve({ data: rows, meta: { count: rows.length } }) });

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockResolvedValue(reply(invoices));
});

describe('Tax Reports on screen', () => {
  it('shows the rows of the period and their totals, each currency apart', async () => {
    render(<TaxReports />);
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-03-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-03-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show on screen' }));

    const report = within(await screen.findByRole('region', { name: 'Report' }));
    expect(String(mockFetch.mock.calls[0][0])).toBe('/api/v1/billing/tax-reports?from=2026-03-01&to=2026-03-31&type=invoices&format=json');
    expect(report.getByText('3 records')).toBeInTheDocument();
    expect(report.getByText('INV-0001')).toBeInTheDocument();
    expect(report.getByText('RUAA800101AB1')).toBeInTheDocument();
    // 1000 + 500 and 160 + 80 in pesos; the dollar invoice is not added in.
    expect(report.getByText('Subtotal (MXN)').parentElement).toHaveTextContent('$1,500.00');
    expect(report.getByText('Tax (MXN)').parentElement).toHaveTextContent('$240.00');
    expect(report.getByText('Total (MXN)').parentElement).toHaveTextContent('$1,740.00');
    expect(report.getByText('Total (USD)').parentElement).toHaveTextContent('100.00');
  });

  it('says so when the period has nothing', async () => {
    mockFetch.mockResolvedValue(reply([]));
    render(<TaxReports />);
    fireEvent.click(screen.getByRole('button', { name: 'Show on screen' }));
    expect(await screen.findByText('No records found for the selected period.')).toBeInTheDocument();
  });

  it('shows payments with their own columns', async () => {
    mockFetch.mockResolvedValue(reply([{ id: 9, amount: '350.00', currency: 'MXN', payment_method: 'spei', payment_date: '2026-03-09T00:00:00Z', reference_number: 'REF-9', client_name: 'Ana Ruiz', client_tax_id: null }]));
    render(<TaxReports />);
    fireEvent.change(screen.getByLabelText('Document Type'), { target: { value: 'payments' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show on screen' }));
    const report = within(await screen.findByRole('region', { name: 'Report' }));
    expect(report.getByText('REF-9')).toBeInTheDocument();
    expect(report.getByText('Amount (MXN)').parentElement).toHaveTextContent('$350.00');
    expect(report.queryByText('Subtotal')).toBeNull();
  });

  it('reports a failure to load', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) });
    render(<TaxReports />);
    fireEvent.click(screen.getByRole('button', { name: 'Show on screen' }));
    expect(await screen.findByText('The report could not be loaded. Please try again.')).toBeInTheDocument();
  });
});
