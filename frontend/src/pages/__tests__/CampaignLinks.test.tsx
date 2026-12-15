// =============================================================================
// Campaigns and Win-back Campaigns stay two pages; each names the other where
// a win-back campaign's messages were sent as a campaign.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WinbackCampaignList } from '../WinbackCampaignList';
import { CommunicationCampaignList } from '../CommunicationCampaignList';

const mockGet = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() },
}));
vi.mock('@/api/apiFetch', () => ({ apiFetch: () => Promise.resolve({ data: [] }) }));
// null: an administrator, who may do everything.
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));

const winback = { id: 4, name: 'Come back', status: 'active', target_segment: 'cancelled_30d', offer_description: null, discount_percent: 20, message_template_id: 1, start_date: null, end_date: null, notes: null };
const campaign = { id: 31, name: 'Come back', channel: 'email', status: 'sent', template_id: 1, filter_status: null, filter_plan_id: null, filter_tag: null, recipient_count: 12, sent_count: 12, delivered_count: 9, opened_count: 3, bounced_count: 0, failed_count: 0 };
const list = (rows: unknown[]) => Promise.resolve({ data: { data: rows, meta: { total: rows.length, page: 1, limit: 25 } }, error: undefined });
const queryOf = (path: string) => mockGet.mock.calls.filter(([p]) => p === path).map(([, init]) => (init as { params: { query: Record<string, unknown> } }).params.query);

beforeEach(() => {
  vi.clearAllMocks();
  permissions = null;
  mockGet.mockImplementation((path: string) => {
    if (path === '/winback-campaigns') return list([{ ...winback, delivery_campaign_id: 31, delivery_sent: 12, delivery_delivered: 9 }, { ...winback, id: 5, name: 'Draft offer', delivery_campaign_id: null, delivery_sent: 0, delivery_delivered: 0 }]);
    if (path === '/communication-campaigns') return list([{ ...campaign, winback_campaign_id: 4, winback_campaign_name: permissions ? null : 'Come back' }, { ...campaign, id: 32, name: 'Outage notice', winback_campaign_id: null }]);
    return list([]);
  });
});

function mount(page: React.ReactElement, path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter initialEntries={[path]}><QueryClientProvider client={qc}>{page}</QueryClientProvider></MemoryRouter>);
}

describe('a win-back campaign', () => {
  it('shows how its messages went and links to their campaign once sent', async () => {
    mount(<WinbackCampaignList />, '/winback-campaigns');
    expect(await screen.findByText('12 sent · 9 delivered')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See delivery' }).getAttribute('href')).toBe('/communication-campaigns?show=31');
    expect(screen.getByText('Not sent yet')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'See delivery' })).toHaveLength(1);
  });

  it('shows the counts without a link to someone who may not open Campaigns', async () => {
    permissions = ['winback.view'];
    mount(<WinbackCampaignList />, '/winback-campaigns');
    expect(await screen.findByText('12 sent · 9 delivered')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See delivery' })).toBeNull();
  });

  it('opened from a campaign, asks for that one record', async () => {
    mount(<WinbackCampaignList />, '/winback-campaigns?show=4');
    await screen.findByText('Showing one record.');
    expect(queryOf('/winback-campaigns')[0]).toMatchObject({ id: 4 });
  });
});

describe('a campaign sent for a win-back campaign', () => {
  it('names it and links back; other campaigns say nothing', async () => {
    mount(<CommunicationCampaignList />, '/communication-campaigns');
    const link = await screen.findByRole('link', { name: 'From win-back: Come back' });
    expect(link.getAttribute('href')).toBe('/winback-campaigns?show=4');
    expect(screen.getAllByText(/From win-back/)).toHaveLength(1);
  });

  it('says so as plain text to someone who may not open Win-back Campaigns', async () => {
    permissions = ['campaigns.view'];
    mount(<CommunicationCampaignList />, '/communication-campaigns');
    expect(await screen.findByText('From a win-back campaign')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /win-back/i })).toBeNull();
  });

  it('opened from a win-back campaign, asks for that one record', async () => {
    mount(<CommunicationCampaignList />, '/communication-campaigns?show=31');
    await screen.findByText('Showing one record.');
    expect(queryOf('/communication-campaigns')[0]).toMatchObject({ id: 31 });
  });
});
