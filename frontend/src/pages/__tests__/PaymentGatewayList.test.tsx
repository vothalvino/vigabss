// =============================================================================
// VigaBSS 5.0 — Payment Gateways page tests
// =============================================================================
// One page lists the gateways and edits them. It opens with the view
// permission alone, so each action is offered only with its own permission.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockApiFetch(...args) }));
let user: Record<string, unknown>;
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user }) }));

import { PaymentGatewayList } from '../PaymentGatewayList';

const gw1 = {
  id: 1, name: 'Conekta Producción', provider: 'conekta', environment: 'production', public_key: 'key_abc',
  is_default: 1, has_secret_key: true, has_webhook_secret: false, status: 'active', created_at: '2026-01-01',
};
let rows: unknown[];

function renderList() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><PaymentGatewayList /></MemoryRouter></QueryClientProvider>);
}

describe('Payment Gateways page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    rows = [gw1];
    user = { id: 1, role: 'admin', install_mode: 'live' };
    mockApiFetch.mockImplementation(() => Promise.resolve({ data: rows, meta: { total: rows.length } }));
  });

  it('renders the heading and a gateway row, with the default one marked', async () => {
    renderList();
    expect(screen.getByRole('heading', { level: 1, name: '💳 Payment Gateways' })).toBeInTheDocument();
    expect(await screen.findByText('Conekta Producción ⭐')).toBeInTheDocument();
    expect(screen.getByText('production')).toBeInTheDocument();
  });

  it('offers add, edit and delete to someone who may do them', async () => {
    renderList();
    await screen.findByText('Conekta Producción ⭐');
    expect(screen.getByRole('button', { name: /Add Gateway/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('shows the list without any action to someone who may only view', async () => {
    user = { id: 2, role: 'billing', permissions: ['payment_gateways.view'], install_mode: 'live' };
    renderList();
    await screen.findByText('Conekta Producción ⭐');
    expect(screen.queryByRole('button', { name: /Add Gateway/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });

  it('shows the empty message when there are no gateways', async () => {
    rows = [];
    renderList();
    expect(await screen.findByText(/No payment gateways configured/)).toBeInTheDocument();
  });
});
