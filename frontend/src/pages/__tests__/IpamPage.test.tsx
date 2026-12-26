import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/api/client', () => ({ api: { GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() } }));

import { api } from '@/api/client';
import { IpamPage } from '../IpamPage';
import { groupBySite, summarize, matches, type PoolRow } from '../ipPools/ipam';

const get = api.GET as unknown as ReturnType<typeof vi.fn>;

const pool = (id: number, extra: Partial<PoolRow>): PoolRow => ({
  pool_id: id, pool_name: `Pool ${id}`, network: '10.0.0.0', subnet_mask: '255.255.255.0', ip_version: '4',
  site_id: null, service_type: 'mixed', access_technology: 'both', default_prefix_len: null, status: 'active',
  total_usable: 254, assigned: 10, available: 244, percent_used: 4, ...extra,
});

const pools = [
  pool(1, { pool_name: 'CGNAT north', network: '100.64.0.0', site_id: 4, assigned: 230, percent_used: 91 }),
  pool(2, { pool_name: 'North homes fibre', network: '2001:db8:1008::/45', ip_version: '6', site_id: 4, service_type: 'residential', access_technology: 'ftth', default_prefix_len: 56, total_usable: 2048, assigned: 12, percent_used: 1 }),
  pool(3, { pool_name: 'Partners block', network: '2001:db8:f000::/36', ip_version: '6', service_type: 'wholesale', default_prefix_len: 44, total_usable: 256, assigned: 2, percent_used: 1 }),
  pool(4, { pool_name: 'Old lab', network: '192.168.50.0', site_id: 9, status: 'inactive', percent_used: 99 }),
];

let user: Record<string, unknown> = { id: 1, role: 'admin' };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user }) }));

beforeEach(() => {
  vi.clearAllMocks();
  user = { id: 1, role: 'admin' };
  get.mockImplementation((path: string) => {
    if (path === '/ip-pools/utilization') return Promise.resolve({ data: { data: pools }, error: undefined });
    if (path === '/sites') return Promise.resolve({ data: { data: [{ id: 4, name: 'North tower' }, { id: 9, name: 'Lab' }] }, error: undefined });
    if (path === '/ip-assignments') {
      return Promise.resolve({ data: { data: [{ id: 70, ip_address: '100.64.0.9', prefix_len: null, type: 'static', contract_id: 31, device_id: null, notes: null }], meta: { total: 1 } }, error: undefined });
    }
    return Promise.resolve({ data: { data: [] }, error: undefined });
  });
});

