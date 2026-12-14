// Field mode: the steps of a new installation on the job screen.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CampoJob } from '../campo/CampoJob';
import { installReadyToComplete, type FieldJob, type InstallStatus } from '../campo/campoApi';
import { ApiRequestError } from '@/api/apiFetch';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  return { apiFetch: (...a: unknown[]) => mockApiFetch(...a), ApiRequestError };
});
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 2, role: 'admin' } }) }));
vi.mock('@/components/SignDocumentModal', () => ({
  SignDocumentModal: ({ docId, onSigned }: { docId: number; onSigned: () => void }) => (
    <div role="dialog" aria-label="sign">document {docId}<button type="button" onClick={onSigned}>signed</button></div>
  ),
}));

const visit = (over: Partial<FieldJob> = {}): FieldJob => ({
  id: 5, title: 'Install fibre', description: null, status: 'in_progress', priority: 'medium',
  work_type: 'installation', scheduled_at: null, started_at: null, completed_at: null, address: null, latitude: null,
  longitude: null, notes: null, client_id: 9, contract_id: 30, client_name: 'Ana Ruiz', client_phone: null,
  client_address: null, client_city: null, client_latitude: null, client_longitude: null,
  site_name: null, device_name: null, ...over,
});

type Over = Omit<Partial<InstallStatus>, 'contract' | 'can' | 'work_order' | 'service_order'> & {
  contract?: Partial<NonNullable<InstallStatus['contract']>>;
  can?: Partial<NonNullable<InstallStatus['can']>>;
  work_order?: Partial<NonNullable<InstallStatus['work_order']>>;
  service_order?: Partial<NonNullable<InstallStatus['service_order']>>;
};
const install = (over: Over = {}): InstallStatus => ({
  applies: true,
  speed_test: null,
  documents: [],
  blocked: { start: null, complete: null },
  ...over,
  work_order: { id: 5, status: 'in_progress', acceptance_recorded: false, ...over.work_order },
  service_order: { id: 10, status: 'in_process', ...over.service_order },
  contract: { id: 30, status: 'pending', line: 'system', test_window: 'closed', test_window_expires_at: null, ...over.contract },
  can: { work: true, test: true, sign: true, activate: true, invoice: false, ...over.can },
});
const MEASURED = { id: 8, download_mbps: '95.2', upload_mbps: '20.1', tested_at: '2026-12-02T10:00:00Z' };

/** Serve the visit and its installation status; record every write. */
function serve(job: FieldJob, status: InstallStatus | (() => InstallStatus)) {
  mockApiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === 'POST' || init?.method === 'PATCH') return Promise.resolve({ data: {} });
    if (path.endsWith('/installation')) return Promise.resolve({ data: typeof status === 'function' ? status() : status });
    if (path.startsWith('/assets') || path.endsWith('/attachments')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: job });
  });
}
const writes = () => mockApiFetch.mock.calls
  .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
  .map(([path, init]) => [path, (init as RequestInit).body ? JSON.parse((init as RequestInit).body as string) : undefined]);

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={['/campo/trabajo/5']}>
      <QueryClientProvider client={qc}>
        <Routes><Route path="/campo/trabajo/:id" element={<CampoJob />} /></Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
