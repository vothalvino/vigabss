import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/client', () => ({ api: { GET: vi.fn() }, authedFetch: vi.fn() }));

import { api } from '@/api/client';
import { PortBlocksModal } from '../PortBlocksModal';

const get = api.GET as unknown as ReturnType<typeof vi.fn>;
const plan = {
  internal_subnet: '100.64.0.0/29', private_addresses: 8, public_addresses: 2, port_range_start: 1024, port_range_end: 9023,
  ports_per_subscriber: 2000, subscribers_per_public_address: 4, capacity: 8, fits: true, public_addresses_needed: 2,
};

function renderModal() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PortBlocksModal poolId={3} poolName="North" onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

describe('PortBlocksModal', () => {
  it('shows the sizes of the plan', async () => {
    get.mockResolvedValue({ data: { data: plan }, error: undefined });
    renderModal();
    expect(await screen.findByText('Private addresses: 100.64.0.0/29 (8)')).toBeInTheDocument();
    expect(screen.getByText('2000 ports for each client; 4 clients on each public address')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download the commands' })).toBeEnabled();
  });

  it('finds the private address behind a public address and port', async () => {
    get.mockImplementation((path: string) => Promise.resolve(path.endsWith('/lookup')
      ? { data: { data: { private_ip: '100.64.0.5', public_ip: '203.0.113.2', port_start: 3024, port_end: 5023 } }, error: undefined }
      : { data: { data: plan }, error: undefined }));
    renderModal();
    fireEvent.change(await screen.findByLabelText('IP address'), { target: { value: '203.0.113.2' } });
    fireEvent.change(screen.getByLabelText('Port'), { target: { value: '3500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));

    expect(await screen.findByRole('status')).toHaveTextContent('100.64.0.5 ↔ 203.0.113.2:3024-5023');
    expect(get).toHaveBeenCalledWith('/nat-pools/{id}/port-blocks/lookup', { params: { path: { id: 3 }, query: { public_ip: '203.0.113.2', port: 3500 } } });
  });

  it('a pool that is too small says so and cannot be downloaded', async () => {
    get.mockResolvedValue({ data: { data: { ...plan, private_addresses: 32, fits: false, public_addresses_needed: 8 } }, error: undefined });
    renderModal();
    expect(await screen.findByRole('alert')).toHaveTextContent('8 are needed and the pool has 2');
    expect(screen.getByRole('button', { name: 'Download the commands' })).toBeDisabled();
  });

  it('shows the server\'s reason when a setting is missing', async () => {
    get.mockResolvedValue({ data: undefined, error: { error: 'Set the pool\'s internal subnet as an IPv4 block, for example 100.64.0.0/22' } });
    renderModal();
    expect(await screen.findByRole('alert')).toHaveTextContent('internal subnet');
  });
});
