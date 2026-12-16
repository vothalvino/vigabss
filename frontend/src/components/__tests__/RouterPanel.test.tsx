import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import { RouterPanel } from '../RouterPanel';

const api = vi.hoisted(() => ({
  getRouterStatus: vi.fn(), changeRouterWifi: vi.fn(), rebootRouter: vi.fn(), updateRouterFirmware: vi.fn(),
}));
const auth = vi.hoisted(() => ({ user: { role: 'admin' } as Record<string, unknown> }));
vi.mock('@/api/routerControls', () => api);
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => auth }));

const ROUTER = {
  managed: true, service_running: true, online: true, last_inform_at: '2026-12-16T20:00:00Z', ip: '10.1.2.3',
  manufacturer: 'Acme', model: 'R-1', serial_number: 'SN1', software_version: '1.0.0',
  wifi: [
    { key: 'a', name: 'Casa', enabled: true, band: '2.4 GHz', can_rename: true, can_set_password: true },
    { key: 'b', name: 'Casa 5G', enabled: true, band: '5 GHz', can_rename: true, can_set_password: true },
  ],
  firmware: [],
  tasks: [{ id: 1, task_type: 'reboot', status: 'failed', error_message: '9002: Internal error', queued_at: '2026-12-16T20:00:00Z', completed_at: null }],
};
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RouterPanel cpeId={5} /></QueryClientProvider>,
);

describe('RouterPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.user = { role: 'admin' };
    api.getRouterStatus.mockResolvedValue(ROUTER);
    api.changeRouterWifi.mockResolvedValue({});
  });

  it('changes the password of every network that is on, unless one is unticked', async () => {
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Change Wi-Fi' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Casa 5G · 5 GHz' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/New password/), 'nueva clave');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.changeRouterWifi).toHaveBeenCalledWith(5, { keys: ['a'], password: 'nueva clave' }));
  });

  it('shows why a change failed', async () => {
    show();
    expect(await screen.findByText('9002: Internal error')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
  });

  it('offers no changes to someone who may only look', async () => {
    auth.user = { role: 'readonly', permissions: ['cpe_devices.view'] };
    show();
    await screen.findByText('Online');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says what to do when the router never checked in', async () => {
    api.getRouterStatus.mockResolvedValue({ ...ROUTER, managed: false });
    show();
    expect(await screen.findByText(/has not checked in yet/)).toBeInTheDocument();
  });
});
