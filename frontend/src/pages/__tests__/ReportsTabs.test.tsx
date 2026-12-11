// Reports opens on the dashboard its Widgets tab arranges, and no longer
// repeats the CRT statistical reports, which have a page of their own.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { Reports } from '../Reports';

const mocks = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock('@/api/client', () => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() },
  authedFetch: (...args: unknown[]) => mocks.authedFetch(...args),
}));
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: 'admin', organization_locale: 'MX' } }),
}));

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
  mocks.authedFetch.mockResolvedValue({
    ok: true, status: 200, statusText: 'OK',
    json: vi.fn().mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 20 } }),
  } as unknown as Response);
});

describe('Reports tabs', () => {
  it('opens on the Dashboard tab, which asks for the widgets', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <Reports />
      </QueryClientProvider>,
    );
    const tabs = screen.getAllByRole('button').map(b => b.textContent);
    expect(tabs[0]).toBe('Dashboard');
    expect(tabs.join('|')).not.toMatch(/CRT/);
    expect(await screen.findByText('No widgets configured.')).toBeInTheDocument();
    expect(mocks.authedFetch.mock.calls.some(([url]) => String(url).includes('/dashboard-widgets'))).toBe(true);
  });
});
