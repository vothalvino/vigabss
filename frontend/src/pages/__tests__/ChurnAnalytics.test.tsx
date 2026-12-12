// =============================================================================
// Churn Analytics: the monthly churn report and the stored churn score
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ChurnAnalytics } from '../ChurnAnalytics';

const mockApiGet = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...args: unknown[]) => mockApiGet(...args), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockApiFetch(...args) }));

let permissions: string[] = [];
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'billing', permissions } }) }));

const churnReport = {
  generated_at: '2026-06-01T00:00:00.000Z',
  organization_id: 1,
  months: [
    { month: '2026-05', new_contracts: 10, churned: 2, churn_rate_pct: 16.67 },
    { month: '2026-04', new_contracts: 8, churned: 1, churn_rate_pct: 11.11 },
  ],
};
const score = {
  id: 7, client_id: 42, client_name: 'Risky Roberto', score: '78.00', risk_band: 'critical',
  tenure_months: 3, overdue_invoices: 2, open_tickets: 1, suspensions_30d: 1, payments_late_90d: 4,
  scored_at: '2026-06-01T06:00:00.000Z',
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ChurnAnalytics />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('ChurnAnalytics page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    permissions = ['lifecycle.view', 'churn_scores.view'];
    mockApiGet.mockResolvedValue({ data: { data: churnReport }, error: undefined });
    mockApiFetch.mockImplementation((path: string) => Promise.resolve(
      path.includes('/compute') ? { data: { clients_scored: 12 } } : { data: [score], meta: { total: 1, page: 1, limit: 50 } },
    ));
  });

  it('renders the heading and a monthly churn row', async () => {
    renderPage();
    expect(await screen.findByText('2026-05')).toBeInTheDocument();
    expect(screen.getByText('📉 Churn Analytics')).toBeInTheDocument();
  });

  it('ranks clients by the stored score, with its band and what it was made from', async () => {
    renderPage();
    const client = await screen.findByRole('link', { name: 'Risky Roberto' });
    expect(client).toHaveAttribute('href', '/clients/42');
    expect(screen.getByText('78 · Critical')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/analytics/churn-scores?page=1&limit=50');
    // The live at-risk list is gone: nothing asks for it.
    expect(mockApiGet).not.toHaveBeenCalledWith('/lifecycle/at-risk', expect.anything());
  });

  it('filters by risk band', async () => {
    renderPage();
    await screen.findByRole('link', { name: 'Risky Roberto' });
    fireEvent.change(screen.getByLabelText('Risk'), { target: { value: 'high' } });
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/analytics/churn-scores?page=1&limit=50&risk_band=high'));
  });

  it('says so when there are no scores yet', async () => {
    mockApiFetch.mockResolvedValue({ data: [], meta: { total: 0, page: 1, limit: 50 } });
    renderPage();
    expect(await screen.findByText(/No churn scores yet/)).toBeInTheDocument();
  });

  it('hides Recompute without churn_scores.compute', async () => {
    renderPage();
    await screen.findByRole('link', { name: 'Risky Roberto' });
    expect(screen.queryByRole('button', { name: 'Recompute now' })).not.toBeInTheDocument();
  });

  it('recomputes and reloads the list', async () => {
    permissions = ['lifecycle.view', 'churn_scores.view', 'churn_scores.compute'];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Recompute now' }));
    expect(await screen.findByText('12 clients scored.')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/analytics/churn-scores/compute', { method: 'POST' });
  });

  it('leaves the scores out for someone who may not read them', async () => {
    permissions = ['lifecycle.view'];
    renderPage();
    await screen.findByText('2026-05');
    expect(screen.queryByText(/Churn risk by client/)).not.toBeInTheDocument();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});
