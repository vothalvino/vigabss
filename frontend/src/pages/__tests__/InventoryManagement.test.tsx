// =============================================================================
// VigaBSS 5.0 — InventoryManagement page tests (§14.2 — Inventory Phase 1)
// =============================================================================
// Regression coverage for two crash/silent-hide bugs fixed in this PR:
//   1. The Purchase Orders tab read item.total_amount (schema column is
//      `total`) — formatCurrency(undefined) threw a TypeError, crashing the
//      whole tab render for any org with a real PO.
//   2. The Assets tab read item.warranty_expires (schema column is
//      `warranty_expires_at`) — didn't crash, but silently always rendered
//      '—' instead of the real warranty date.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { InventoryManagement } from '../InventoryManagement';
import { ClientEquipment } from '../assets/ClientEquipment';
import { InventoryMovements } from '../inventory/InventoryMovements';
import { ApiRequestError } from '@/api/apiFetch';

const mockApiGet = vi.fn();
vi.mock('@/api/client', () => ({
  api: { GET: (...a: unknown[]) => mockApiGet(...a) },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  return { apiFetch: (...a: unknown[]) => mockApiFetch(...a), ApiRequestError };
});
// null: an administrator, who may do everything.
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));
vi.mock('@/components/ClientPicker', () => ({
  ClientPicker: ({ onChange }: { onChange: (id: number, name: string) => void }) => (
    <button type="button" onClick={() => onChange(42, 'Ana')}>pick client</button>
  ),
}));

const realPo = {
  id: 1, po_number: 'PO-2026-0001', vendor_id: 1, order_date: '2026-01-01',
  expected_date: '2026-01-15', total: '1160.00', status: 'received',
};
const realAsset = {
  id: 1, asset_tag: 'AST-001', serial_number: 'SN12345', name: 'MikroTik hAP',
  category: 'router', lifecycle_status: 'in_stock', warranty_expires_at: '2027-06-01',
};

function renderPage(page = <InventoryManagement />, path = '/inventory-management') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        {page}
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

const outAsset = {
  ...realAsset, id: 2, name: 'LiteBeam', asset_tag: 'AST-002', serial_number: 'SN2', lifecycle_status: 'assigned',
  held_by_client_id: 42, held_by_client_name: 'Ana', held_by_device_id: 7, held_by_device_name: 'Core switch', held_since: '2026-05-02T00:00:00Z',
};
const openRma = { id: 9, rma_number: 'RMA-1', asset_id: 1, reason: 'defective', status: 'open', created_at: '2026-07-01T00:00:00Z' };
let rmaRows = [openRma];

/** The body of the one write call made to `path`. */
function sent(path: string, method = 'POST') {
  const call = mockApiFetch.mock.calls.find(([p, init]) => p === path && (init as RequestInit | undefined)?.method === method);
  expect(call, `${method} ${path}`).toBeTruthy();
  const body = (call![1] as RequestInit).body;
  return body === undefined ? undefined : JSON.parse(body as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  permissions = null;
  rmaRows = [openRma];
  mockApiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (path === '/assets/scan') {
      return JSON.parse(init!.body as string).barcode === 'AST-001'
        ? Promise.resolve({ data: realAsset })
        : Promise.reject(new ApiRequestError('No asset found with that barcode', 404));
    }
    if (path === '/assets/1/barcode') return Promise.resolve({ data: { barcode_payload: 'AST-00000001', format: 'qr', svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' } });
    if (init?.method && init.method !== 'GET') return Promise.resolve({ data: {} });
    if (path.startsWith('/assets?held_by_client_id=42')) return Promise.resolve({ data: [outAsset], meta: { total: 1, page: 1, limit: 100 } });
    if (path.startsWith('/assets?held_by_client_id=')) return Promise.resolve({ data: [], meta: { total: 0, page: 1, limit: 100 } });
    if (path.startsWith('/inventory/items?')) return Promise.resolve({ data: [{ id: 30, name: 'LiteBeam 5AC', sku: 'LBE-5AC', category: 'antenna', manufacturer: 'Ubiquiti', model: 'LBE-5AC-Gen2' }] });
    if (path.includes('inventory_item_id=30')) return Promise.resolve({ data: [{ ...outAsset, inventory_item_id: 30, inventory_item_name: 'LiteBeam 5AC' }], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } });
    if (path.startsWith('/assets?')) return Promise.resolve({ data: [realAsset, outAsset], meta: { total: 2, page: 1, limit: 25, totalPages: 1 } });
    if (path.startsWith('/rma-requests?')) return Promise.resolve({ data: rmaRows, meta: { total: rmaRows.length, page: 1, limit: 25 } });
    if (path === '/assets/1/assignments') return Promise.resolve({ data: [{ id: 5, client_name: 'Ana', device_name: null, port_name: null, assigned_at: '2026-05-01T00:00:00Z', returned_at: '2026-06-01T18:30:05Z', notes: null }] });
    if (path === '/assets/1/rma') return Promise.resolve({ data: [openRma] });
    if (path === '/assets/1') return Promise.resolve({ data: realAsset });
    if (path.startsWith('/devices')) return Promise.resolve({ data: [{ id: 7, name: 'Core switch' }], meta: { total: 1, page: 1, limit: 200 } });
    return Promise.resolve({ data: [] });
  });
  mockApiGet.mockImplementation((path: string) => {
    if (path === '/purchase-orders')
      return Promise.resolve({ data: { data: [realPo], meta: { total: 1, page: 1, limit: 25 } }, error: undefined });
    if (path === '/assets')
      return Promise.resolve({ data: { data: [realAsset], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } }, error: undefined });
    return Promise.resolve({ data: { data: [], meta: { total: 0, page: 1, limit: 25 } }, error: undefined });
  });
});

