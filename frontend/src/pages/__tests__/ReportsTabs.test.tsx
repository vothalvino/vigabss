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

function renderPage(at = '/reports') {
  return render(
    <MemoryRouter initialEntries={[at]}>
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

  const tabNames = () => screen.getAllByRole('button').map(b => b.textContent ?? '').join('|');
  const asked = (path: string) => mocks.authedFetch.mock.calls.some(([url]) => String(url).includes(path));

  it('for a technician lead, opens on a report they may see and asks for no refused one', async () => {
    role = 'technician_lead';
    permissions = ['clients.view', 'reports.view', 'reports.technicians', 'custom_reports.view', 'dashboard_widgets.view', 'clients.export', 'contracts.export'];
    renderPage();
    await waitFor(() => expect(asked('/reports/subscriber-growth')).toBe(true));
    expect(tabNames()).toMatch(/Subscriber Growth.*Technicians.*Export.*Network.*Compliance.*Custom/);
    expect(tabNames()).not.toMatch(/Dashboard|Revenue|Aging|Scheduled|Widgets/);
    expect(asked('/reports/financial')).toBe(false);
    expect(asked('/dashboard-widgets')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Export/ }));
    expect(screen.getByRole('button', { name: /Contracts/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Invoices|Payments/ })).not.toBeInTheDocument();
  });

  it('a link to a tab the person may not see opens their first one instead', async () => {
    role = 'technician_lead';
    permissions = ['clients.view'];
    renderPage('/reports?tab=revenue');
    await waitFor(() => expect(asked('/reports/subscriber-growth')).toBe(true));
    expect(asked('/reports/financial')).toBe(false);
  });

  it('with only a look at widgets, opens on Revenue and asks for no widgets', async () => {
    role = 'support_lead';
    permissions = ['invoices.view', 'dashboard_widgets.view'];
    renderPage();
    await waitFor(() => expect(asked('/reports/financial')).toBe(true));
    expect(tabNames()).toMatch(/Revenue/);
    expect(tabNames()).not.toMatch(/Dashboard|Widgets/);
    expect(asked('/dashboard-widgets')).toBe(false);
  });

  it('who may arrange widgets but not see revenue gets the empty dashboard, not a refusal', async () => {
    role = 'custom';
    permissions = ['clients.view', 'dashboard_widgets.view', 'dashboard_widgets.manage'];
    renderPage();
    expect(await screen.findByText('No widgets configured.')).toBeInTheDocument();
    expect(asked('/reports/financial')).toBe(false);
  });

  it('offers Delete on a custom report only to those who may manage them', async () => {
    mocks.authedFetch.mockResolvedValue({
      ok: true, status: 200, statusText: 'OK',
      json: vi.fn().mockResolvedValue({ data: [{ id: 7, name: 'Altas del mes', query_type: 'sql', is_public: 1 }], meta: { total: 1, page: 1, limit: 20 } }),
    } as unknown as Response);
    role = 'technician_lead';
    permissions = ['custom_reports.view'];
    const viewer = renderPage();
    expect(await screen.findByText('Altas del mes')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
    viewer.unmount();
    permissions = ['custom_reports.view', 'custom_reports.manage'];
    renderPage();
    expect(await screen.findByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });
});
