// =============================================================================
// VigaBSS — UpdateAvailableDialog component tests
// =============================================================================
// What matters: only the install operator is asked, the dialog names releases
// and never commits, "Later" lasts until the next page load, and "Update now"
// starts the update and reloads when it has finished.
// =============================================================================

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { UpdateAvailableDialog } from '../UpdateAvailableDialog';
import * as AuthContextModule from '@/auth/AuthContext';
import type { AuthUser } from '@/auth/AuthContext';

const mockFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({
  apiFetch: (...args: unknown[]) => mockFetch(...args),
}));

const base = {
  organization_id: 1,
  is_active: true,
  email_verified_at: '2026-01-01T00:00:00.000Z',
  twofa_enabled: false,
};
// The install operator is now identified by a BACKEND-resolved flag, not by
// users.role: `role === 'admin'` is the per-tenant Admin persona, so every
// tenant has one and the banner would offer them an update they cannot apply.
const operator: AuthUser = { id: 1, email: 'op@test.com', name: 'Op', role: 'admin', is_install_operator: true, ...base };
const tenantAdmin: AuthUser = { id: 2, email: 'ta@test.com', name: 'TA', role: 'manager', ...base };
// Same legacy role as the operator, but NOT the operator — the case the old
// role check could not distinguish.
const tenantAdminWithAdminRole: AuthUser = { id: 3, email: 'ta2@test.com', name: 'TA2', role: 'admin', is_install_operator: false, ...base };

function mockUseAuth(user: AuthUser | null) {
  vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
    user,
    loading: false,
    initialized: true,
    login: vi.fn(),
    completeMfaLogin: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
    switchOrganization: vi.fn(),
  } as ReturnType<typeof AuthContextModule.useAuth>);
}

let version: Record<string, unknown>;
let deploy: Record<string, unknown>;

function renderDialog() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <UpdateAvailableDialog />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  version = {
    channel: 'release',
    release_version: '0.1.0-alpha.62',
    latest_release: 'v0.1.0-alpha.63',
    running_sha: 'aaaaaaaaaaaaaaaa',
    latest_sha: 'bbbbbbbbbbbbbbbb',
    update_available: true,
    check_enabled: true,
  };
  deploy = { request: null, agent_alive: true };
  mockFetch.mockImplementation((url: string, init?: { method?: string }) => {
    if (url.endsWith('/system/version')) return Promise.resolve({ data: version });
    if (init?.method === 'POST') {
      deploy = { request: { status: 'pending' }, agent_alive: true };
      return Promise.resolve({ data: deploy });
    }
    return Promise.resolve({ data: deploy });
  });
});
afterEach(() => vi.restoreAllMocks());

describe('who is asked', () => {
  it('asks the install operator', async () => {
    mockUseAuth(operator);
    renderDialog();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('does not ask, or even request, for a tenant admin', async () => {
    mockUseAuth(tenantAdmin);
    renderDialog();
    await waitFor(() => expect(mockFetch).not.toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not ask a tenant admin who carries the legacy admin role', async () => {
    mockUseAuth(tenantAdminWithAdminRole);
    renderDialog();
    await waitFor(() => expect(mockFetch).not.toHaveBeenCalled());
  });

  it('does nothing when signed out', async () => {
    mockUseAuth(null);
    renderDialog();
    await waitFor(() => expect(mockFetch).not.toHaveBeenCalled());
  });
});

describe('when it stays quiet', () => {
  it('stays closed when there is no update', async () => {
    mockUseAuth(operator);
    version.update_available = false;
    renderDialog();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays closed if the endpoint errors', async () => {
    mockUseAuth(operator);
    mockFetch.mockRejectedValue(new Error('nope'));
    renderDialog();
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('what it says', () => {
  it('names the new release and the running one, and no commit', async () => {
    mockUseAuth(operator);
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('VigaBSS 0.1.0-alpha.63 is available');
    expect(dialog).toHaveTextContent('This server runs 0.1.0-alpha.62.');
    expect(dialog).not.toHaveTextContent('aaaaaaa');
    expect(dialog).not.toHaveTextContent('bbbbbbb');
  });

  it('has a plain title on the unreleased channel, still with no commit', async () => {
    mockUseAuth(operator);
    version.channel = 'main';
    version.latest_release = null;
    renderDialog();
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('A newer VigaBSS build is available');
    expect(dialog).not.toHaveTextContent('bbbbbbb');
  });
});

describe('Later', () => {
  it('closes it, and a fresh page load asks again', async () => {
    mockUseAuth(operator);
    const { unmount } = renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: 'Later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    unmount();
    renderDialog();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
});

describe('Update now', () => {
  it('starts the update, shows progress and reloads when it has finished', async () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as Location);
    mockUseAuth(operator);
    renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Updating/);
    expect(mockFetch).toHaveBeenCalledWith('/api/v1/system/deploy', { method: 'POST' });
    expect(screen.queryByRole('button', { name: 'Later' })).not.toBeInTheDocument();
    deploy = { request: { status: 'succeeded' }, agent_alive: true };
    await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8000 });
  }, 12000);

  it('does not reload on the result of the update before this one', async () => {
    const reload = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, reload } as Location);
    mockUseAuth(operator);
    deploy = { request: { status: 'succeeded' }, agent_alive: true };
    // The answer after the click is slow, so the older result is still held.
    mockFetch.mockImplementation((url: string, init?: { method?: string }) => {
      if (url.endsWith('/system/version')) return Promise.resolve({ data: version });
      if (init?.method === 'POST') {
        const before = deploy;
        deploy = { request: { status: 'pending' }, agent_alive: true };
        return Promise.resolve({ data: before });
      }
      const answer = deploy;
      return new Promise((resolve) => { setTimeout(() => resolve({ data: answer }), 200); });
    });
    renderDialog();
    fireEvent.click(await screen.findByRole('button', { name: 'Update now' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Updating/);
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    expect(reload).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(/Updating/);
    deploy = { request: { status: 'succeeded' }, agent_alive: true };
    await waitFor(() => expect(reload).toHaveBeenCalled(), { timeout: 8000 });
  }, 12000);

  it('shows an update that is already under way, with no buttons', async () => {
    mockUseAuth(operator);
    deploy = { request: { status: 'running' }, agent_alive: true };
    renderDialog();
    expect(await screen.findByRole('status')).toHaveTextContent(/Updating/);
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Later' })).not.toBeInTheDocument();
  });

  it('is not offered while the update agent has not reported in', async () => {
    mockUseAuth(operator);
    deploy = { request: null, agent_alive: false };
    renderDialog();
    expect(await screen.findByText(/has not reported in/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See details' })).toHaveAttribute('href', '/settings?tab=version');
  });

  it('does not treat an older failed update as this one', async () => {
    mockUseAuth(operator);
    deploy = { request: { status: 'failed' }, agent_alive: true };
    renderDialog();
    expect(await screen.findByRole('button', { name: 'Update now' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
