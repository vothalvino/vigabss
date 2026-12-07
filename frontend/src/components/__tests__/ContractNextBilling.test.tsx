import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchMock = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => fetchMock(...a) }));

import { ContractNextBilling } from '../ContractNextBilling';

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ContractNextBilling contractId={9} /></QueryClientProvider>,
);

describe('ContractNextBilling', () => {
  beforeEach(() => fetchMock.mockReset());

  it('shows the day, the period, the total and each line', async () => {
    fetchMock.mockResolvedValue({ data: {
      billed: true, period_start: '2027-01-01', period_end: '2027-01-31', bill_on: '2027-01-05', invoiced_through: '2026-12-31',
      lines: [{ description: 'Hogar 50', amount: 250, promotion: { name: 'Verano', discount: 250, month: 2, months: 3 } }, { description: 'IP fija', amount: 100 }],
      subtotal: 350, tax_amount: 56, total: 406, currency: 'MXN', includes_overage: true,
    } });
    const { container } = show();
    expect(await screen.findByText('Next invoice')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/contracts/9/next-billing');
    const text = container.textContent ?? '';
    expect(text).toContain('406');
    expect(text).toContain('Hogar 50');
    expect(text).toContain('Verano, invoice 2 of 3');
    expect(text).toContain('IP fija');
    expect(text).toContain('already invoiced through');
    expect(text).not.toContain('data overage');
  });

  it('says so when the contract is not being billed', async () => {
    fetchMock.mockResolvedValue({ data: { billed: false, reason: 'suspended' } });
    show();
    expect(await screen.findByText(/not being billed/)).toBeTruthy();
  });

  it('shows nothing when there is no answer', async () => {
    fetchMock.mockResolvedValue({ data: null });
    const { container } = show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
