// The website feed card on the organization's page.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WebsiteFeedCard } from '../WebsiteFeedCard';

const mockFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockFetch(...args) }));

let state: { enabled: boolean; path: string | null };

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><WebsiteFeedCard orgId={7} /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  state = { enabled: false, path: null };
  let n = 0;
  mockFetch.mockImplementation((_url: string, init?: { method?: string }) => {
    if (init?.method === 'POST') { n += 1; state = { enabled: true, path: `/api/v1/public/site/key${n}` }; }
    if (init?.method === 'DELETE') state = { enabled: false, path: null };
    return Promise.resolve({ data: state });
  });
});

describe('website feed card', () => {
  it('is off until it is turned on, then shows the full address', async () => {
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn the feed on' }));
    const address = await screen.findByLabelText('Feed address');
    expect(address).toHaveValue(`${window.location.origin}/api/v1/public/site/key1`);
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/organizations/7/website-feed', { method: 'POST' });
  });

  it('replaces the address only after a confirmation', async () => {
    state = { enabled: true, path: '/api/v1/public/site/old' };
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Replace the address' }));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/stops working at once/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Feed address')).toHaveValue(`${window.location.origin}/api/v1/public/site/old`);

    fireEvent.click(screen.getByRole('button', { name: 'Replace the address' }));
    fireEvent.click(screen.getByRole('button', { name: 'Replace the address' }));
    await waitFor(() => expect(screen.getByLabelText('Feed address')).toHaveValue(`${window.location.origin}/api/v1/public/site/key1`));
  });

  it('turns off only after a confirmation', async () => {
    state = { enabled: true, path: '/api/v1/public/site/old' };
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn the feed off' }));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Turn the feed off' }));
    expect(await screen.findByRole('button', { name: 'Turn the feed on' })).toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/organizations/7/website-feed', { method: 'DELETE' });
  });

  it('says so when a change is refused', async () => {
    mockFetch.mockImplementation((_url: string, init?: { method?: string }) =>
      (init?.method ? Promise.reject(new Error('403')) : Promise.resolve({ data: state })));
    renderCard();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn the feed on' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The change was not made');
  });
});
