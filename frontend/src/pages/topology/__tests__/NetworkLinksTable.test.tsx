// The table of network links moved from the Devices page to the Topology Map,
// under the network map: the map draws only links whose devices have a
// position, the table lists every link.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockApiFetch(...args) }));

import { NetworkLinksTable } from '../NetworkLinksTable';

const link = { id: 9, device_a_id: 1, device_b_id: 2, link_type: 'fiber', capacity_mbps: 1000, interface_a: 'sfp1', interface_b: null, status: 'active' };
let links: unknown[];

function renderTable() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NetworkLinksTable />
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
  links = [link];
  mockApiFetch.mockImplementation((path: string) => Promise.resolve(path.startsWith('/network-links')
    ? { data: links, meta: { totalPages: 1 } }
    : { data: [{ id: 1, name: 'Core router' }], meta: { totalPages: 1 } }));
});

describe('NetworkLinksTable', () => {
  it('lists each link with its device names, falling back to the id for a device it cannot name', async () => {
    renderTable();
    const row = (await screen.findByText('Core router')).closest('tr')!;
    expect(within(row).getByText('#2')).toBeInTheDocument();
    expect(within(row).getByText('sfp1')).toBeInTheDocument();
    expect(within(row).getByText('1000 Mbps')).toBeInTheDocument();
    expect(within(row).getByText('active')).toBeInTheDocument();
  });

  it('says so when there are no links', async () => {
    links = [];
    renderTable();
    expect(await screen.findByText(/No network links defined/)).toBeInTheDocument();
  });

  it('reports a failed load instead of showing an empty list', async () => {
    mockApiFetch.mockRejectedValue(new Error('nope'));
    renderTable();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/No network links defined/)).not.toBeInTheDocument();
  });
});
