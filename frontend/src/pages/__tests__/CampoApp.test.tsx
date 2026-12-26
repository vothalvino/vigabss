// =============================================================================
// Field mode (/campo) — My jobs and one visit
// =============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CampoHome } from '../campo/CampoHome';
import { CampoJob } from '../campo/CampoJob';
import { ConnectionBanner, formatVisitTime } from '../campo/campoUi';
import { jobGroup, jobMapHref, jobPlace, type FieldJob } from '../campo/campoApi';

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

const job = (over: Partial<FieldJob> = {}): FieldJob => ({
  id: 5, title: 'Install fibre', description: 'Run the drop and mount the ONU', status: 'assigned', priority: 'medium',
  work_type: 'repair', scheduled_at: null, started_at: null, completed_at: null, address: null, latitude: null,
  longitude: null, notes: null, client_id: 9, contract_id: null, client_name: 'Ana Ruiz', client_phone: '+52 55 1234 5678',
  client_address: 'Calle 1 #23', client_city: 'Puebla', client_latitude: '19.0412000', client_longitude: '-98.2062000',
  site_name: null, device_name: null, ...over,
});

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <Routes>
          <Route path="/campo" element={<CampoHome />} />
          <Route path="/campo/trabajo/:id" element={<CampoJob />} />
        </Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** Answer by path: the visit itself, and empty lists for its equipment and photos. */
function serve(visit: FieldJob, onPatch?: () => unknown) {
  mockApiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return onPatch ? Promise.resolve().then(onPatch) : Promise.reject(new Error('unexpected PATCH'));
    if (path.startsWith('/assets') || path.endsWith('/attachments')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: visit });
  });
}

beforeEach(() => { mockApiFetch.mockReset(); permissions = null; });

describe('field mode helpers', () => {
  const now = new Date(2026, 11, 14, 10, 0);
  it('groups a visit by its status and day', () => {
    expect(jobGroup(job({ status: 'in_progress', scheduled_at: '2026-12-01T10:00:00' }), now)).toBe('inProgress');
    expect(jobGroup(job({ scheduled_at: null }), now)).toBe('unscheduled');
    expect(jobGroup(job({ scheduled_at: '2026-12-13T23:59:00.000Z' }), now)).toBe('late');
    expect(jobGroup(job({ scheduled_at: '2026-12-14T18:00:00.000Z' }), now)).toBe('today');
    expect(jobGroup(job({ scheduled_at: '2026-12-15T00:00:00.000Z' }), now)).toBe('upcoming');
  });

  // A visit is stored as the desk typed it: 15:00 is 15:00 on every phone.
  it('shows a visit at the time it was planned for, whatever the phone\'s time zone', () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['America/Mexico_City', 'UTC', 'Asia/Tokyo']) {
        process.env.TZ = tz;
        expect(formatVisitTime('2026-12-14T15:00:00.000Z', 'en-GB')).toMatch(/14 Dec.*15:00/);
      }
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  it('uses the order address and pin, else the client address and pin', () => {
    expect(jobPlace(job())).toEqual({ address: 'Calle 1 #23, Puebla', latitude: 19.0412, longitude: -98.2062 });
    expect(jobPlace(job({ address: 'Torre Norte', latitude: '20.1', longitude: '-99.2' })))
      .toEqual({ address: 'Torre Norte', latitude: 20.1, longitude: -99.2 });
  });

  it('links the map to the pin, to the address without one, and to nothing without either', () => {
    expect(jobMapHref(job())).toBe('https://www.google.com/maps/search/?api=1&query=19.0412,-98.2062');
    expect(jobMapHref(job({ client_latitude: null, client_longitude: null })))
      .toBe('https://www.google.com/maps/search/?api=1&query=Calle%201%20%2323%2C%20Puebla');
    expect(jobMapHref(job({ client_latitude: null, client_longitude: null, client_address: null, client_city: null }))).toBeNull();
  });
});

