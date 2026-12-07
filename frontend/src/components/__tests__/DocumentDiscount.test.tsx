import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const apiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => apiFetch(...a) }));

import { DocumentDiscountForm, DiscountGivenBy } from '../DocumentDiscount';

const show = (kind: 'invoices' | 'quotes' = 'invoices') => render(
  <QueryClientProvider client={new QueryClient()}><DocumentDiscountForm kind={kind} id={7} /></QueryClientProvider>,
);
const fill = (value: string, reason: string) => {
  fireEvent.change(screen.getByLabelText('Amount, before tax'), { target: { value } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: reason } });
};

describe('giving a discount', () => {
  beforeEach(() => { apiFetch.mockReset(); apiFetch.mockResolvedValue({ data: {} }); });

  it('sends an amount with its reason', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Give a discount' }));
    fill('50', 'Loyal client');
    fireEvent.click(screen.getByRole('button', { name: 'Give discount' }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/invoices/7/discounts', {
      method: 'POST', body: JSON.stringify({ amount: 50, reason: 'Loyal client', label: 'Discount' }),
    }));
  });

  it('sends a percent on a quote', async () => {
    show('quotes');
    fireEvent.click(screen.getByRole('button', { name: 'Give a discount' }));
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'percent' } });
    fireEvent.change(screen.getByLabelText('Percent of the subtotal'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Opening offer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Give discount' }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('/quotes/7/discounts', expect.objectContaining({
      body: JSON.stringify({ percent: 10, reason: 'Opening offer', label: 'Discount' }),
    })));
  });

  it('does not send without a real reason', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Give a discount' }));
    fill('50', '  x ');
    fireEvent.click(screen.getByRole('button', { name: 'Give discount' }));
    expect(screen.getByRole('alert').textContent).toMatch(/why the discount/);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('shows why the server refused', async () => {
    apiFetch.mockRejectedValue(new Error('The discount must be less than the subtotal of the document'));
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Give a discount' }));
    fill('5000', 'Too generous');
    fireEvent.click(screen.getByRole('button', { name: 'Give discount' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/less than the subtotal/);
  });

  it('a discount line says who gave it; an ordinary line says nothing', () => {
    const a = render(<DiscountGivenBy line={{ id: 1, discount_reason: 'Loyal', discount_by_name: 'Ana Ruiz' }} />);
    expect(a.container.textContent).toBe('Discount given by Ana Ruiz');
    const b = render(<DiscountGivenBy line={{ id: 2 }} />);
    expect(b.container.textContent).toBe('');
  });
});
