// =============================================================================
// VigaBSS 5.0 — NasDetail page tests
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { NasDetail } from '../NasDetail';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
const mockApiDelete = vi.fn();
vi.mock('@/api/client', () => ({
  api: {
    GET: (...args: unknown[]) => mockApiGet(...args),
    POST: (...args: unknown[]) => mockApiPost(...args),
    PUT: vi.fn(),
    DELETE: (...args: unknown[]) => mockApiDelete(...args),
  },
  tokenStore: {
    getAccess: () => 'tok',
    setAccess: vi.fn(),
    getRefresh: () => null,
    setRefresh: vi.fn(),
    clear: vi.fn(),
  },
}));

let mockRole = 'admin';
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: mockRole } }),
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const nas = {
  id: 1,
  name: 'Core-Router',
  ip_address: '10.0.0.1',
  ipv6_address: null,
  type: 'mikrotik',
  ports: 16,
  coa_port: 3799,
  location: 'Datacenter A',
  site_id: 7,
  health_status: 'up',
  last_health_check_at: '2026-06-01T08:00:00.000Z',
  status: 'active',
  api_port: 8728,
  api_username: 'admin',
  api_use_tls: false,
  maintenance_mode: false,
};

// ---------------------------------------------------------------------------
// Render helper
// ---------------------------------------------------------------------------

