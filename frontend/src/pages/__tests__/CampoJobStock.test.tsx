// Field mode: equipment installed on the service, materials used, pickups.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CampoJob } from '../campo/CampoJob';
import { ApiRequestError } from '@/api/apiFetch';
import type { FieldJob, JobMaterial, StockUnit } from '../campo/campoApi';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  return { apiFetch: (...a: unknown[]) => mockApiFetch(...a), ApiRequestError };
});
const camera: { supported: boolean; onCode?: (raw: string) => void; onError?: () => void } = { supported: false };
vi.mock('@/components/useCameraCode', () => ({
  useCameraCode: (opts: { onCode: (raw: string) => void; onError: () => void }) => {
    camera.onCode = opts.onCode; camera.onError = opts.onError;
    return { supported: camera.supported };
  },
}));
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 2, role: 'staff', permissions } : { id: 2, role: 'admin' } }),
}));

const visit = (over: Partial<FieldJob> = {}): FieldJob => ({
  id: 5, title: 'Fix antenna', description: null, status: 'in_progress', priority: 'medium',
  work_type: 'repair', scheduled_at: null, started_at: null, completed_at: null, address: null, latitude: null,
  longitude: null, notes: null, client_id: 9, contract_id: 30, service_order_id: 10, client_name: 'Ana Ruiz', client_phone: null,
  client_address: null, client_city: null, client_latitude: null, client_longitude: null,
  site_name: null, device_name: null, ...over,
});
const unit = (over: Partial<StockUnit> = {}): StockUnit => ({ id: 70, serial_number: 'SN-70', item_name: 'ONU G1', lifecycle_state: 'in_stock', ownership: null, ...over });

