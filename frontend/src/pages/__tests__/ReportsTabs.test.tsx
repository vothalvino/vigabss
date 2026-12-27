// Reports opens on the dashboard its Widgets tab arranges, and no longer
// repeats the CRT statistical reports, which have a page of their own.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { MemoryRouter } from 'react-router-dom';
import { Reports } from '../Reports';

const mocks = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock('@/api/client', () => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() },
  authedFetch: (...args: unknown[]) => mocks.authedFetch(...args),
}));
let role = 'admin';
let permissions: string[] = [];
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role, permissions: permissions, organization_locale: 'MX' } }),
}));

beforeEach(async () => {
  vi.clearAllMocks();
  role = 'admin';
  permissions = ['reports.view'];
  await i18n.changeLanguage('en');
  mocks.authedFetch.mockResolvedValue({
    ok: true, status: 200, statusText: 'OK',
    json: vi.fn().mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 20 } }),
  } as unknown as Response);
});

function renderPage() {
  return render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        <Reports />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('Reports tabs', () => {
  it('opens on the Dashboard tab, which asks for the widgets', async () => {
    renderPage();
    const tabs = screen.getAllByRole('button').map(b => b.textContent);
    expect(tabs[0]).toBe('Dashboard');
    expect(tabs.join('|')).not.toMatch(/CRT/);
    expect(mocks.authedFetch.mock.calls.some(([url]) => String(url).includes('/dashboard-widgets'))).toBe(true);
  });

  it('with no widgets set up, shows the revenue report and a way to add widgets, not an empty page', async () => {
    renderPage();
    expect(await screen.findByText(/The dashboard has no widgets yet, so the revenue report is shown here/)).toBeInTheDocument();
    expect(screen.queryByText('No widgets configured.')).not.toBeInTheDocument();
    expect(mocks.authedFetch.mock.calls.some(([url]) => String(url).includes('/reports/financial'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Add widgets' }));
    await waitFor(() => expect(screen.queryByText(/The dashboard has no widgets yet/)).not.toBeInTheDocument());
  });

  it('shows the Technicians tab only to those the report opens for', () => {
    const { unmount } = renderPage();
    expect(screen.getAllByRole('button').some(b => /Technicians/.test(b.textContent ?? ''))).toBe(true);
    unmount();
    role = 'support_lead';
    const support = renderPage();
    expect(screen.getAllByRole('button').some(b => /Technicians/.test(b.textContent ?? ''))).toBe(false);
    support.unmount();
    for (const slug of ['reports.technicians', 'audit_logs.view']) {
      role = 'technician_lead';
      permissions = ['reports.view', slug];
      const page = renderPage();
      expect(screen.getAllByRole('button').some(b => /Technicians/.test(b.textContent ?? ''))).toBe(true);
      page.unmount();
    }
  });

  it('without the widget permission, opens on Revenue and asks for no widgets', async () => {
    role = 'viewer';
    renderPage();
    const tabs = screen.getAllByRole('button').map(b => b.textContent).join('|');
    expect(tabs).not.toMatch(/Dashboard|Widgets/);
    expect(tabs).toMatch(/Revenue/);
    expect(screen.queryByText('No widgets configured.')).not.toBeInTheDocument();
    expect(mocks.authedFetch.mock.calls.some(([url]) => String(url).includes('/dashboard-widgets'))).toBe(false);
  });
});
