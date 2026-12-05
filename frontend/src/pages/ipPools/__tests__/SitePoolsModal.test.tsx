import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/client', () => ({ api: { POST: vi.fn() } }));

import { api } from '@/api/client';
import { SitePoolsModal } from '../SitePoolsModal';

const post = api.POST as unknown as ReturnType<typeof vi.fn>;

function renderModal() {
  const onCreated = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SitePoolsModal sites={[{ id: 4, name: 'North tower' }]} onClose={vi.fn()} onCreated={onCreated} />
    </QueryClientProvider>,
  );
  return { onCreated };
}

function fill() {
  fireEvent.change(screen.getByLabelText(/^Site/), { target: { value: '4' } });
  fireEvent.change(screen.getByLabelText(/\/44 block/), { target: { value: ' 2001:db8:1000::/44 ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create the three pools' }));
}

beforeEach(() => vi.clearAllMocks());

describe('SitePoolsModal', () => {
  it('sends the site and its block, then lists the pools made', async () => {
    post.mockResolvedValue({ data: { data: [
      { id: 1, name: 'North tower — Business IPv6', network: '2001:db8:1002::/47' },
      { id: 2, name: 'North tower — Home wireless IPv6', network: '2001:db8:1004::/46' },
      { id: 3, name: 'North tower — Home fibre IPv6', network: '2001:db8:1008::/45' },
    ] }, error: undefined });
    const { onCreated } = renderModal();
    fill();

    expect(await screen.findByText('2001:db8:1008::/45')).toBeInTheDocument();
    expect(post).toHaveBeenCalledWith('/ip-pools/site-plan', { body: { site_id: 4, network: '2001:db8:1000::/44' } });
    expect(onCreated).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Create the three pools' })).not.toBeInTheDocument();
  });

  it('shows the server\'s reason when the pools cannot be created', async () => {
    post.mockResolvedValue({ data: undefined, error: { error: 'Pool overlaps with existing pool "Old" (2001:db8:1008::/48)' } });
    const { onCreated } = renderModal();
    fill();

    expect(await screen.findByRole('alert')).toHaveTextContent('Pool overlaps with existing pool "Old"');
    expect(onCreated).not.toHaveBeenCalled();
  });
});
