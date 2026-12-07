// Branches and notices kept for the company's own website.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WebsiteListCard } from '../WebsiteListCard';

const mockFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockFetch(...args) }));

let rows: Record<string, unknown>[];

function renderCard(kind: 'branches' | 'notices') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><WebsiteListCard orgId={7} kind={kind} /></QueryClientProvider>);
}

const calls = (method: string) => mockFetch.mock.calls.filter(c => (c[1] as { method?: string } | undefined)?.method === method);

beforeEach(() => {
  vi.clearAllMocks();
  rows = [];
  mockFetch.mockImplementation(() => Promise.resolve({ data: rows }));
});

describe('branches', () => {
  it('adds a branch, leaving empty fields out', async () => {
    renderCard('branches');
    expect(await screen.findByText('No branches yet.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a branch' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name *'), { target: { value: ' Centro ' } });
    fireEvent.change(screen.getByLabelText('Opening hours, as they should read'), { target: { value: 'L-V 9-6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls('POST')).toHaveLength(1));
    const [url, init] = calls('POST')[0] as [string, { body: string }];
    expect(url).toBe('/api/v1/organizations/7/branches');
    expect(JSON.parse(init.body)).toEqual({ show_on_website: true, name: 'Centro', opening_hours: 'L-V 9-6', sort_order: 0 });
  });

  it('changes a branch, sending a cleared field so it is emptied', async () => {
    rows = [{ id: 3, name: 'Centro', address: 'Calle 1', city: null, state: null, zip_code: null, phone: '800', opening_hours: null, map_url: null, show_on_website: false, sort_order: 2 }];
    renderCard('branches');
    expect(await screen.findByText(/not on the website/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '' } });
    fireEvent.click(screen.getByLabelText('Show on the website'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(calls('PUT')).toHaveLength(1));
    const [url, init] = calls('PUT')[0] as [string, { body: string }];
    expect(url).toBe('/api/v1/organizations/7/branches/3');
    expect(JSON.parse(init.body)).toMatchObject({ name: 'Centro', phone: '', show_on_website: true, sort_order: 2 });
  });

  it('removes only after a confirmation', async () => {
    rows = [{ id: 3, name: 'Centro', show_on_website: true, sort_order: 0 }];
    renderCard('branches');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(calls('DELETE')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    await waitFor(() => expect(calls('DELETE')).toHaveLength(1));
    expect(calls('DELETE')[0][0]).toBe('/api/v1/organizations/7/branches/3');
  });
});

describe('notices', () => {
  it('needs a title and a first day, and says why a save was refused', async () => {
    mockFetch.mockImplementation((_url: string, init?: { method?: string }) =>
      (init?.method ? Promise.reject(new Error('expires_on comes before published_on')) : Promise.resolve({ data: rows })));
    renderCard('notices');
    fireEvent.click(await screen.findByRole('button', { name: 'Add a notice' }));
    fireEvent.change(screen.getByLabelText('Title *'), { target: { value: 'Cambio de precios' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('First day shown *'), { target: { value: '2026-12-10' } });
    fireEvent.change(screen.getByLabelText('Last day shown (blank = until removed)'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('expires_on comes before published_on');
    expect(screen.getByLabelText('Title *')).toHaveValue('Cambio de precios');
  });
});