interface World { installed?: StockUnit[]; inStock?: StockUnit[]; materials?: JobMaterial[]; pickup?: StockUnit[]; fail?: Error }
function serve(job: FieldJob, world: World = {}) {
  mockApiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (init?.method === 'POST') return world.fail ? Promise.reject(world.fail) : Promise.resolve({ data: {} });
    if (path.startsWith('/cpe-management/devices?contract_id=')) return Promise.resolve({ data: world.installed ?? [] });
    if (path.startsWith('/cpe-management/devices?lifecycle_state=in_stock')) return Promise.resolve({ data: world.inStock ?? [] });
    if (path.endsWith('/materials')) return Promise.resolve({ data: world.materials ?? [] });
    if (path.endsWith('/pickup-items')) return Promise.resolve({ data: world.pickup ?? [] });
    if (path.startsWith('/assets') || path.endsWith('/attachments')) return Promise.resolve({ data: [] });
    if (path.endsWith('/installation')) return Promise.resolve({ data: { applies: false } });
    return Promise.resolve({ data: job });
  });
}
const reads = (prefix: string) => mockApiFetch.mock.calls.map(([path]) => String(path)).filter(path => path.startsWith(prefix));
const writes = () => mockApiFetch.mock.calls
  .filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
  .map(([path, init]) => [path, JSON.parse((init as RequestInit).body as string)]);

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
const region = async (name: string) => within(await screen.findByRole('region', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => { mockApiFetch.mockReset(); permissions = null; camera.supported = false; });

describe('equipment on the service', () => {
  it('lists what is installed on the contract of the visit', async () => {
    serve(visit(), { installed: [unit({ id: 61, serial_number: 'SN-61', lifecycle_state: 'assigned', ownership: 'rented' })] });
    mount();
    const card = await region('Equipment on this service');
    expect(await card.findByText('ONU G1')).toBeInTheDocument();
    expect(card.getByText('SN-61 · Rented')).toBeInTheDocument();
    expect(reads('/cpe-management/devices?contract_id=')).toEqual(['/cpe-management/devices?contract_id=30&limit=100']);
  });

  it('finds a serial in stock and installs it as rented on the contract and its order', async () => {
    serve(visit(), { inStock: [unit()] });
    mount();
    const card = await region('Equipment on this service');
    type('Serial number on the label', ' SN 70/A ');
    fireEvent.click(card.getByRole('button', { name: 'Find in stock' }));
    expect(await card.findByText('ONU G1')).toBeInTheDocument();
    expect(reads('/cpe-management/devices?lifecycle_state=in_stock')).toEqual([
      '/cpe-management/devices?lifecycle_state=in_stock&serial_number=SN%2070%2FA&limit=1',
    ]);
    expect(card.getByLabelText('Rented: it stays ours')).toBeChecked();
    fireEvent.click(card.getByRole('button', { name: 'Install on this service' }));
    await waitFor(() => expect(writes()).toEqual([
      ['/cpe-management/devices/install', { contract_id: 30, cpe_device_id: 70, ownership: 'rented', service_order_id: 10 }],
    ]));
  });

  it('installs as sold when chosen, and leaves the order out when the visit has none', async () => {
    serve(visit({ service_order_id: null }), { inStock: [unit()] });
    mount();
    const card = await region('Equipment on this service');
    type('Serial number on the label', 'SN-70');
    fireEvent.click(card.getByRole('button', { name: 'Find in stock' }));
    fireEvent.click(await card.findByLabelText('Sold: the client is invoiced for it'));
    fireEvent.click(card.getByRole('button', { name: 'Install on this service' }));
    await waitFor(() => expect(writes()).toEqual([
      ['/cpe-management/devices/install', { contract_id: 30, cpe_device_id: 70, ownership: 'sold' }],
    ]));
  });

  it('says so when nothing in stock has the serial, and installs nothing', async () => {
    serve(visit());
    mount();
    const card = await region('Equipment on this service');
    type('Serial number on the label', 'NOPE');
    fireEvent.click(card.getByRole('button', { name: 'Find in stock' }));
    expect(await card.findByRole('alert')).toHaveTextContent('Nothing in stock has the serial NOPE.');
    expect(card.queryByRole('button', { name: 'Install on this service' })).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('shows the server\'s refusal to install', async () => {
    serve(visit(), { inStock: [unit()], fail: new ApiRequestError('Unit is not in stock', 422) });
    mount();
    const card = await region('Equipment on this service');
    type('Serial number on the label', 'SN-70');
    fireEvent.click(card.getByRole('button', { name: 'Find in stock' }));
    fireEvent.click(await card.findByRole('button', { name: 'Install on this service' }));
    expect(await card.findByRole('alert')).toHaveTextContent('Unit is not in stock');
  });

  it('without cpe_inventory.manage it only lists', async () => {
    permissions = ['work_orders.view', 'cpe_devices.view'];
    serve(visit());
    mount();
    const card = await region('Equipment on this service');
    expect(card.queryByLabelText('Serial number on the label')).toBeNull();
  });

  it('a completed visit installs nothing more', async () => {
    serve(visit({ status: 'completed' }));
    mount();
    const card = await region('Equipment on this service');
    expect(card.queryByLabelText('Serial number on the label')).toBeNull();
  });

  it('is not shown without a contract, or without cpe_devices.view', async () => {
    serve(visit({ contract_id: null }));
    const first = mount();
    await screen.findByRole('heading', { name: 'Fix antenna' });
    expect(screen.queryByText('Equipment on this service')).toBeNull();
    first.unmount();
    mockApiFetch.mockClear();

    permissions = ['work_orders.view'];
    serve(visit());
    mount();
    await screen.findByRole('heading', { name: 'Fix antenna' });
    expect(screen.queryByText('Equipment on this service')).toBeNull();
    expect(reads('/cpe-management/devices')).toEqual([]);
  });
});

describe('scanning the serial with the camera', () => {
  it('offers the camera only when the browser can scan', async () => {
    serve(visit());
    mount();
    const card = await region('Equipment on this service');
    expect(card.queryByRole('button', { name: 'Scan the label with the camera' })).toBeNull();
  });

  it('a scanned code is looked up in stock like a typed one', async () => {
    camera.supported = true;
    serve(visit(), { inStock: [unit()] });
    mount();
    const card = await region('Equipment on this service');
    fireEvent.click(card.getByRole('button', { name: 'Scan the label with the camera' }));
    expect(card.getByLabelText('Camera')).toBeInTheDocument();
    act(() => { camera.onCode?.(' SN-70 '); });
    expect(await card.findByRole('button', { name: 'Install on this service' })).toBeInTheDocument();
    expect(screen.getByLabelText('Serial number on the label')).toHaveValue('SN-70');
    expect(reads('/cpe-management/devices?lifecycle_state=in_stock')).toEqual([
      '/cpe-management/devices?lifecycle_state=in_stock&serial_number=SN-70&limit=1',
    ]);
    expect(card.queryByLabelText('Camera')).toBeNull();
  });

  it('says so when the camera cannot be used', async () => {
    camera.supported = true;
    serve(visit());
    mount();
    const card = await region('Equipment on this service');
    fireEvent.click(card.getByRole('button', { name: 'Scan the label with the camera' }));
    act(() => { camera.onError?.(); });
    expect(await card.findByRole('alert')).toHaveTextContent("We couldn't use the camera.");
  });
});

describe('materials used', () => {
  it('lists them with quantity and unit', async () => {
    serve(visit(), { materials: [{ id: 1, item_name: 'Drop cable', quantity: '35.000', unit: 'm' }, { id: 2, item_name: 'Connector', quantity: '2.000', unit: null }] });
    mount();
    const card = await region('Materials used');
    expect(await card.findByText('Drop cable')).toBeInTheDocument();
    expect(card.getByText('35 m')).toBeInTheDocument();
    expect(card.getByText('2')).toBeInTheDocument();
  });

  it('adds one', async () => {
    serve(visit());
    mount();
    const card = await region('Materials used');
    fireEvent.click(card.getByRole('button', { name: 'Add a material' }));
    fireEvent.click(card.getByRole('button', { name: 'Save the material' }));
    expect(card.getByRole('alert')).toHaveTextContent('Enter the material and a quantity above zero.');
    type('Material', ' Drop cable ');
    type('Quantity', '35.5');
    type('Unit (m, pcs), optional', 'm');
    fireEvent.click(card.getByRole('button', { name: 'Save the material' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/materials', { item_name: 'Drop cable', quantity: 35.5, unit: 'm' }]]));
  });

  it('refuses a quantity of zero', async () => {
    serve(visit());
    mount();
    const card = await region('Materials used');
    fireEvent.click(card.getByRole('button', { name: 'Add a material' }));
    type('Material', 'Connector');
    type('Quantity', '0');
    fireEvent.click(card.getByRole('button', { name: 'Save the material' }));
    expect(card.getByRole('alert')).toBeInTheDocument();
    expect(writes()).toEqual([]);
  });

  it('without the permission to add it only lists; without the one to view it is not shown', async () => {
    permissions = ['work_orders.view', 'work_order_materials.view'];
    serve(visit());
    const first = mount();
    const card = await region('Materials used');
    expect(card.queryByRole('button', { name: 'Add a material' })).toBeNull();
    first.unmount();
    mockApiFetch.mockClear();

    permissions = ['work_orders.view'];
    serve(visit());
    mount();
    await screen.findByRole('heading', { name: 'Fix antenna' });
    expect(screen.queryByText('Materials used')).toBeNull();
    expect(reads('/work-orders/5/materials')).toEqual([]);
  });
});

describe('a pickup visit', () => {
  const rented = unit({ id: 61, serial_number: 'SN-61', lifecycle_state: 'assigned', ownership: 'rented' });

  it('lists the rented units and records one as back in stock', async () => {
    serve(visit({ work_type: 'pickup' }), { pickup: [rented] });
    mount();
    const card = await region('Equipment to pick up');
    fireEvent.click(await card.findByRole('button', { name: 'SN-61: back to stock' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/pickup-items', { cpe_device_id: 61, disposition: 'returned' }]]));
    // The visit may have completed itself: it is read again.
    await waitFor(() => expect(reads('/work-orders/5').filter(p => p === '/work-orders/5').length).toBeGreaterThan(1));
  });

  it('records one as faulty', async () => {
    serve(visit({ work_type: 'pickup' }), { pickup: [rented] });
    mount();
    const card = await region('Equipment to pick up');
    fireEvent.click(await card.findByRole('button', { name: 'SN-61: faulty' }));
    await waitFor(() => expect(writes()).toEqual([['/work-orders/5/pickup-items', { cpe_device_id: 61, disposition: 'rma' }]]));
  });

  it('shows no install form, and says when nothing is left', async () => {
    serve(visit({ work_type: 'pickup' }));
    mount();
    const card = await region('Equipment to pick up');
    expect(await card.findByText('There is no rented equipment left to pick up.')).toBeInTheDocument();
    expect(screen.queryByText('Equipment on this service')).toBeNull();
  });

  it('a completed pickup offers no buttons; other visits have no pickup list', async () => {
    serve(visit({ work_type: 'pickup', status: 'completed' }), { pickup: [rented] });
    const first = mount();
    const card = await region('Equipment to pick up');
    expect(await card.findByText('ONU G1')).toBeInTheDocument();
    expect(card.queryByRole('button', { name: 'SN-61: back to stock' })).toBeNull();
    first.unmount();
    mockApiFetch.mockClear();

    serve(visit());
    mount();
    await screen.findByRole('heading', { name: 'Fix antenna' });
    expect(screen.queryByText('Equipment to pick up')).toBeNull();
    expect(reads('/work-orders/5/pickup-items')).toEqual([]);
  });
});