function renderPage(path = '/ipam') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><IpamPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('IP address overview', () => {
  // Pools (create, edit, delete) was a page of its own; it is a tab here.
  it('has a Manage pools tab, which the old pools address opens', async () => {
    renderPage('/ipam?tab=pools');
    expect(screen.getByRole('button', { name: 'Overview' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '+ New Pool' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('shows no tab strip to someone who may only see the overview', async () => {
    user = { id: 2, role: 'technician', permissions: ['ip_pools.utilization'] };
    renderPage('/ipam?tab=pools');
    expect(screen.queryByRole('button', { name: 'Manage pools' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ New Pool' })).not.toBeInTheDocument();
  });

  it('lists IPv4 and IPv6 pools under their site, with pools that have no site last', async () => {
    renderPage();
    const north = await screen.findByRole('region', { name: 'North tower' });
    expect(within(north).getByText('CGNAT north')).toBeInTheDocument();
    expect(within(north).getByText('North homes fibre')).toBeInTheDocument();
    expect(within(north).getByText(/Home · fibre/)).toBeInTheDocument();
    expect(screen.getAllByRole('region').map(r => r.getAttribute('aria-label')))
      .toEqual(['Lab', 'North tower', 'No site (regional, wholesale and shared pools)']);
  });

  it('the tiles count active pools only', async () => {
    renderPage();
    expect(await screen.findByText('230 / 254')).toBeInTheDocument();
    expect(screen.getByText('14 / 2,304')).toBeInTheDocument();
    expect(screen.getByText('IPv4 addresses in use (1 pools)')).toBeInTheDocument();
    expect(screen.getByText('Pools 80% full or more').previousSibling).toHaveTextContent('1');
  });

  it('filters by IP version and by what is typed', async () => {
    renderPage();
    await screen.findByText('CGNAT north');
    fireEvent.click(screen.getByRole('button', { name: 'IPv6' }));
    expect(screen.queryByText('CGNAT north')).not.toBeInTheDocument();
    expect(screen.getByText('Partners block')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('searchbox', { name: 'Find a pool, block or site' }), { target: { value: 'north' } });
    expect(screen.queryByText('Partners block')).not.toBeInTheDocument();
    expect(screen.getByText('North homes fibre')).toBeInTheDocument();
  });

  it('opening a pool shows the addresses handed out, linked to the contract', async () => {
    renderPage();
    await screen.findByText('CGNAT north');
    // The first site by name is Lab, whose only pool is number 4.
    fireEvent.click(screen.getAllByRole('button', { name: 'Show addresses' })[0]);
    expect(await screen.findByRole('link', { name: 'Contract #31' })).toHaveAttribute('href', '/contracts/31');
    expect(get).toHaveBeenCalledWith('/ip-assignments', { params: { query: { pool_id: 4, limit: 100 } } });
  });
});

describe('grouping and totals', () => {
  const names = new Map([[4, 'North tower'], [9, 'Lab']]);

  it('IPv4 comes before IPv6 inside a site', () => {
    const north = groupBySite(pools, names, 'none').find(g => g.name === 'North tower')!;
    expect(north.pools.map(p => p.ip_version)).toEqual(['4', '6']);
  });

  it('a search matches the name, the block or the site', () => {
    expect(matches(pools[1], '1008', names)).toBe(true);
    expect(matches(pools[1], 'TOWER', names)).toBe(true);
    expect(matches(pools[2], 'tower', names)).toBe(false);
  });

  it('totals leave inactive pools out', () => {
    expect(summarize(pools)).toEqual({ v4: { pools: 1, assigned: 230, usable: 254 }, v6: { pools: 2, assigned: 14, usable: 2304 }, nearlyFull: 1 });
  });
});

describe('Networks tab', () => {
  const post = api.POST as unknown as ReturnType<typeof vi.fn>;
  const own = { networks: [{ id: 5, cidr: '10.20.0.0/16', name: 'Towers' }], conflicts: [{ id: 6, cidr: '10.9.0.0/24', source: 'pool', source_id: 3, status: 'duplicate' }] };
  const all = {
    ranges: [{ id: 8, cidr: '10.30.0.0/16', source: 'pool', name: null, organization_id: 2, organization_name: 'South ISP' }],
    total: 1,
    duplicates: [{ id: 6, cidr: '10.9.0.0/24', source: 'pool', organization_id: 1, organization_name: 'North ISP', held_by: 'South ISP' }],
  };

  beforeEach(() => {
    get.mockImplementation((path: string) => Promise.resolve({
      data: { data: path === '/ip-networks' ? own : path === '/ip-networks/all' ? all : [] }, error: undefined,
    }));
  });

  it('registers a network and shows the answer when it is in use', async () => {
    post.mockResolvedValue({ data: undefined, error: { error: { code: 'ADDRESS_IN_USE', message: '10.30.0.0/16 is already in use' } } });
    renderPage('/ipam?tab=networks');
    expect(await screen.findByText('10.20.0.0/16')).toBeInTheDocument();
    expect(screen.getByText('These addresses are not yours')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Network'), { target: { value: '10.30.0.0/16' } });
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    expect(await screen.findByText('10.30.0.0/16 is already in use')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/ip-networks', { body: { cidr: '10.30.0.0/16', name: undefined } });
    // Who has it is only for the install operator, whose list is not asked for.
    expect(get.mock.calls.some(([path]) => path === '/ip-networks/all')).toBe(false);
  });

  it('lets the install operator see every range and release one', async () => {
    user = { id: 1, role: 'admin', is_install_operator: true };
    post.mockResolvedValue({ data: { data: {} }, error: undefined });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage('/ipam?tab=networks');
    expect(await screen.findByText(/North ISP \(Pool\) uses it; South ISP has it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Release' }));
    expect(post).toHaveBeenCalledWith('/ip-networks/{id}/release', { params: { path: { id: 8 } } });
  });
});
