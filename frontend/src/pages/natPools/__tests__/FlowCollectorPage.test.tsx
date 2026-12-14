import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('@/api/client', () => ({ authedFetch: vi.fn() }));
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  // The list of routers that can be connected with one button is its own
  // request; these tests are about the rest of the page.
  const apiFetch = (path: string, ...rest: unknown[]) => (path === '/flow-collector/routers' ? Promise.resolve({ data: [] }) : fetchMock(path, ...rest));
  return { apiFetch, apiUrl: (p: string) => `/api/v1${p}`, ApiRequestError };
});

import { ApiRequestError } from '@/api/apiFetch';
import { FlowCollectorPage } from '../FlowCollectorPage';

const settings = { url: 'http://10.254.0.1:8480', has_api_key: true, router_endpoint: 'flow.example.net', tunnel_address: '10.254.0.1', ipfix_port: 4739, configured: true };
const KEY = `${'A'.repeat(43)}=`;
const up = {
  ok: true, version: '0.0.1', wireguard: { enabled: true },
  storage: [{ source: 'core1', lostRecords: 7 }],
  sources: [{ name: 'core1', address: '10.254.0.5', public_key: KEY, records: 120, lastSeen: null }],
  unknown: [{ address: '192.0.2.9', packets: 3 }],
};

beforeEach(() => vi.clearAllMocks());

describe('FlowCollectorPage', () => {
  it('shows the connection, the routers and their lost records', async () => {
    fetchMock.mockResolvedValue({ data: { settings, status: up } });
    render(<FlowCollectorPage />);
    expect(await screen.findByDisplayValue('http://10.254.0.1:8480')).toBeInTheDocument();
    expect(screen.getByText('core1')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText(/192\.0\.2\.9/)).toBeInTheDocument();
    // The key is never shown: the field is empty and says one is set.
    expect(screen.getByLabelText('Key')).toHaveValue('');
  });

  it('saves only what changed, and never sends a blank key', async () => {
    fetchMock.mockResolvedValue({ data: { settings, status: up } });
    render(<FlowCollectorPage />);
    fireEvent.change(await screen.findByLabelText('Address routers connect to'), { target: { value: 'flow2.example.net' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1]).toEqual(['/flow-collector', { method: 'PUT', body: JSON.stringify({ router_endpoint: 'flow2.example.net' }) }]);
  });

  it('adding a router sends the whole list with the new one', async () => {
    fetchMock.mockResolvedValue({ data: { settings, status: up } });
    render(<FlowCollectorPage />);
    await screen.findByText('core1');
    const [, addName] = screen.getAllByLabelText('Name');
    fireEvent.change(addName ?? screen.getByLabelText('Name'), { target: { value: 'edge2' } });
    fireEvent.change(screen.getByLabelText('Address inside the tunnel'), { target: { value: '10.254.0.6' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add router' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ sources: [{ name: 'core1', address: '10.254.0.5', public_key: KEY }, { name: 'edge2', address: '10.254.0.6' }] });
  });

  it('creates a setup code and shows it once', async () => {
    fetchMock.mockResolvedValueOnce({ data: { settings: { ...settings, url: '', has_api_key: false, configured: false }, status: null } });
    fetchMock.mockResolvedValueOnce({ data: { code: 'SETUP-CODE-123', settings: { ...settings, linked: true }, status: up } });
    render(<FlowCollectorPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create setup code' }));
    expect(await screen.findByDisplayValue('SETUP-CODE-123')).toBeInTheDocument();
    expect(fetchMock.mock.calls[1]).toEqual(['/flow-collector/setup-code', { method: 'POST' }]);
    expect(screen.getByText(/reached through the WireGuard hub/)).toBeInTheDocument();
  });

  it('asks before a new code disconnects the collector in use', async () => {
    fetchMock.mockResolvedValue({ data: { settings, status: up } });
    render(<FlowCollectorPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Create setup code' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/already connected/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create setup code' }));
    fetchMock.mockResolvedValueOnce({ data: { code: 'NEW-CODE', settings: { ...settings, linked: true }, status: up } });
    fireEvent.click(screen.getByRole('button', { name: 'Create a new code and disconnect the current collector' }));
    expect(await screen.findByDisplayValue('NEW-CODE')).toBeInTheDocument();
  });

  it('says when the collector cannot be reached', async () => {
    fetchMock.mockResolvedValue({ data: { settings, status: { ok: false, error: 'The collector did not answer' } } });
    render(<FlowCollectorPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The collector did not answer');
  });

  it('tells anyone but the install operator that it is not theirs', async () => {
    fetchMock.mockRejectedValue(new ApiRequestError('Forbidden', 403));
    render(<FlowCollectorPage />);
    expect(await screen.findByText(/install operator/)).toBeInTheDocument();
  });
});
