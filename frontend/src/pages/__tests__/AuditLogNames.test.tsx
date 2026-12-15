// Audit Logs shows who and what by name, not by number.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AuditLogList } from '../AuditLogList';

const perms = { list: ['audit_logs.view', 'clients.view'] };
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: 'support', permissions: perms.list } }),
}));

vi.mock('@/api/client', () => ({
  api: {
    GET: (path: string) => {
      if (path === '/audit-logs') {
        return Promise.resolve({
          data: {
            data: [
              { id: 1, user_id: 4, user_name: 'Support Agent', action: 'update', entity_type: 'clients', entity_id: 86, summary: null, ip_address: null, created_at: '2026-05-01T00:00:00.000Z' },
              { id: 2, user_id: 9, user_name: null, action: 'update', entity_type: 'plans', entity_id: 3, summary: null, ip_address: null, created_at: '2026-05-01T00:00:00.000Z' },
            ],
            meta: { total: 2, page: 1, limit: 50 },
          },
          error: undefined,
        });
      }
      if (path === '/clients') return Promise.resolve({ data: { data: [{ id: 86, name: 'ZZ Test Client' }] }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    },
  },
}));

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}><MemoryRouter><AuditLogList /></MemoryRouter></QueryClientProvider>,
  );
}

describe('Audit Logs names', () => {
  it('shows the user by name and links a client entry to the client page', async () => {
    perms.list = ['audit_logs.view', 'clients.view'];
    renderPage();
    expect(await screen.findByText('Support Agent')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'ZZ Test Client' })).toHaveAttribute('href', '/clients/86');
    // No name known: the number stays, and a record with no page is plain text.
    expect(screen.getByText('#9')).toBeInTheDocument();
    expect(screen.getByText('#3').closest('a')).toBeNull();
  });

  it('shows plain text when the viewer may not open clients', async () => {
    perms.list = ['audit_logs.view'];
    renderPage();
    expect(await screen.findByText('ZZ Test Client')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'ZZ Test Client' })).toBeNull();
  });
});
