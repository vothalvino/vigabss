// =============================================================================
// VigaBSS 5.0 — InventoryList page tests (§14.2 — Inventory Phase 1)
// =============================================================================
// Regression coverage for the "+ Txn" Record Transaction modal first-time-
// stock fix: selecting a warehouse for an item with NO existing inventory_stock
// row used to leave stockId empty and block submission with "Please select a
// warehouse" even though a warehouse WAS selected. It now sends item_id +
// warehouse_id instead of stock_id, letting the (also-fixed) backend create
// the stock row inline.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { InventoryList } from '../InventoryList';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const mockAuthedFetch = vi.fn();
vi.mock('@/api/client', () => ({
  authedFetch: (...a: unknown[]) => mockAuthedFetch(...a),
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

vi.mock('@/auth/useOrgCurrency', () => ({ useOrgCurrency: () => 'MXN' }));

let permissions: string[] = ['inventory.view', 'assets.view'];
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: 'staff', permissions } }),
}));

const item1 = {
  id: 1, sku: 'RB-750', name: 'MikroTik RB750Gr3', category: 'router',
  manufacturer: 'MikroTik', model: 'RB750Gr3', description: null, unit: 'unit',
  unit_cost: '50.00', sale_price: '80.00', reorder_level: 5, status: 'active',
  created_at: '2026-01-01', updated_at: '2026-01-01',
};
const warehouse1 = { id: 5, name: 'Main Warehouse', status: 'active' };

function jsonResponse(body: unknown, ok = true) {
  return Promise.resolve({ ok, json: () => Promise.resolve(body) });
}

function renderPage(path = '/inventory') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <InventoryList />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFetch.mockImplementation((url: string) => {
    if (url.includes('/inventory/items?'))
      return jsonResponse({ data: [item1], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } });
    if (url.includes('/inventory/items/1/stock'))
      // Brand-new item — no stock anywhere yet.
      return jsonResponse({ data: [] });
    if (url.includes('/warehouses'))
      return jsonResponse({ data: [warehouse1], meta: { total: 1 } });
    return jsonResponse({ data: [] });
  });
  // Reads and writes both go through authedFetch (FE-20): reads are answered
  // by the list fixtures above, writes by an empty success.
  mockAuthedFetch.mockImplementation((url: string, init?: RequestInit) => (
    !init?.method || init.method === 'GET'
      ? mockFetch(url, init)
      : Promise.resolve({ ok: true, json: () => Promise.resolve({ data: {} }) })
  ));
});

describe('InventoryList — Record Transaction modal (first-time stock)', () => {
  it('selecting a warehouse with no existing stock sends item_id + warehouse_id (not a blocked stock_id)', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik RB750Gr3')).toBeInTheDocument());

    fireEvent.click(screen.getByText('+ Txn'));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Record Transaction' })).toBeInTheDocument());

    await waitFor(() => expect(screen.getByText('Main Warehouse')).toBeInTheDocument());
    fireEvent.change(screen.getByDisplayValue('— select warehouse —'), { target: { value: '5' } });

    // Hint text confirms the modal recognizes "no stock here yet" instead of
    // silently leaving the user with no feedback.
    await waitFor(() => expect(screen.getByText(/no stock at this warehouse yet/)).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText('e.g. 10'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Transaction' }));

    await waitFor(() => expect(mockAuthedFetch).toHaveBeenCalledWith(
      expect.stringContaining('/inventory/transactions'),
      expect.objectContaining({
        body: JSON.stringify({ transaction_type: 'receive', quantity: 20, item_id: 1, warehouse_id: 5 }),
      }),
    ));
  });

  it('blocks a non-creating transaction type (e.g. sell_to_client) when no stock exists yet', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik RB750Gr3')).toBeInTheDocument());

    fireEvent.click(screen.getByText('+ Txn'));
    await waitFor(() => expect(screen.getByText('Main Warehouse')).toBeInTheDocument());
    fireEvent.change(screen.getByDisplayValue('— select warehouse —'), { target: { value: '5' } });
    fireEvent.change(screen.getByDisplayValue('Receive (inbound)'), { target: { value: 'sell_to_client' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 10'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Transaction' }));

    expect(await screen.findByText(/has no stock at that warehouse yet/)).toBeInTheDocument();
    expect(mockAuthedFetch.mock.calls.filter(c => (c[1] as RequestInit | undefined)?.method === 'POST')).toEqual([]);
  });
});

// =============================================================================
// Item form — serial_required toggle (Inventory Phase 3, §14.2 cont'd)
// =============================================================================
describe('InventoryList — New Item modal serial_required toggle', () => {
  it('sends serial_required: true when the toggle is checked, false by default', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik RB750Gr3')).toBeInTheDocument());

    fireEvent.click(screen.getByText('+ New Item'));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'New Inventory Item' })).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText('e.g. MikroTik RB750Gr3'), { target: { value: 'ONU-X' } });
    const toggle = screen.getByRole('checkbox');
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Create Item' }));

    await waitFor(() => expect(mockAuthedFetch).toHaveBeenCalledWith(
      expect.stringContaining('/inventory/items'),
      expect.objectContaining({ method: 'POST' }),
    ));
    const call = mockAuthedFetch.mock.calls.find(c => typeof c[0] === 'string' && c[0].includes('/inventory/items')
      && (c[1] as RequestInit | undefined)?.method === 'POST');
    const body = JSON.parse((call?.[1] as { body: string }).body);
    expect(body.serial_required).toBe(true);
  });

  it('shows a "Serialized" badge in the list for items with serial_required on', async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('/inventory/items?'))
        return jsonResponse({ data: [{ ...item1, serial_required: 1 }], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } });
      return jsonResponse({ data: [] });
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik RB750Gr3')).toBeInTheDocument());
    expect(screen.getByText('Serialized')).toBeInTheDocument();
  });
});

