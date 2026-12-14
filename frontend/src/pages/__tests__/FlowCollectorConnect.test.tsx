import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FlowCollectorPage } from '../natPools/FlowCollectorPage';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    status: number;
    constructor(message: string, status: number) { super(message); this.status = status; }
  }
  return { apiFetch: (...a: unknown[]) => mockApiFetch(...a), ApiRequestError };
});
vi.mock('@/api/client', () => ({ authedFetch: vi.fn() }));

const overview = (sources: object[] = []) => ({
  settings: { url: 'http://10.255.0.5:8480', has_api_key: true, router_endpoint: 'flow.example.net', tunnel_address: '10.254.0.1', ipfix_port: 4739, configured: true, linked: true },
  status: { ok: true, version: '0.0.1', storage: [], sources, unknown: [], wireguard: { enabled: true } },
});

function serve(routers: object[], connect?: () => Promise<unknown>) {
  mockApiFetch.mockImplementation((path: string) => {
    if (path === '/flow-collector') return Promise.resolve({ data: overview() });
    if (path === '/flow-collector/routers') return Promise.resolve({ data: routers });
    if (path === '/flow-collector/routers/connect' && connect) return connect();
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

beforeEach(() => { vi.clearAllMocks(); });

describe('Record collector: connect a router', () => {
  it('connects a router the system manages with one button and says what address it got', async () => {
    serve([{ id: 4, name: 'Core 1', ip_address: '192.0.2.10' }], () => Promise.resolve({
      data: { added: { name: 'Core-1', address: '10.254.0.2' }, ...overview([{ name: 'Core-1', address: '10.254.0.2', public_key: 'x' }]) },
    }));
    render(<FlowCollectorPage />);
    const choose = await screen.findByLabelText('Router');
    const button = screen.getByRole('button', { name: 'Connect' });
    expect(button).toBeDisabled();
    fireEvent.change(choose, { target: { value: '4' } });
    fireEvent.click(button);
    expect(await screen.findByRole('status')).toHaveTextContent('Core-1 is connected, with the address 10.254.0.2 inside the tunnel.');
    const call = mockApiFetch.mock.calls.find(c => c[0] === '/flow-collector/routers/connect')!;
    expect(call[1]).toMatchObject({ method: 'POST' });
    expect(JSON.parse(call[1].body)).toEqual({ nas_id: 4 });
    expect(screen.getByText('Core-1')).toBeInTheDocument();
    expect(screen.getByText('Add another router by hand')).toBeInTheDocument();
  });

  it('shows the reason when the router cannot be set up, and adds nothing', async () => {
    serve([{ id: 4, name: 'Core 1', ip_address: null }], () => Promise.reject(new Error('The router could not be reached on its management address.')));
    render(<FlowCollectorPage />);
    fireEvent.change(await screen.findByLabelText('Router'), { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('The router could not be reached on its management address.')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('with no router managed through its API, only the manual way is offered', async () => {
    serve([]);
    render(<FlowCollectorPage />);
    expect(await screen.findByText('Add a router')).toBeInTheDocument();
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/flow-collector/routers'));
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument();
  });
});
