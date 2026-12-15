// One client's service is cut or restored by hand only after a second,
// explicit click, and the server's own refusal is what staff read.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ManualSuspensionCard } from '../ManualSuspensionCard';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: (...a: unknown[]) => mockPost(...a) },
}));
vi.mock('@/components/ClientPicker', () => ({
  ClientPicker: ({ onChange }: { onChange: (id: number) => void }) => <button type="button" onClick={() => onChange(7)}>pick client</button>,
}));

const onDone = vi.fn();
function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter><ManualSuspensionCard onDone={onDone} /></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: { data: [
    { id: 31, status: 'active', ip_address: '10.0.0.31' },
    { id: 32, status: 'suspended', ip_address: null },
    { id: 33, status: 'cancelled', ip_address: null },
  ] }, error: undefined });
  mockPost.mockResolvedValue({ data: { data: {} }, error: undefined });
});

describe('suspending or reconnecting by hand', () => {
  it('lists only the contracts in service or suspended, each with its one action', async () => {
    mount();
    fireEvent.click(screen.getByText('pick client'));
    expect(await screen.findByRole('link', { name: 'Contract #31' })).toHaveAttribute('href', '/contracts/31');
    expect(mockGet).toHaveBeenCalledWith('/contracts', { params: { query: { client_id: 7, limit: 100 } } });
    expect(screen.getByRole('link', { name: 'Contract #32' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Contract #33' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Suspend' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Reconnect' })).toHaveLength(1);
  });

  it('asks before cutting a service, and cancelling posts nothing', async () => {
    mount();
    fireEvent.click(screen.getByText('pick client'));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    expect(screen.getByText('Cut this service now?')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Cut this service now?')).toBeNull();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('suspends after the second click and refreshes the history', async () => {
    mount();
    fireEvent.click(screen.getByText('pick client'));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, suspend' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/contracts/{id}/suspend', { params: { path: { id: 31 } }, body: {} }));
    expect(await screen.findByText('Contract #31 was suspended.')).toBeInTheDocument();
    expect(onDone).toHaveBeenCalled();
  });

  it('reconnects a suspended contract', async () => {
    mount();
    fireEvent.click(screen.getByText('pick client'));
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, reconnect' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/contracts/{id}/unsuspend', { params: { path: { id: 32 } }, body: {} }));
    expect(await screen.findByText('Contract #32 was reconnected.')).toBeInTheDocument();
  });

  it('shows the server\'s reason when it refuses', async () => {
    mockPost.mockResolvedValue({ data: undefined, error: { error: { code: 'SUSPENSION_EXEMPT', message: 'The client is exempt from suspension' } } });
    mount();
    fireEvent.click(screen.getByText('pick client'));
    fireEvent.click(await screen.findByRole('button', { name: 'Suspend' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, suspend' }));
    expect(await screen.findByText('The client is exempt from suspension')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