// =============================================================================
// Movements tab (Inventory Phase 2, §14.2) — the ledger has always been
// write-only; this is the first UI that can ever read it back.
// =============================================================================
const movementRow = {
  id: 900, stock_id: 55, transaction_type: 'sell_to_client', quantity: 2,
  unit_price: '500.00', reference: 'INV-000005', performed_by: 1,
  created_at: '2026-07-01T12:00:00Z', item_name: 'MikroTik hAP', item_sku: 'RB-1',
  warehouse_name: 'Main Warehouse',
};

// The ledger is a tab of the Inventory page now.
describe('stock movements', () => {
  beforeEach(() => {
    mockApiGet.mockImplementation((path: string) => {
      if (path === '/inventory/transactions')
        return Promise.resolve({ data: { data: [movementRow], meta: { total: 1, limit: 25, offset: 0 } }, error: undefined });
      if (path === '/inventory/items')
        return Promise.resolve({ data: { data: [{ id: 7, name: 'MikroTik hAP', sku: 'RB-1' }], meta: { total: 1, page: 1, limit: 500 } }, error: undefined });
      return Promise.resolve({ data: { data: [], meta: { total: 0, page: 1, limit: 25 } }, error: undefined });
    });
  });

  it('renders ledger rows enriched with item/warehouse names', async () => {
    renderPage(<InventoryMovements />);

    // 'INV-000005' (the reference) only ever comes from the loaded ledger
    // row — unlike 'sell_to_client', it can't false-positive-match the
    // static transaction-type filter's <option> list.
    await waitFor(() => expect(screen.getByText('INV-000005')).toBeInTheDocument());
    expect(screen.getByText('MikroTik hAP')).toBeInTheDocument();
    expect(screen.getByText('(RB-1)')).toBeInTheDocument();
    expect(screen.getByText('Main Warehouse')).toBeInTheDocument();
  });

  it('re-queries with the item filter applied', async () => {
    renderPage(<InventoryMovements />);
    await waitFor(() => expect(screen.getByText('INV-000005')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('Item'), { target: { value: '7' } });

    await waitFor(() => expect(mockApiGet).toHaveBeenCalledWith(
      '/inventory/transactions',
      expect.objectContaining({ params: { query: expect.objectContaining({ item_id: 7 }) } }),
    ));
  });
});

describe('InventoryManagement page — only its own two tabs', () => {
  it('opens on Assets and does not repeat Stock, its movements, Vendors or Purchase Orders', () => {
    renderPage();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Assets', 'Returns']);
    expect(screen.getByRole('tab', { name: 'Assets' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Assets tab', () => {
  async function loaded() {
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik hAP')).toBeInTheDocument());
  }
  const row = (name: string) => within(screen.getByText(name).closest('tr') as HTMLElement);

  it('lists assets with their real warranty date and a readable status', async () => {
    await loaded();
    expect(row('MikroTik hAP').getByText('2027-06-01')).toBeInTheDocument();
    expect(row('MikroTik hAP').getByText('In stock')).toBeInTheDocument();
    expect(row('LiteBeam').getByText('Assigned')).toBeInTheDocument();
  });

  it('offers each asset only the steps its status allows', async () => {
    await loaded();
    const stock = row('MikroTik hAP');
    expect(stock.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
    expect(stock.queryByRole('button', { name: 'Unassign' })).toBeNull();
    const out = row('LiteBeam');
    expect(out.queryByRole('button', { name: 'Assign' })).toBeNull();
    expect(out.getByRole('button', { name: 'Unassign' })).toBeInTheDocument();
    expect(out.getByRole('button', { name: 'Swap' })).toBeInTheDocument();
  });

  it('adds an asset, sending only what was filled in', async () => {
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Add asset' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give the asset a name.');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' hEX ' } });
    fireEvent.change(within(screen.getByLabelText('Name').closest('form')!).getByLabelText('Category'), { target: { value: 'router' } });
    fireEvent.change(screen.getByLabelText('Purchase cost'), { target: { value: '1200.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('/assets')).toEqual({ name: 'hEX', category: 'router', purchase_cost: 1200.5 }));
    await waitFor(() => expect(screen.queryByLabelText('Name')).toBeNull());
  });

  it('clears a field on the server when it is emptied while editing', async () => {
    await loaded();
    fireEvent.click(row('MikroTik hAP').getByRole('button', { name: /Details/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Serial number'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('/assets/1', 'PUT')).toMatchObject({ name: 'MikroTik hAP', serial_number: null, warranty_expires_at: '2027-06-01' }));
  });

  it('assigns to a client or a device, and asks for one of them', async () => {
    await loaded();
    fireEvent.click(row('MikroTik hAP').getByRole('button', { name: 'Assign' }));
    const dialogAssign = () => screen.getAllByRole('button', { name: 'Assign' }).find(b => b.closest('form'))!;
    fireEvent.click(dialogAssign());
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a client, a device, or both.');
    fireEvent.click(screen.getByRole('button', { name: 'pick client' }));
    // The device is found by typing, on the server, not picked from a first page.
    const search = screen.getByLabelText('Network device');
    fireEvent.focus(search);
    fireEvent.change(search, { target: { value: 'core' } });
    fireEvent.click(await screen.findByRole('option', { name: /Core switch/ }));
    expect(mockApiFetch).toHaveBeenCalledWith('/devices?search=core&limit=20');
    fireEvent.click(dialogAssign());
    await waitFor(() => expect(sent('/assets/1/assign')).toEqual({ client_id: 42, device_id: 7 }));
  });

  it('takes an asset back, moves it, and disposes of it', async () => {
    await loaded();
    fireEvent.click(row('LiteBeam').getByRole('button', { name: 'Unassign' }));
    expect(screen.getByText('Take LiteBeam back into stock?')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unassign' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/assets/2/unassign', expect.objectContaining({ method: 'POST' })));

    await waitFor(() => expect(screen.queryByText('Take LiteBeam back into stock?')).toBeNull());
    fireEvent.click(row('LiteBeam').getByRole('button', { name: 'Swap' }));
    fireEvent.click(screen.getByRole('button', { name: 'pick client' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Swap' }).find(b => b.closest('form'))!);
    await waitFor(() => expect(sent('/assets/2/swap')).toEqual({ client_id: 42 }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'pick client' })).toBeNull());
    fireEvent.click(row('LiteBeam').getByRole('button', { name: 'Dispose' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'lost' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Dispose' }).find(b => b.closest('form'))!);
    await waitFor(() => expect(sent('/assets/2/dispose')).toEqual({ disposal_reason: 'lost' }));
  });

  it('shows who held an asset and its returns, and opens a return from there', async () => {
    await loaded();
    fireEvent.click(row('MikroTik hAP').getByRole('button', { name: /Details/ }));
    expect(await screen.findByText('Ana')).toBeInTheDocument();
    // Moments show their time to the second, in the local zone (Mexico City in tests).
    expect(screen.getByText(/1 jun 2026, 12:30:05/)).toBeInTheDocument();
    expect(await screen.findByText('RMA-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open a return' }));
    fireEvent.change(screen.getByLabelText('RMA Number'), { target: { value: 'V-77' } });
    fireEvent.change(screen.getByLabelText('What is wrong'), { target: { value: 'No power' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open a return' }));
    await waitFor(() => expect(sent('/rma-requests')).toEqual({ rma_number: 'V-77', reason: 'defective', description: 'No power', asset_id: 1 }));
  });

  it('shows the server\'s refusal in the form and keeps it open', async () => {
    mockApiFetch.mockImplementation((_path: string, init?: RequestInit) => {
      if (init?.method === 'POST') return Promise.reject(new Error('Asset tag already in use'));
      return Promise.resolve({ data: [realAsset], meta: { total: 1, page: 1, limit: 25 } });
    });
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Add asset' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'hEX' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Asset tag already in use');
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
  });

  it('hides what the signed-in person may not do', async () => {
    permissions = ['assets.view', 'rma.view'];
    await loaded();
    expect(screen.queryByRole('button', { name: 'Add asset' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Assign' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dispose' })).toBeNull();
    fireEvent.click(row('MikroTik hAP').getByRole('button', { name: /Details/ }));
    await screen.findByText('Ana');
    for (const name of ['Edit', 'Delete', 'Open a return']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('Assets tab: the inventory item an asset is one of', () => {
  async function loaded(path?: string) {
    renderPage(undefined, path);
    await waitFor(() => expect(screen.getByText('LiteBeam')).toBeInTheDocument());
  }
  const row = (name: string) => within(screen.getByText(name).closest('tr') as HTMLElement);

  it('picks an item by name, fills the empty maker, model and category, and sends its id', async () => {
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Add asset' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Roof antenna' } });
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'Mine' } });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Inventory item' }), { target: { value: 'lite' } });
    fireEvent.click(await screen.findByRole('button', { name: 'LiteBeam 5AC · LBE-5AC' }));
    expect(mockApiFetch.mock.calls.some(([p]) => p === '/inventory/items?limit=10&search=lite')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('/assets')).toEqual({
      name: 'Roof antenna', category: 'antenna', manufacturer: 'Ubiquiti', model: 'Mine', inventory_item_id: 30,
    }));
  });

  it('clears the item on the server when it is removed while editing', async () => {
    await loaded('/inventory-management?item=30');
    fireEvent.click(row('LiteBeam').getByRole('button', { name: /Details/ }));
    const link = await screen.findByRole('link', { name: 'LiteBeam 5AC' });
    expect(link.getAttribute('href')).toBe('/inventory?item=30');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent('/assets/2', 'PUT')).toMatchObject({ inventory_item_id: null }));
  });

  it('opened from Inventory, lists only that item\'s assets and can show all again', async () => {
    await loaded('/inventory-management?item=30');
    expect(screen.getByText('Showing only the assets of: LiteBeam 5AC')).toBeInTheDocument();
    expect(screen.queryByText('MikroTik hAP')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
    await waitFor(() => expect(screen.getByText('MikroTik hAP')).toBeInTheDocument());
  });

  it('shows the item as plain text, and no picker, to someone who may not open Inventory', async () => {
    permissions = ['assets.view', 'assets.create', 'assets.update'];
    await loaded('/inventory-management?item=30');
    fireEvent.click(row('LiteBeam').getByRole('button', { name: /Details/ }));
    expect(await screen.findByText('LiteBeam 5AC')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'LiteBeam 5AC' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(screen.queryByRole('searchbox', { name: 'Inventory item' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull();
  });
});

describe('Assets tab: finding an asset', () => {
  async function loaded() {
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik hAP')).toBeInTheDocument());
  }
  const listCalls = () => mockApiFetch.mock.calls.map(([p]) => p as string).filter(p => p.startsWith('/assets?'));

  it('searches on the server after a pause, with the category and status chosen', async () => {
    await loaded();
    expect(listCalls()[0]).toBe('/assets?page=1&limit=25&order_by=id&order=DESC');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' hap & co ' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'router' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'in_stock' } });
    await waitFor(() => expect(listCalls()).toContain(
      '/assets?page=1&limit=25&order_by=id&order=DESC&search=hap%20%26%20co&category=router&lifecycle_status=in_stock',
    ));
  });

  it('says that nothing matches, not that there are no assets', async () => {
    mockApiFetch.mockImplementation((path: string) => Promise.resolve(
      path.includes('search=') ? { data: [], meta: { total: 0, page: 1, limit: 25 } } : { data: [realAsset], meta: { total: 1, page: 1, limit: 25 } },
    ));
    await loaded();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzz' } });
    expect(await screen.findByText('No assets match.')).toBeInTheDocument();
  });

  it('opens the asset a scanned code belongs to', async () => {
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Scan to find' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Scan or type a code.');
    // A handheld scanner types the code and presses Enter: the form is submitted.
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: ' AST-001 ' } });
    fireEvent.submit(screen.getByLabelText('Code').closest('form')!);
    expect(await screen.findByText('Assignment history')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/assets/scan', expect.objectContaining({ method: 'POST', body: JSON.stringify({ barcode: 'AST-001' }) }));
  });

  it('says so when no asset has the code', async () => {
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Scan to find' }));
    fireEvent.change(screen.getByLabelText('Code'), { target: { value: 'NOPE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No asset has the code NOPE.');
    expect(screen.getByLabelText('Code')).toBeInTheDocument();
  });

  it('shows a label with the code and prints it', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    await loaded();
    fireEvent.click(within(screen.getByText('MikroTik hAP').closest('tr') as HTMLElement).getByRole('button', { name: /Details/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Print label' }));
    const qr = await screen.findByRole('img', { name: 'AST-00000001' });
    expect(qr.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(screen.getByText('AST-00000001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledTimes(1);
    print.mockRestore();
  });

  it('hides Scan to find without the permission', async () => {
    permissions = ['assets.view'];
    await loaded();
    expect(screen.queryByRole('button', { name: 'Scan to find' })).toBeNull();
  });
});

describe('who holds an asset', () => {
  it('the list names the holder and links to the client', async () => {
    renderPage();
    const link = await screen.findByRole('link', { name: 'Ana · Core switch' });
    expect(link).toHaveAttribute('href', '/clients/42');
    expect(within(screen.getByText('MikroTik hAP').closest('tr') as HTMLElement).queryByRole('link')).toBeNull();
  });

  it('the client page lists the equipment the client holds and takes it back', async () => {
    renderPage(<ClientEquipment clientId={42} />);
    expect(await screen.findByText('LiteBeam')).toBeInTheDocument();
    expect(screen.getByText('2026-05-02')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/assets?held_by_client_id=42&limit=100');
    fireEvent.click(screen.getByRole('button', { name: 'Unassign: LiteBeam' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Unassign' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/assets/2/unassign', { method: 'POST' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('says so when the client holds nothing', async () => {
    renderPage(<ClientEquipment clientId={9} />);
    expect(await screen.findByText('This client holds no equipment.')).toBeInTheDocument();
  });

  it('shows the list without Unassign to someone who may only look, and nothing without access to assets', async () => {
    permissions = ['assets.view'];
    const first = renderPage(<ClientEquipment clientId={42} />);
    expect(await screen.findByText('LiteBeam')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Unassign/ })).toBeNull();
    first.unmount();
    permissions = ['clients.view'];
    mockApiFetch.mockClear();
    const { container } = renderPage(<ClientEquipment clientId={42} />);
    expect(container).toBeEmptyDOMElement();
    expect(mockApiFetch).not.toHaveBeenCalled();
  });
});

describe('Returns tab', () => {
  async function loaded() {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Returns' }));
    await waitFor(() => expect(screen.getByText('RMA-1')).toBeInTheDocument());
  }

  it('names the asset and offers Ship on an open return', async () => {
    await loaded();
    await waitFor(() => expect(screen.getByText('MikroTik hAP')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Mark received' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mark shipped' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Mark shipped' }));
    await waitFor(() => expect(sent('/rma-requests/9/ship')).toEqual({}));
  });

  it('offers Receive once shipped, and nothing once closed', async () => {
    rmaRows = [{ ...openRma, status: 'shipped' }, { ...openRma, id: 10, rma_number: 'RMA-2', status: 'closed' }];
    await loaded();
    expect(screen.queryByRole('button', { name: 'Mark shipped' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Close' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Mark received' }));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Mark received' }));
    await waitFor(() => expect(sent('/rma-requests/9/receive')).toEqual({}));
  });

  it('closes a return as resolved or denied', async () => {
    await loaded();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText('The asset goes back into stock.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Outcome'), { target: { value: 'denied' } });
    expect(screen.getByText('The asset keeps its current status.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).find(b => b.closest('form'))!);
    await waitFor(() => expect(sent('/rma-requests/9/close')).toEqual({ status: 'denied' }));
  });
});
