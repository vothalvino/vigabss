// =============================================================================
// Field mode — find a client, one client, opening on a phone, home screen
// =============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CampoClients } from '../campo/CampoClients';
import { CampoClient } from '../campo/CampoClient';
import { clientMapHref, type FieldClient } from '../campo/campoApi';
import { chooseFullSite, opensInFieldMode, useFieldManifest, useInstallOffer } from '../campo/fieldMode';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  return { apiFetch: (...a: unknown[]) => mockApiFetch(...a), ApiRequestError };
});
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));

const client = (over: Partial<FieldClient> = {}): FieldClient => ({
  id: 9, name: 'Ana Ruiz', status: 'active', phone: '+52 55 1234 5678', email: null, address: 'Calle 1 #23', city: 'Puebla',
  latitude: null, longitude: null, ...over,
});

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path="/campo/clientes" element={<CampoClients />} />
          <Route path="/campo/clientes/:id" element={<CampoClient />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function phone(matches: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: query.includes('max-width') ? matches : false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as unknown as MediaQueryList);
}

beforeEach(() => { mockApiFetch.mockReset(); permissions = null; sessionStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('Find a client', () => {
  it('waits for two characters, then searches on the server', async () => {
    mockApiFetch.mockResolvedValue({ data: [client()] });
    renderAt('/campo/clientes');
    expect(screen.getByText('Type at least 2 characters.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name, phone, email or client number'), { target: { value: 'a' } });
    await new Promise(resolve => setTimeout(resolve, 350));
    expect(mockApiFetch).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Name, phone, email or client number'), { target: { value: 'ana r' } });
    expect(await screen.findByText('Ana Ruiz')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/clients?search=ana%20r&limit=20');
    expect(screen.getByRole('link', { name: /Ana Ruiz/ })).toHaveAttribute('href', '/campo/clientes/9');
  });

  it('says so when no client matches', async () => {
    mockApiFetch.mockResolvedValue({ data: [] });
    renderAt('/campo/clientes');
    fireEvent.change(screen.getByLabelText('Name, phone, email or client number'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No client matches "zzz".')).toBeInTheDocument();
  });
});

describe('One client', () => {
  function serve() {
    mockApiFetch.mockImplementation(async (path: string) => {
      if (path === '/clients/9') return { data: client() };
      if (path.startsWith('/contracts')) return { data: [{ id: 31, status: 'active', ip_address: '10.0.0.8' }] };
      if (path.startsWith('/assets')) return { data: [{ id: 7, name: 'ONU Huawei', asset_tag: 'ONU-007', serial_number: 'HW123', category: 'onu', lifecycle_status: 'assigned' }] };
      if (path.startsWith('/work-orders')) return { data: [{ id: 5, title: 'Fix antenna', status: 'assigned', scheduled_at: null }] };
      return { data: {} };
    });
  }

  it('shows contact, service, equipment and open jobs', async () => {
    serve();
    renderAt('/campo/clientes/9');
    expect(await screen.findByRole('heading', { name: 'Ana Ruiz' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call +52 55 1234 5678' })).toHaveAttribute('href', 'tel:+525512345678');
    expect(screen.getByRole('link', { name: 'Open map' })).toHaveAttribute('href', expect.stringContaining('Calle%201'));
    expect(await screen.findByText('Contract 31')).toBeInTheDocument();
    expect(screen.getByText('10.0.0.8')).toBeInTheDocument();
    expect(await screen.findByText('ONU Huawei')).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /Fix antenna/ })).toHaveAttribute('href', '/campo/trabajo/5');
    expect(mockApiFetch).toHaveBeenCalledWith('/contracts?client_id=9&limit=50');
    expect(mockApiFetch).toHaveBeenCalledWith('/work-orders?client_id=9&open=true&order_by=scheduled_at&order=ASC&limit=50');
    // No visit, so no "scan for this job" link.
    expect(screen.queryByRole('link', { name: 'Scan equipment for this job' })).not.toBeInTheDocument();
  });

  it('asks only for what the person may see', async () => {
    permissions = ['clients.view'];
    serve();
    renderAt('/campo/clientes/9');
    expect(await screen.findByRole('heading', { name: 'Ana Ruiz' })).toBeInTheDocument();
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Service')).not.toBeInTheDocument();
    expect(screen.queryByText('Open jobs')).not.toBeInTheDocument();
  });

  it('links the map to the pin when the client has one', () => {
    expect(clientMapHref(client({ latitude: '19.04', longitude: '-98.2' }))).toBe('https://www.google.com/maps/search/?api=1&query=19.04,-98.2');
    expect(clientMapHref(client({ address: null, city: null }))).toBeNull();
  });
});

describe('opening on a phone', () => {
  it('opens field mode on a phone-sized screen, not on a wide one', () => {
    phone(true);
    expect(opensInFieldMode()).toBe(true);
    phone(false);
    expect(opensInFieldMode()).toBe(false);
  });

  it('stays on the console after "Full site", for this browser session', () => {
    phone(true);
    chooseFullSite();
    expect(opensInFieldMode()).toBe(false);
  });
});

describe('home screen', () => {
  it('offers field mode\'s own manifest while it is open and puts the usual one back', () => {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.setAttribute('href', '/manifest.webmanifest');
    document.head.appendChild(link);
    const { unmount } = renderHook(() => useFieldManifest());
    expect(link.getAttribute('href')).toBe('/campo.webmanifest');
    unmount();
    expect(link.getAttribute('href')).toBe('/manifest.webmanifest');
    link.remove();
  });

  it('has an install action only once the browser offers one', async () => {
    phone(false);
    const { result } = renderHook(() => useInstallOffer());
    expect(result.current.install).toBeNull();
    const offer = Object.assign(new Event('beforeinstallprompt'), {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    act(() => { window.dispatchEvent(offer); });
    expect(result.current.install).toBeTypeOf('function');
    act(() => { result.current.install!(); });
    expect(offer.prompt).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current.install).toBeNull());
  });
});
