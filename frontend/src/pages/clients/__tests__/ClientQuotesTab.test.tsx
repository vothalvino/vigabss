import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const get = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => get(...a) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }));
vi.mock('@/components/GenerateQuoteModal', () => ({ GenerateQuoteModal: () => null }));

import { ClientQuotesTab } from '../ClientQuotesTab';
import { TAB_GROUPS } from '../clientTabs';

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter><ClientQuotesTab clientId={12} clientName="Ana" /></MemoryRouter>
  </QueryClientProvider>,
);

describe('ClientQuotesTab', () => {
  beforeEach(() => get.mockReset());

  it('is a tab of the Billing group, after Invoices', () => {
    expect(TAB_GROUPS.find(g => g.id === 'billing')!.tabs.slice(0, 2)).toEqual(['invoices', 'quotes']);
  });

  it('asks for this client only and links each quote and its invoice', async () => {
    get.mockResolvedValue({ data: [
      { id: 5, quote_number: 'Q-0005', valid_until: '2026-12-31', total: '116.00', currency: 'MXN', status: 'accepted', converted_invoice_id: 9 },
    ] });
    show();
    const link = await screen.findByRole('link', { name: 'Q-0005' });
    expect(link.getAttribute('href')).toBe('/quotes/5');
    expect(get.mock.calls[0][0]).toContain('/quotes?client_id=12&');
    expect(screen.getByRole('link', { name: 'invoice' }).getAttribute('href')).toBe('/invoices/9');
  });

  it('says so when the client has no quotes', async () => {
    get.mockResolvedValue({ data: [] });
    show();
    expect(await screen.findByText('This client has no quotes.')).toBeTruthy();
  });
});