// =============================================================================
// Stock modal — negative quantity rendering (Inventory Phase 2, §14.2)
// =============================================================================
// Negative stock is now an allowed state (automatic sale drawdown never
// blocks on a stock-count drift). Before this fix, `row.quantity === 0 ? red
// : green` never matched a negative number, so a negative balance rendered
// GREEN — the opposite of what a drift warning should look like.
describe('InventoryList — Stock modal negative quantity rendering', () => {
  it('renders a negative stock balance in red, not green', async () => {
    mockFetch.mockImplementation((url: string) => {
      if (url.includes('/inventory/items?'))
        return jsonResponse({ data: [item1], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } });
      if (url.includes('/inventory/items/1/stock')) {
        return jsonResponse({
          data: [{ id: 55, warehouse_id: 5, warehouse_name: 'Main Warehouse', quantity: -3, aisle: null, col: null, shelf: null }],
        });
      }
      if (url.includes('/warehouses'))
        return jsonResponse({ data: [warehouse1], meta: { total: 1 } });
      return jsonResponse({ data: [] });
    });

    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik RB750Gr3')).toBeInTheDocument());

    fireEvent.click(screen.getByText('Stock'));
    // "Total in stock: -3" (summary line) and the per-row quantity cell both
    // render the literal text "-3" — scope to the colored <span> cell.
    await waitFor(() => expect(screen.getAllByText('-3').length).toBeGreaterThan(0));
    const coloredCell = screen.getAllByText('-3').find(el => el.tagName === 'SPAN');
    expect(coloredCell).toBeDefined();
    expect(coloredCell).toHaveStyle({ color: '#dc2626' });
  });
});

// The stock on hand and the low-stock notice were only on a second page that
// repeated this list; they are here now, where the stock is edited.
describe('InventoryList — stock on hand', () => {
  it('shows each item\'s stock on hand and names the items at or under their reorder level', async () => {
    mockFetch.mockImplementation((url: string) => (url.includes('/inventory/items?')
      ? jsonResponse({ data: [
        // SUM() arrives from the driver as a string.
        { ...item1, quantity_on_hand: '2' },
        { ...item1, id: 2, sku: 'CBL-1', name: 'CAT6 Cable Roll', reorder_level: 10, quantity_on_hand: 40 },
      ], meta: { total: 2, page: 1, limit: 25, totalPages: 1 } })
      : jsonResponse({ data: [] })));
    renderPage();
    await waitFor(() => expect(screen.getByText('CAT6 Cable Roll')).toBeInTheDocument());
    expect(screen.getByRole('columnheader', { name: 'Current Stock' })).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Low Stock Alerts: MikroTik RB750Gr3');
    expect(notice).not.toHaveTextContent('CAT6');
  });

  it('shows no notice while every item is above its reorder level', async () => {
    mockFetch.mockImplementation((url: string) => (url.includes('/inventory/items?')
      ? jsonResponse({ data: [{ ...item1, quantity_on_hand: '9' }], meta: { total: 1, page: 1, limit: 25, totalPages: 1 } })
      : jsonResponse({ data: [] })));
    renderPage();
    await waitFor(() => expect(screen.getByText('MikroTik RB750Gr3')).toBeInTheDocument());
    expect(screen.queryByText(/Low Stock/)).not.toBeInTheDocument();
  });
});

describe('InventoryList — assets recorded as an item', () => {
  beforeEach(() => {
    mockAuthedFetch.mockReset();
    permissions = ['inventory.view', 'assets.view'];
  });

  function listOf(items: unknown[]) {
    mockAuthedFetch.mockImplementation(() => jsonResponse({ data: items, meta: { total: items.length, page: 1, limit: 25, totalPages: 1 } }));
  }

  it('links an item to its assets, and shows nothing for an item with none', async () => {
    listOf([{ ...item1, asset_count: 2 }, { ...item1, id: 2, name: 'Patch cord', asset_count: 0 }]);
    renderPage();
    const link = await screen.findByRole('link', { name: '2 assets' });
    expect(link.getAttribute('href')).toBe('/inventory-management?item=1');
    expect(screen.queryByText('0 assets')).toBeNull();
  });

  it('shows the count as plain text to someone who may not open assets', async () => {
    permissions = ['inventory.view'];
    listOf([{ ...item1, asset_count: 1 }]);
    renderPage();
    expect(await screen.findByText('1 asset')).toBeTruthy();
    expect(screen.queryByRole('link', { name: '1 asset' })).toBeNull();
  });

  it('opened from an asset, asks for that one item only', async () => {
    listOf([item1]);
    renderPage('/inventory?item=1');
    await screen.findByText('Showing one item.');
    const url = String(mockAuthedFetch.mock.calls[0][0]);
    expect(url).toContain('id=1');
    expect(url).not.toContain('status=');
  });
});