describe('My jobs', () => {
  it('asks for the open jobs of the person signed in and groups them', async () => {
    mockApiFetch.mockResolvedValue({ data: [job(), job({ id: 6, title: 'Fix antenna', status: 'in_progress' })] });
    renderAt('/campo');
    expect(await screen.findByText('Install fibre')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/work-orders?assigned_to=me&open=true&order_by=scheduled_at&order=ASC&limit=200');
    expect(screen.getByRole('heading', { name: 'In progress (1)' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No date (1)' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Install fibre/ })).toHaveAttribute('href', '/campo/trabajo/5');
    expect(screen.getAllByText('Calle 1 #23, Puebla').length).toBe(2);
  });

  it('says so when there is nothing open', async () => {
    mockApiFetch.mockResolvedValue({ data: [] });
    renderAt('/campo');
    expect(await screen.findByText('You have no open jobs.')).toBeInTheDocument();
  });
});

describe('One visit', () => {
  it('shows who and where, with a call link and a map link', async () => {
    serve(job());
    renderAt('/campo/trabajo/5');
    expect(await screen.findByText('Ana Ruiz')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Call +52 55 1234 5678' })).toHaveAttribute('href', 'tel:+525512345678');
    expect(screen.getByRole('link', { name: 'Open map' })).toHaveAttribute('href', expect.stringContaining('query=19.0412,-98.2062'));
    expect(screen.getByText('Run the drop and mount the ONU')).toBeInTheDocument();
  });

  it('starts the job', async () => {
    serve(job(), () => ({ data: { ...job(), status: 'in_progress' } }));
    renderAt('/campo/trabajo/5');
    fireEvent.click(await screen.findByRole('button', { name: 'Start job' }));
    expect(await screen.findByText('Job started.')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/work-orders/5', { method: 'PATCH', body: JSON.stringify({ status: 'in_progress' }) });
    expect(screen.getByRole('button', { name: 'Complete job' })).toBeInTheDocument();
  });

  it('completes the job with the notes', async () => {
    serve(job({ status: 'in_progress' }), () => ({ data: { ...job(), status: 'completed', notes: 'Replaced the connector' } }));
    renderAt('/campo/trabajo/5');
    fireEvent.click(await screen.findByRole('button', { name: 'Complete job' }));
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Replaced the connector' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    expect(await screen.findByText('Job completed.')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/work-orders/5', {
      method: 'PATCH', body: JSON.stringify({ status: 'completed', notes: 'Replaced the connector' }),
    });
    expect(screen.queryByRole('button', { name: 'Complete job' })).not.toBeInTheDocument();
  });

  it('asks an installation for a reading or a waive with its reason before sending', async () => {
    serve(job({ status: 'in_progress', work_type: 'installation', contract_id: 3 }), () => ({ data: { ...job(), status: 'completed' } }));
    renderAt('/campo/trabajo/5');
    fireEvent.click(await screen.findByRole('button', { name: 'Complete job' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    expect(await screen.findByText('Enter at least one reading, or tick that none could be taken.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('No reading could be taken'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    expect(await screen.findByText('Say why no reading could be taken.')).toBeInTheDocument();
    expect(mockApiFetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')).toBe(false);

    fireEvent.change(screen.getByLabelText('Signal (dBm)'), { target: { value: '-58' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark as completed' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/work-orders/5', {
      method: 'PATCH', body: JSON.stringify({ status: 'completed', acceptance_signal_dbm: -58 }),
    }));
  });

  it('says the change was not saved when the request gets no answer', async () => {
    serve(job(), () => { throw new TypeError('Failed to fetch'); });
    renderAt('/campo/trabajo/5');
    fireEvent.click(await screen.findByRole('button', { name: 'Start job' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved: there is no connection.');
    expect(screen.getByRole('button', { name: 'Start job' })).toBeEnabled();
  });

  it('shows the reason the server gives when it refuses', async () => {
    const { ApiRequestError } = await import('@/api/apiFetch');
    serve(job(), () => { throw new ApiRequestError('The arrival document is not signed', 422); });
    renderAt('/campo/trabajo/5');
    fireEvent.click(await screen.findByRole('button', { name: 'Start job' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The arrival document is not signed');
  });

  it('offers no step to someone who may only look', async () => {
    permissions = ['work_orders.view'];
    serve(job());
    renderAt('/campo/trabajo/5');
    expect(await screen.findByText('Ana Ruiz')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start job' })).not.toBeInTheDocument();
  });
});

describe('connection banner', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('appears while the phone is offline and goes when it is back', () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    render(<ConnectionBanner />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    online.mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(screen.getByRole('alert')).toHaveTextContent('No connection.');
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
