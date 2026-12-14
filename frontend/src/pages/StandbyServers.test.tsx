import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { StandbyServers, standbyHealth } from './StandbyServers';

const GET = vi.fn();
const POST = vi.fn();
const DELETE = vi.fn();
vi.mock('@/api/client', () => ({
  api: {
    GET: (...a: unknown[]) => GET(...a),
    POST: (...a: unknown[]) => POST(...a),
    DELETE: (...a: unknown[]) => DELETE(...a),
  },
}));

const standby = (over = {}) => ({
  id: 7, name: 'Second site', status: 'paired' as const, pairing_expired: false, connected: true, following: true,
  seconds_behind: 0, last_seen_at: '2026-01-01T00:00:00Z', last_address: '203.0.113.5', standby_version: '1.0.0',
  last_error: null, ...over,
});

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><StandbyServers /></QueryClientProvider></MemoryRouter>);
}

describe('standbyHealth', () => {
  it('reads the state an operator needs to act on', () => {
    expect(standbyHealth(standby())).toBe('following');
    expect(standbyHealth(standby({ following: false }))).toBe('notFollowing');
    expect(standbyHealth(standby({ connected: false, following: false }))).toBe('notConnected');
    expect(standbyHealth(standby({ status: 'pending' }))).toBe('pending');
    expect(standbyHealth(standby({ status: 'pending', pairing_expired: true }))).toBe('expired');
    expect(standbyHealth(standby({ status: 'revoked' }))).toBe('revoked');
  });
});

describe('StandbyServers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    GET.mockResolvedValue({ data: { data: [standby(), standby({ id: 8, name: 'Old one', connected: false, following: false, seconds_behind: null, last_error: 'lost the link' })] } });
  });

  it('lists each standby with its state and the error it reported', async () => {
    renderPage();
    expect(await screen.findByText('Second site')).toBeInTheDocument();
    expect(screen.getByText('Following')).toBeInTheDocument();
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    expect(screen.getByText('lost the link')).toBeInTheDocument();
    expect(screen.getByText('0 seconds')).toBeInTheDocument();
  });

  it('links to the standby\'s own page, where it is made the main server', async () => {
    GET.mockResolvedValue({ data: { data: [
      standby({ own_url: 'https://standby.example.com' }),
      standby({ id: 8, name: 'Older version', own_url: null }),
      standby({ id: 9, name: 'Odd one', own_url: 'javascript:alert(1)' }),
    ] } });
    renderPage();
    expect(await screen.findByText('Second site')).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Open its page' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', 'https://standby.example.com');
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText(/open the standby's own page/)).toBeInTheDocument();
  });

  it('says whether each standby holds the WireGuard keys', async () => {
    GET.mockResolvedValue({ data: { data: [
      standby({ wireguard_keys: 'copied', wireguard_keys_at: '2026-01-01T00:00:00Z' }),
      standby({ id: 8, name: 'No hub', wireguard_keys: 'none', wireguard_keys_at: '2026-01-01T00:00:00Z' }),
      standby({ id: 9, name: 'Broken', wireguard_keys_error: 'This server has no WireGuard helper' }),
    ] } });
    renderPage();
    expect(await screen.findByText(/^Copied, /)).toBeInTheDocument();
    expect(screen.getByText('This server has none')).toBeInTheDocument();
    expect(screen.getByText('This server has no WireGuard helper')).toBeInTheDocument();
  });

  it('warns about a standby on another version and a server on unreleased builds', async () => {
    GET.mockResolvedValue({ data: { data: [standby({ version_differs: true })], meta: { main_version: '9.9.9', channel: 'main' } } });
    renderPage();
    expect(await screen.findByText(/Not this server's version \(9\.9\.9\)/)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/unreleased builds/);
  });

  it('shows neither warning when versions match on releases', async () => {
    GET.mockResolvedValue({ data: { data: [standby({ version_differs: false })], meta: { main_version: '1.0.0', channel: 'release' } } });
    renderPage();
    await screen.findByText('Second site');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/Not this server's version/)).toBeNull();
  });

  it('adds a standby and shows its pairing code once', async () => {
    POST.mockResolvedValue({ data: { data: { standby: standby({ id: 9, status: 'pending' }), pairing_code: 'vbs1_secretcode', expires_in_minutes: 30 } } });
    renderPage();
    await screen.findByText('Second site');
    fireEvent.change(screen.getByLabelText('Name of the new standby'), { target: { value: ' Third site ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add standby' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/standby-servers', { body: { name: 'Third site' } }));
    expect(await screen.findByLabelText('Pairing code')).toHaveValue('vbs1_secretcode');
    expect(screen.getByText('Pairing code for Third site')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByLabelText('Pairing code')).not.toBeInTheDocument();
  });

  it('revokes only after the operator confirms', async () => {
    DELETE.mockResolvedValue({ data: undefined });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderPage();
    await screen.findByText('Second site');
    const buttons = screen.getAllByRole('button', { name: 'Revoke' });
    fireEvent.click(buttons[0]);
    expect(DELETE).not.toHaveBeenCalled();
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(DELETE).toHaveBeenCalledWith('/standby-servers/{id}', { params: { path: { id: 7 } } }));
    confirm.mockRestore();
  });

  it('shows the server’s reason when adding fails', async () => {
    POST.mockResolvedValue({ error: { error: { message: 'Only the install operator can do this' } } });
    renderPage();
    await screen.findByText('Second site');
    fireEvent.change(screen.getByLabelText('Name of the new standby'), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add standby' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only the install operator can do this');
  });

  it('moves every router into the tunnel and says what happened to each', async () => {
    GET.mockImplementation(async (path: string) => (path === '/standby-servers/routers'
      ? { data: { data: { total: 3, outside_tunnel: 2, routers: [{ id: 5, name: 'Tower' }, { id: 6, name: 'Hill' }] } } }
      : { data: { data: [] } }));
    POST.mockResolvedValue({ data: { data: { moved: 1, left: 1, results: [{ id: 5, name: 'Tower', outcome: 'moved' }, { id: 6, name: 'Hill', outcome: 'manual' }] } } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Send them all through the tunnel' }));
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/standby-servers/routers/use-tunnel', {}));
    expect(await screen.findByText(/now sends RADIUS through the tunnel/)).toBeInTheDocument();
    expect(screen.getByText(/not managed through its API/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hill' })).toHaveAttribute('href', '/nas/6');
    confirm.mockRestore();
  });

  it('changes nothing when the confirmation is declined', async () => {
    GET.mockImplementation(async (path: string) => (path === '/standby-servers/routers'
      ? { data: { data: { total: 1, outside_tunnel: 1, routers: [{ id: 5, name: 'Tower' }] } } }
      : { data: { data: [] } }));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Send them all through the tunnel' }));
    expect(POST).not.toHaveBeenCalled();
    confirm.mockRestore();
  });
});