const steps = async () => within(await screen.findByRole('region', { name: 'Installation steps' }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { mockApiFetch.mockReset(); });

describe('ready to complete', () => {
  it('needs the speed test, the test line off and no document block', () => {
    expect(installReadyToComplete({ applies: false })).toBe(true);
    expect(installReadyToComplete(install())).toBe(false);
    expect(installReadyToComplete(install({ speed_test: MEASURED }))).toBe(true);
    expect(installReadyToComplete(install({ speed_test: MEASURED, contract: { test_window: 'open' } }))).toBe(false);
    expect(installReadyToComplete(install({ speed_test: MEASURED, contract: { test_window: 'closing' } }))).toBe(false);
    expect(installReadyToComplete(install({ speed_test: MEASURED, blocked: { start: null, complete: 'sign first' } }))).toBe(false);
  });
});

describe('installation steps on the job', () => {
  it('a job that is not an installation asks for no steps', async () => {
    serve(visit({ work_type: 'repair' }), install());
    mount();
    await screen.findByRole('button', { name: 'Complete job' });
    expect(mockApiFetch.mock.calls.some(([path]) => String(path).endsWith('/installation'))).toBe(false);
    expect(screen.queryByText('Installation steps')).toBeNull();
    expect(screen.getByRole('button', { name: 'Complete job' })).toBeEnabled();
  });

  it('an installation the steps do not apply to keeps the plain screen', async () => {
    serve(visit(), { applies: false });
    mount();
    expect(await screen.findByRole('button', { name: 'Complete job' })).toBeEnabled();
    expect(screen.queryByText('Installation steps')).toBeNull();
  });

  it('lists the five steps and keeps Complete off until the test is recorded', async () => {
    serve(visit(), install());
    mount();
    const card = await steps();
    for (const title of ['1. Start the job', '2. Client signs the documents', '3. Test the line and record the speed', '4. Complete the job', '5. Activate the service']) {
      expect(card.getByText(title)).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Complete job' })).toBeDisabled();
    expect(screen.getByText('Finish the documents and the speed test above first.')).toBeInTheDocument();
  });

  it('with the test recorded and nothing blocking, Complete is on', async () => {
    serve(visit(), install({ speed_test: MEASURED }));
    mount();
    const card = await steps();
    expect(card.getByText('Measured: 95.2 Mbps down, 20.1 Mbps up.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete job' })).toBeEnabled();
    expect(card.queryByRole('button', { name: 'Turn on test internet' })).toBeNull();
  });
});

describe('the test line and the speed test', () => {
  it('turns test internet on', async () => {
    serve(visit(), install());
    mount();
    fireEvent.click((await steps()).getByRole('button', { name: 'Turn on test internet' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/test-window/start', undefined]]));
  });

  it('with the line on, saving the result also turns it off', async () => {
    serve(visit(), install({ contract: { test_window: 'open', test_window_expires_at: '2026-12-02T12:30:00Z' } }));
    mount();
    const card = await steps();
    expect(card.getByText(/Test internet is on until/)).toBeInTheDocument();
    fireEvent.click(card.getByRole('button', { name: 'Save the result and turn off test internet' }));
    expect(card.getByRole('alert')).toHaveTextContent('Enter the download and the upload speed.');
    expect(writes()).toEqual([]);

    type('Download (Mbps)', '95.2');
    type('Upload (Mbps)', '20');
    type('Latency (ms), optional', '12');
    fireEvent.click(card.getByRole('button', { name: 'Save the result and turn off test internet' }));
    await waitFor(() => expect(writes()).toEqual([
      ['/work-orders/5/test-window/complete', { download_mbps: 95.2, upload_mbps: 20, latency_ms: 12 }],
    ]));
  });

  it('with the line on, it can be turned off without a result', async () => {
    serve(visit(), install({ contract: { test_window: 'open', test_window_expires_at: '2026-12-02T12:30:00Z' } }));
    mount();
    fireEvent.click((await steps()).getByRole('button', { name: 'Turn off without saving' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/test-window/end', undefined]]));
  });

  it('while the line is going off it offers to turn it off again, not to measure', async () => {
    serve(visit(), install({ contract: { test_window: 'closing' } }));
    mount();
    const card = await steps();
    expect(card.getByText('Test internet is being turned off.')).toBeInTheDocument();
    expect(card.queryByLabelText('Download (Mbps)')).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'Turn it off again' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/test-window/end', undefined]]));
  });

  it('a service not switched on from here only records the result', async () => {
    serve(visit(), install({ contract: { line: 'manual' } }));
    mount();
    const card = await steps();
    expect(card.queryByRole('button', { name: 'Turn on test internet' })).toBeNull();
    type('Download (Mbps)', '50');
    type('Upload (Mbps)', '10');
    fireEvent.click(card.getByRole('button', { name: 'Save the result' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/commissioning-test', { download_mbps: 50, upload_mbps: 10 }]]));
  });

  it('someone who is not the assigned technician is told so', async () => {
    serve(visit(), install({ can: { test: false } }));
    mount();
    const card = await steps();
    expect(card.getByText('Only the technician assigned to this job can run the test.')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Turn on test internet' })).toBeNull();
  });

  const failing = (error: Error) => mockApiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return Promise.reject(error);
    if (path.endsWith('/installation')) return Promise.resolve({ data: install() });
    if (path.startsWith('/assets') || path.endsWith('/attachments')) return Promise.resolve({ data: [] });
    return Promise.resolve({ data: visit() });
  });

  it('shows the server\'s refusal in its own words', async () => {
    failing(new ApiRequestError('The line has no RADIUS account', 422));
    mount();
    const card = await steps();
    fireEvent.click(card.getByRole('button', { name: 'Turn on test internet' }));
    expect(await card.findByRole('alert')).toHaveTextContent('The line has no RADIUS account');
  });

  it('says it was not saved when the phone has no connection', async () => {
    failing(new TypeError('Failed to fetch'));
    mount();
    const card = await steps();
    fireEvent.click(card.getByRole('button', { name: 'Turn on test internet' }));
    expect(await card.findByRole('alert')).not.toHaveTextContent('Failed to fetch');
  });
});

describe('documents', () => {
  const pending = { id: 3, template_type: 'activation_contract', title: 'Service contract', status: 'pending', signer_name: null };

  it('a pending document opens for signing and the steps reload once signed', async () => {
    serve(visit(), install({ documents: [pending], blocked: { start: null, complete: 'sign first' } }));
    mount();
    const card = await steps();
    fireEvent.click(card.getByRole('button', { name: 'Open and sign' }));
    expect(screen.getByRole('dialog', { name: 'sign' })).toHaveTextContent('document 3');
    const before = mockApiFetch.mock.calls.filter(([path]) => String(path).endsWith('/installation')).length;
    fireEvent.click(screen.getByRole('button', { name: 'signed' }));
    await waitFor(() => expect(mockApiFetch.mock.calls.filter(([path]) => String(path).endsWith('/installation')).length).toBeGreaterThan(before));
  });

  it('before the job starts only the arrival document can be signed', async () => {
    const arrival = { ...pending, id: 4, template_type: 'installation_authorization', title: 'Arrival authorization' };
    serve(visit({ status: 'assigned' }), install({ documents: [arrival, pending], work_order: { status: 'assigned' } }));
    mount();
    const card = await steps();
    expect(card.getAllByRole('button', { name: 'Open and sign' })).toHaveLength(1);
    expect(card.getByText('Start the job first; the client signs this one after.')).toBeInTheDocument();
    fireEvent.click(card.getByRole('button', { name: 'Open and sign' }));
    expect(screen.getByRole('dialog', { name: 'sign' })).toHaveTextContent('document 4');
  });

  it('a signed document names who signed and offers nothing', async () => {
    serve(visit(), install({ documents: [{ ...pending, status: 'signed', signer_name: 'Ana Ruiz' }] }));
    mount();
    const card = await steps();
    expect(card.getByText('Signed by Ana Ruiz')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Open and sign' })).toBeNull();
  });

  it('without permission to take signatures it says so', async () => {
    serve(visit(), install({ documents: [pending], can: { sign: false } }));
    mount();
    const card = await steps();
    expect(card.getByText('Waiting for the signature. You are not allowed to take signatures.')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Open and sign' })).toBeNull();
  });

  it('a block that is not a pending signature shows the server\'s reason', async () => {
    serve(visit(), install({ blocked: { start: null, complete: 'Configure an activation contract template' } }));
    mount();
    expect((await steps()).getByRole('alert')).toHaveTextContent('Configure an activation contract template');
  });
});

describe('activating the service', () => {
  const done = { work_order: { status: 'completed' as const, acceptance_recorded: true }, speed_test: MEASURED };

  it('is not offered before the job is completed', async () => {
    serve(visit(), install({ speed_test: MEASURED }));
    mount();
    const card = await steps();
    expect(card.getByText('Complete the job first.')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Activate the service' })).toBeNull();
  });

  it('a technician activates without an installation charge', async () => {
    serve(visit({ status: 'completed' }), install(done));
    mount();
    const card = await steps();
    expect(card.queryByLabelText('Invoice an installation charge')).toBeNull();
    expect(card.getByText('No installation charge was agreed for this order, so none is invoiced.')).toBeInTheDocument();
    fireEvent.click(card.getByRole('button', { name: 'Activate the service' }));
    await waitFor(() => expect(writes()).toEqual([['/service-orders/10/complete', { billing: 'already_paid' }]]));
  });

  it('a technician invoices the charge the office agreed, as it is', async () => {
    serve(visit({ status: 'completed' }), install({ ...done, service_order: { installation_fee: 500 } }));
    mount();
    const card = await steps();
    expect(card.getByText('The installation charge of 500.00 before tax will be invoiced to the client.')).toBeInTheDocument();
    expect(card.queryByLabelText('Installation charge, before tax')).toBeNull();
    expect(card.queryByLabelText('Invoice an installation charge')).toBeNull();
    fireEvent.click(card.getByRole('button', { name: 'Activate the service' }));
    await waitFor(() => expect(writes()).toEqual([['/service-orders/10/complete', { billing: 'create_invoice', installation_fee: 500 }]]));
  });

  it('someone who may invoice sees the agreed charge filled in and can skip it', async () => {
    serve(visit({ status: 'completed' }), install({ ...done, service_order: { installation_fee: 500 }, can: { invoice: true } }));
    mount();
    const card = await steps();
    expect(card.getByLabelText('Invoice an installation charge')).toBeChecked();
    expect(card.getByLabelText('Installation charge, before tax')).toHaveValue(500);
    fireEvent.click(card.getByLabelText('Invoice an installation charge'));
    fireEvent.click(card.getByRole('button', { name: 'Activate the service' }));
    await waitFor(() => expect(writes()).toEqual([['/service-orders/10/complete', { billing: 'already_paid' }]]));
  });

  it('someone who may invoice can add the installation charge', async () => {
    serve(visit({ status: 'completed' }), install({ ...done, can: { invoice: true } }));
    mount();
    const card = await steps();
    fireEvent.click(card.getByLabelText('Invoice an installation charge'));
    fireEvent.click(card.getByRole('button', { name: 'Activate the service' }));
    expect(card.getByRole('alert')).toHaveTextContent('Enter the installation charge.');
    expect(writes()).toEqual([]);
    type('Installation charge, before tax', '500');
    fireEvent.click(card.getByRole('button', { name: 'Activate the service' }));
    await waitFor(() => expect(writes()).toEqual([['/service-orders/10/complete', { billing: 'create_invoice', installation_fee: 500 }]]));
  });

  it('without the permission it says the office activates', async () => {
    serve(visit({ status: 'completed' }), install({ ...done, can: { activate: false } }));
    mount();
    const card = await steps();
    expect(card.getByText('The office activates the service.')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Activate the service' })).toBeNull();
  });

  it('once activated it says so and offers nothing more', async () => {
    serve(visit({ status: 'completed' }), install({ ...done, service_order: { status: 'done' }, contract: { status: 'active' } }));
    mount();
    const card = await steps();
    expect(card.getByText('The service is active.')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'Activate the service' })).toBeNull();
  });
});
