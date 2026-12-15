// =============================================================================
// A client's approved visit request is carried out as a work order: the
// Portal Requests page starts it, the Work Orders form arrives filled in, and
// the request then names its work order.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { PortalServiceRequestList } from '../PortalServiceRequestList';
import { WorkOrders } from '../WorkOrders';

const mockGet = vi.fn();
const mockAuthedFetch = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: vi.fn() },
  authedFetch: (...a: unknown[]) => mockAuthedFetch(...a),
}));
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));

const visit = { id: 9, client_id: 7, client_name: 'Ana Ruiz', contract_id: 28, work_order_id: null, request_type: 'visit_schedule', status: 'approved', payload: { preferred_date: '2026-12-20', notes: 'Antenna moved in the wind' }, notes: null, created_at: '2026-12-10T10:00:00Z' };
let requests: unknown[];
const list = (rows: unknown[]) => Promise.resolve({ data: { data: rows, meta: { total: rows.length, page: 1, limit: 25, pages: 1 } }, error: undefined });
const queryOf = (path: string) => mockGet.mock.calls.filter(([p]) => p === path).map(([, init]) => (init as { params: { query: Record<string, unknown> } }).params.query);

beforeEach(() => {
  vi.clearAllMocks();
  permissions = null;
  requests = [visit, { ...visit, id: 10, status: 'pending' }, { ...visit, id: 11, request_type: 'static_ip_request', payload: {} }];
  mockGet.mockImplementation((path: string) => (path === '/portal-service-requests' ? list(requests) : list([])));
  mockAuthedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: { id: 55 } }) });
});

function mount(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path="/self-service-requests" element={<PortalServiceRequestList />} />
          <Route path="/work-orders" element={<WorkOrders />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const rowOf = (id: number) => within(screen.getByText(`#${id}`).closest('tr') as HTMLElement);

describe('an approved visit request', () => {
  it('opens the work order form filled in, and the work order is created for that request', async () => {
    mount('/self-service-requests');
    await screen.findByText('#9');
    // Only the approved visit request offers it.
    expect(rowOf(10).queryByRole('button', { name: 'Create work order' })).toBeNull();
    expect(rowOf(11).queryByRole('button', { name: 'Create work order' })).toBeNull();
    fireEvent.click(rowOf(9).getByRole('button', { name: 'Create work order' }));

    expect(await screen.findByDisplayValue('Visit requested from the portal')).toBeInTheDocument();
    expect(screen.getByText('Ana Ruiz')).toBeInTheDocument();
    expect(screen.getByDisplayValue(/Preferred day: 2026-12-20\s+Antenna moved in the wind/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^(Save|Create)/ }));
    await waitFor(() => expect(mockAuthedFetch.mock.calls.some(([url, init]) => url === '/api/v1/work-orders' && (init as RequestInit).method === 'POST')).toBe(true));
    const [, init] = mockAuthedFetch.mock.calls.find(([url, i]) => url === '/api/v1/work-orders' && (i as RequestInit).method === 'POST')!;
    expect(JSON.parse((init as RequestInit).body as string)).toMatchObject({
      title: 'Visit requested from the portal', client_id: 7, contract_id: 28, work_type: 'maintenance', portal_service_request_id: 9,
    });
  });

  it('names its work order with a link once it has one, and offers no second one', async () => {
    requests = [{ ...visit, work_order_id: 55 }];
    mount('/self-service-requests');
    const link = await screen.findByRole('link', { name: 'Work order #55' });
    expect(link.getAttribute('href')).toBe('/work-orders?show=55');
    expect(screen.queryByRole('button', { name: 'Create work order' })).toBeNull();
  });

  it('hides the button from someone who may not create work orders, and the link from someone who may not open them', async () => {
    permissions = ['portal_service_requests.view', 'portal_service_requests.update'];
    requests = [visit, { ...visit, id: 12, work_order_id: 55 }];
    mount('/self-service-requests');
    expect(await screen.findByText('Work order #55')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Work order #55' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create work order' })).toBeNull();
  });
});

describe('Work Orders opened from a request', () => {
  it('asks for that one work order and can show all again', async () => {
    mount('/work-orders?show=55');
    await screen.findByText('Showing one record.');
    expect(queryOf('/work-orders')[0]).toMatchObject({ id: 55 });
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(queryOf('/work-orders').some(q => q.id === undefined)).toBe(true));
  });
});