function renderDetail(id = '1') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/nas/${id}`]}>
        <Routes>
          <Route path="/nas/:id" element={<NasDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('NasDetail page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRole = 'admin';
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/nas/{id}') {
        return Promise.resolve({
          data: { data: nas },
          error: undefined,
        });
      }
      return Promise.resolve({ data: { data: [] }, error: undefined });
    });
  });

  it('the Overview tab sums the NAS up: reachable, sessions and tunnel', async () => {
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/nas/{id}') return Promise.resolve({ data: { data: { ...nas, health_status: 'down', last_health_check_at: '2026-12-01T10:00:00Z' } }, error: undefined });
      if (path === '/connection-logs/active') return Promise.resolve({ data: { data: [
        { id: 1, username: 'a', ip_address: null, mac: null, nas_port_id: null },
        { id: 2, username: 'b', ip_address: null, mac: null, nas_port_id: null },
      ] }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    });
    renderDetail();

    expect(await screen.findByRole('button', { name: /Reachable\s*Down\s*Checked/ })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Active sessions\s*2/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Tunnel\s*None/ })).toBeInTheDocument();
    expect(screen.queryByText('Select a tab to view NAS data.')).not.toBeInTheDocument();
  });

  it('renders the NAS name as a heading', async () => {
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
  });

  it('shows the NAS status badge', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByText('active')).toBeInTheDocument());
  });

  it('shows the NAS ID in header meta', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByText('ID #1')).toBeInTheDocument());
  });

  it('shows key NAS fields', async () => {
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    expect(screen.getByText('10.0.0.1')).toBeInTheDocument();
    expect(screen.getByText('Datacenter A')).toBeInTheDocument();
  });

  it('explains maintenance mode without presenting the NAS as inactive', async () => {
    mockApiGet.mockImplementation((path: string) => Promise.resolve(path === '/nas/{id}'
      ? { data: { data: { ...nas, maintenance_mode: true } }, error: undefined }
      : { data: { data: [] }, error: undefined }));
    renderDetail();

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());
    expect(screen.getByText('active')).toBeInTheDocument();
    expect(screen.getByText(/automated RouterOS PPPoE diagnostics polling and readiness coverage ignore it/i)).toBeInTheDocument();
  });

  it('shows a link to the associated site', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByText('View site →')).toBeInTheDocument());
    const siteLink = screen.getByRole('link', { name: 'View site →' });
    expect(siteLink).toHaveAttribute('href', '/sites/7');
  });

  it('renders breadcrumb back link to /nas', async () => {
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    const link = screen.getByRole('link', { name: 'NAS Devices' });
    expect(link).toHaveAttribute('href', '/nas');
  });

  it('shows all tabs', async () => {
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Health' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Live Sessions' })).toBeInTheDocument();
    // Regression: the WireGuard tab label must resolve (was rendering the raw
    // i18n key 'nasDetail.tabs.wireguard' — the locale key is 'tabs.tunnel').
    expect(screen.getByRole('button', { name: 'WireGuard' })).toBeInTheDocument();
  });

  it('shows the health-check result inside the Health tab (not a far-away banner)', async () => {
    mockApiPost.mockResolvedValue({ data: { data: { checked: 1, up: 1, down: 0 } }, error: undefined });
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());
    screen.getByRole('button', { name: 'Health' }).click();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run health check' })).toBeInTheDocument());
    screen.getByRole('button', { name: 'Run health check' }).click();
    await waitFor(() => expect(screen.getByText(/"checked": 1/)).toBeInTheDocument());
  });

  it('shows health check buttons for admin role', async () => {
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    // Click the Health tab
    screen.getByRole('button', { name: 'Health' }).click();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Run health check' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeInTheDocument();
  });

  it('shows the health-check button for a technician (has nas.health_check)', async () => {
    mockRole = 'technician';
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    screen.getByRole('button', { name: 'Health' }).click();
    // technician has nas.health_check (the probe) and devices.update (test-connection)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Run health check' })).toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeInTheDocument();
  });

  // DB-23: readonly holds the nas.health read slug, but the probe writes
  // health status and needs nas.health_check.
  it('hides the health-check probe from readonly, which can only read health', async () => {
    mockRole = 'readonly';
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    screen.getByRole('button', { name: 'Health' }).click();
    await waitFor(() => expect(screen.getByText('up')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Run health check' })).not.toBeInTheDocument();
  });

  it('hides action buttons for a role without nas.health_check / devices.update (billing)', async () => {
    mockRole = 'billing';
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    screen.getByRole('button', { name: 'Health' }).click();
    await waitFor(() => expect(screen.getByText('up')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Run health check' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Test connection' })).not.toBeInTheDocument();
  });

  it('does not display api_password_encrypted field', async () => {
    renderDetail();
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument(),
    );
    expect(screen.queryByText(/password.*encrypted/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/api_password/i)).not.toBeInTheDocument();
  });

  it('shows not found message on API error', async () => {
    mockApiGet.mockImplementation(() =>
      Promise.resolve({ data: null, error: { message: 'Not found' }, response: { status: 404 } }),
    );
    renderDetail();
    await waitFor(() => expect(screen.getByText('NAS not found.')).toBeInTheDocument());
  });

  it('a busy server is not reported as a missing record', async () => {
    mockApiGet.mockImplementation(() =>
      Promise.resolve({ data: null, error: { message: 'Not found' }, response: { status: 429 } }),
    );
    renderDetail();
    await waitFor(() => expect(screen.getByText(/Too many requests/)).toBeInTheDocument());
    expect(screen.queryByText('NAS not found.')).not.toBeInTheDocument();
  });

  it('shows loading text initially', () => {
    mockApiGet.mockImplementation(() => new Promise(() => {}));
    renderDetail();
    expect(screen.getByText('Loading NAS…')).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------
  // Per-device actions (moved here from the NAS list)
  // -------------------------------------------------------------------------

  it('shows Seed / VoIP / Edit / Delete header actions for admin', async () => {
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Seed' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'VoIP ▾' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it('refreshes VoIP ranges from the header and shows the reconcile result', async () => {
    mockApiPost.mockResolvedValue({ data: { data: { added: 3, removed: 1, kept: 2, ranges: 6 } }, error: undefined });
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'VoIP ▾' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Refresh VoIP address list' }));

    await waitFor(() => expect(screen.getByText(/VoIP ranges reconciled/i)).toBeInTheDocument());
    expect(mockApiPost).toHaveBeenCalledWith('/nas/{id}/voip/refresh', expect.objectContaining({ params: { path: { id: 1 } } }));
  });

  it('removing VoIP priority is in the VoIP menu and asks before touching the router', async () => {
    mockApiDelete.mockResolvedValue({ data: { data: { removed: true, mangle: 6, queues: 1, addresses: 2, kept_addresses: 1 } }, error: undefined });
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'VoIP ▾' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove VoIP priority' }));
    expect(screen.getByText(/Remove VoIP priority from this router\?/)).toBeInTheDocument();
    expect(mockApiDelete).not.toHaveBeenCalledWith('/nas/{id}/realtime-priority', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: /confirm|yes|ok/i }));
    await waitFor(() => expect(screen.getByText(/VoIP priority removed: 6 rules, 1 queue, 2 addresses/)).toBeInTheDocument());
    expect(mockApiDelete).toHaveBeenCalledWith('/nas/{id}/realtime-priority', expect.objectContaining({ params: { path: { id: 1 } } }));
  });

  it.each([
    ['nated', '10.255.0.1'],
    // A router registered by its own address would send from its tunnel
    // address and not be recognised, so it is not offered the tunnel address.
    ['direct', ''],
  ])('opens the Seed modal for a %s router with the RADIUS address defaulted to %j', async (mode, expected) => {
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/nas/{id}') return Promise.resolve({ data: { data: { ...nas, access_mode: mode } }, error: undefined });
      if (path === '/nas/{id}/wg') return Promise.resolve({ data: { data: { tunnel: null, serverTunnelIp: '10.255.0.1' } }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    });
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());

    screen.getByRole('button', { name: 'Seed' }).click();

    await waitFor(() => expect(screen.getByRole('dialog', { name: /Seed NAS Core-Router/i })).toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: /VigaBSS RADIUS Address/i })).toHaveValue(expected);
  });

  it('deletes the NAS after confirmation and returns to the list', async () => {
    mockApiDelete.mockResolvedValue({ error: undefined });
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());

    screen.getByRole('button', { name: 'Delete' }).click();
    await waitFor(() => expect(screen.getByRole('button', { name: /Yes, confirm/i })).toBeInTheDocument());
    screen.getByRole('button', { name: /Yes, confirm/i }).click();

    await waitFor(() => expect(mockApiDelete).toHaveBeenCalledWith('/nas/{id}', expect.objectContaining({ params: { path: { id: 1 } } })));
  });

  it('hides Seed / Edit / Delete for a role without devices permissions (billing)', async () => {
    mockRole = 'billing';
    renderDetail();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Core-Router' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Seed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();
  });
});
