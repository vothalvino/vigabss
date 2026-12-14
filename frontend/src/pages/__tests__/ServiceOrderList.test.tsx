// =============================================================================
// VigaBSS 5.0 — ServiceOrderList page tests (§1.2, simplified flow — migration 380)
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ServiceOrderList } from '../ServiceOrderList';

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();
const mockAuthedFetch = vi.fn();
vi.mock('@/api/client', () => ({
  authedFetch: (...args: unknown[]) => mockAuthedFetch(...args),
  api: {
    GET: (...args: unknown[]) => mockApiGet(...args),
    POST: (...args: unknown[]) => mockApiPost(...args),
    PUT: vi.fn(),
    DELETE: vi.fn(),
  },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

let mockRole = 'admin';
let mockPermissions: string[] | undefined;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, role: mockRole, permissions: mockPermissions } }),
}));

// Row shape now comes straight from the GET /service-orders LEFT JOIN handler
// (client_name/lead_name) — no separate clients lookup backs the table anymore.
const newOrder = {
  id: 10, order_number: 'SO-000010', client_id: 50, lead_id: null, plan_id: 2,
  contract_id: null, order_type: 'new_install', status: 'new', address: null, created_at: '2026-01-01',
  client_name: 'Acme Corp', lead_name: null,
};
const inProcessOrder = {
  id: 11, order_number: 'SO-000011', client_id: 51, lead_id: null, plan_id: 2,
  contract_id: 900, order_type: 'new_install', status: 'in_process', address: null, created_at: '2026-01-02',
  client_name: 'Beta LLC', lead_name: null,
};

// Inventory Phase 3 (migration 391) — Equipment modal lookups
const equipmentItem = { id: 3, name: 'ONU-X', sku: 'ONU-X-1' };
const inStockUnit = { id: 77, serial_number: 'SN-INSTOCK-1' };

function mockResponses(orders: unknown[] = [newOrder, inProcessOrder]) {
  mockApiGet.mockImplementation((path: string, opts?: { params?: { query?: Record<string, unknown> } }) => {
    if (path === '/clients') {
      return Promise.resolve({ data: { data: [] }, error: undefined });
    }
    if (path === '/leads') {
      return Promise.resolve({ data: { data: [] }, error: undefined });
    }
    if (path === '/plans') {
      return Promise.resolve({ data: { data: [{ id: 2, name: 'Basic 50Mbps', price: '399.00' }] }, error: undefined });
    }
    if (path === '/inventory/items') {
      return Promise.resolve({ data: { data: [equipmentItem] }, error: undefined });
    }
    if (path === '/cpe-management/devices') {
      const query = opts?.params?.query ?? {};
      if ('contract_id' in query) return Promise.resolve({ data: { data: [] }, error: undefined }); // nothing assigned yet
      if ('lifecycle_state' in query) return Promise.resolve({ data: { data: [inStockUnit] }, error: undefined });
      return Promise.resolve({ data: { data: [] }, error: undefined });
    }
    return Promise.resolve({
      data: { data: orders, meta: { total: orders.length, page: 1, limit: 25, totalPages: 1 } },
      error: undefined,
    });
  });
  mockApiPost.mockImplementation(() => Promise.resolve({ data: { data: {} }, error: undefined }));
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <ServiceOrderList />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('ServiceOrderList page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRole = 'admin';
    mockPermissions = undefined;
    mockResponses();
  });

  it('renders the page heading', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Service Orders')).toBeInTheDocument());
  });

  it('renders client_name from the JOINed response and translates the status for each order', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
    expect(screen.getByText('Beta LLC')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.getByText('In process')).toBeInTheDocument();
  });

  it('falls back to #id and tags a lead-sourced order when client_id is null', async () => {
    mockResponses([{
      id: 12, order_number: 'SO-000012', client_id: null, lead_id: 7, plan_id: 2,
      contract_id: null, order_type: 'new_install', status: 'new', address: null, created_at: '2026-01-03',
      client_name: null, lead_name: 'Prospect Co',
    }]);
    renderPage();
    await waitFor(() => expect(screen.getByText('Prospect Co')).toBeInTheDocument());
    expect(screen.getByText('(lead)')).toBeInTheDocument();
  });

  it('shows Start for a new order and sends an in-process new install to the canonical contract activation flow', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Start')).toBeInTheDocument());
    const activationLink = screen.getByRole('link', { name: 'Activate contract' });
    expect(activationLink).toHaveAttribute('href', '/contracts/900');
    expect(screen.queryByText('Complete')).not.toBeInTheDocument();
  });

  it('does not show a manual Link Contract action for new_install orders (auto-provisioned on Start)', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText('Start')).toBeInTheDocument());
    expect(screen.queryByText('+ Link Contract')).not.toBeInTheDocument();
  });

  it('shows the empty state when there are no orders', async () => {
    mockResponses([]);
    renderPage();
    await waitFor(() => expect(screen.getByText('No service orders yet.')).toBeInTheDocument());
  });

  it('clicking Start posts to the start endpoint and shows PPPoE credentials from the response', async () => {
    mockApiPost.mockImplementation((path: string) => {
      if (path === '/service-orders/{id}/start') {
        return Promise.resolve({
          data: {
            data: {
              id: 10, status: 'in_process', contract_id: 900,
              provisioning: { pppoe: { username: 'acme01', password: 'sekret123' } },
            },
          },
          error: undefined,
        });
      }
      return Promise.resolve({ data: { data: {} }, error: undefined });
    });

    renderPage();
    await waitFor(() => expect(screen.getByText('Start')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Start'));

    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith(
      '/service-orders/{id}/start',
      expect.objectContaining({ params: { path: { id: 10 } } }),
    ));
    await waitFor(() => expect(screen.getByText('acme01')).toBeInTheDocument());
    expect(screen.getByText('sekret123')).toBeInTheDocument();
  });

  it('surfaces a Start failure instead of failing silently', async () => {
    mockApiPost.mockImplementation((path: string) => {
      if (path === '/service-orders/{id}/start') {
        return Promise.resolve({ data: undefined, error: { error: { message: 'Service order has no plan — set a plan before starting' } } });
      }
      return Promise.resolve({ data: { data: {} }, error: undefined });
    });

    renderPage();
    await waitFor(() => expect(screen.getByText('Start')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Start'));

    await waitFor(() => expect(screen.getByText(/no plan/i)).toBeInTheDocument());
  });

  it('opens the Complete dialog, gates submit on a fee for create_invoice, and shows the invoice confirmation', async () => {
    mockResponses([{ ...inProcessOrder, order_type: 'upgrade' }]);
    mockApiPost.mockImplementation((path: string) => {
      if (path === '/service-orders/{id}/complete') {
        return Promise.resolve({
          data: { data: { id: 11, status: 'done', invoice: { id: 5, invoice_number: 'INV-000005', total: '500.00' } } },
          error: undefined,
        });
      }
      return Promise.resolve({ data: { data: {} }, error: undefined });
    });

    renderPage();
    await waitFor(() => expect(screen.getByText('Complete')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Complete'));

    const dialog = within(await screen.findByRole('dialog', { name: /Complete Service Order/i }));
    fireEvent.click(dialog.getByText('Create installation invoice'));

    const confirmBtn = dialog.getByText('Complete').closest('button') as HTMLButtonElement;
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(dialog.getByPlaceholderText('0.00'), { target: { value: '500' } });
    expect(confirmBtn).not.toBeDisabled();

    fireEvent.click(confirmBtn);

    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith(
      '/service-orders/{id}/complete',
      expect.objectContaining({
        params: { path: { id: 11 } },
        body: { billing: 'create_invoice', installation_fee: 500, description: 'Installation fee' },
      }),
    ));
    await waitFor(() => expect(screen.getByText('INV-000005')).toBeInTheDocument());
  });

  it('does not offer invoice creation without invoices.create', async () => {
    mockRole = 'custom';
    mockPermissions = ['service_orders.update'];
    mockResponses([{ ...inProcessOrder, order_type: 'upgrade' }]);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Complete' }));
    const dialog = within(await screen.findByRole('dialog', { name: /Complete Service Order/i }));
    expect(dialog.queryByLabelText('Create installation invoice')).not.toBeInTheDocument();
    expect(dialog.getByLabelText('Installation already paid')).toBeChecked();
  });

  it('does not let a service-order-only technician cancel a new install that owns a pending contract', async () => {
    mockRole = 'custom';
    mockPermissions = ['service_orders.update'];
    mockResponses([inProcessOrder]);
    renderPage();

    await waitFor(() => expect(screen.getByRole('link', { name: 'Activate contract' })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
  });

  it('keeps non-install cancellation available with service_orders.update alone', async () => {
    mockRole = 'custom';
    mockPermissions = ['service_orders.update'];
    mockResponses([{ ...inProcessOrder, order_type: 'relocation' }]);
    renderPage();

    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('asks for confirmation before cancelling and does not call the API when declined', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPage();
    await waitFor(() => expect(screen.getAllByText('Cancel').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Cancel')[0]);

    expect(confirmSpy).toHaveBeenCalled();
    expect(mockApiPost).not.toHaveBeenCalledWith('/service-orders/{id}/cancel', expect.anything());
    confirmSpy.mockRestore();
  });

  it('cancels the order when the confirmation is accepted', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    mockApiPost.mockImplementation((path: string) => {
      if (path === '/service-orders/{id}/cancel') {
        return Promise.resolve({ data: { data: { id: 10, status: 'cancelled' } }, error: undefined });
      }
      return Promise.resolve({ data: { data: {} }, error: undefined });
    });

    renderPage();
    await waitFor(() => expect(screen.getAllByText('Cancel').length).toBeGreaterThan(0));
    fireEvent.click(screen.getAllByText('Cancel')[0]);

    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith(
      '/service-orders/{id}/cancel',
      expect.objectContaining({ params: { path: { id: 10 } } }),
    ));
    confirmSpy.mockRestore();
  });

  // FE2-10: each action is shown only to someone whose request will succeed.
  describe('actions follow the permission each request needs', () => {
    const relocation = { ...newOrder, id: 12, order_type: 'relocation', client_name: 'Gamma SA' };

    it('hides + Link Contract without contracts.create (support / technician)', async () => {
      mockRole = 'custom';
      mockPermissions = ['service_orders.update'];
      mockResponses([relocation]);
      renderPage();
      await waitFor(() => expect(screen.getByText('Gamma SA')).toBeInTheDocument());
      expect(screen.queryByText('+ Link Contract')).not.toBeInTheDocument();
    });

    it('shows + Link Contract with both service_orders.update and contracts.create', async () => {
      mockRole = 'custom';
      mockPermissions = ['service_orders.update', 'contracts.create'];
      mockResponses([relocation]);
      renderPage();
      expect(await screen.findByText('+ Link Contract')).toBeInTheDocument();
    });

    it('offers no work-order create form without work_orders.create', async () => {
      mockRole = 'custom';
      mockPermissions = ['service_orders.update', 'work_orders.view'];
      mockResponses([relocation]);
      renderPage();
      await waitFor(() => expect(screen.getByText('Gamma SA')).toBeInTheDocument());
      fireEvent.click(screen.getByText('Work Orders'));
      const dialog = within(await screen.findByRole('dialog', { name: /Work Orders/i }));
      expect(dialog.queryByText(/Create Work Order/)).not.toBeInTheDocument();
    });

    it('offers no equipment install without cpe_inventory.manage', async () => {
      mockRole = 'custom';
      mockPermissions = ['service_orders.update'];
      mockResponses([inProcessOrder]);
      renderPage();
      await waitFor(() => expect(screen.getByText('Beta LLC')).toBeInTheDocument());
      fireEvent.click(screen.getByText('Equipment'));
      const dialog = within(await screen.findByRole('dialog', { name: /Equipment/i }));
      expect(dialog.queryByRole('button', { name: 'Install Equipment' })).not.toBeInTheDocument();
    });
  });

  // ---------------------------------------------------------------------
  // D — Equipment modal (Inventory Phase 3, migration 391)
  // ---------------------------------------------------------------------
  describe('Equipment modal', () => {
    it('only shows the Equipment button once a contract is linked', async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText('Acme Corp')).toBeInTheDocument());
      // newOrder (contract_id: null) has no Equipment button; inProcessOrder
      // (contract_id: 900) does.
      expect(screen.getAllByText('Equipment')).toHaveLength(1);
    });

    it('picks an in-stock serial and submits a rent install', async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText('Beta LLC')).toBeInTheDocument());
      fireEvent.click(screen.getByText('Equipment'));

      const dialog = within(await screen.findByRole('dialog', { name: /Equipment/i }));
      // Wait for the product catalog lookup to populate the <option> before
      // selecting it — setting .value to an option that doesn't exist yet is
      // silently ignored by the DOM.
      await waitFor(() => expect(dialog.getByText('ONU-X (ONU-X-1)')).toBeInTheDocument());
      fireEvent.change(dialog.getByLabelText('Product'), { target: { value: '3' } });

      await waitFor(() => expect(dialog.getByText('SN-INSTOCK-1')).toBeInTheDocument());
      fireEvent.change(dialog.getByLabelText('Serial'), { target: { value: '77' } });

      // Rent is the default ownership — submit without touching the radios.
      fireEvent.click(dialog.getByText('Install Equipment'));

      await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith(
        '/cpe-management/devices/install',
        expect.objectContaining({
          body: { contract_id: 900, service_order_id: 11, ownership: 'rented', cpe_device_id: 77 },
        }),
      ));
    });

    it('types a new serial and submits a sold install', async () => {
      renderPage();
      await waitFor(() => expect(screen.getByText('Beta LLC')).toBeInTheDocument());
      fireEvent.click(screen.getByText('Equipment'));

      const dialog = within(await screen.findByRole('dialog', { name: /Equipment/i }));
      await waitFor(() => expect(dialog.getByText('ONU-X (ONU-X-1)')).toBeInTheDocument());
      fireEvent.change(dialog.getByLabelText('Product'), { target: { value: '3' } });
      fireEvent.click(dialog.getByText('Type a new serial'));
      fireEvent.change(dialog.getByLabelText('New serial number'), { target: { value: 'SN-BOX-99' } });
      fireEvent.click(dialog.getByText('Sold (raises an invoice)'));

      fireEvent.click(dialog.getByText('Install Equipment'));

      await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith(
        '/cpe-management/devices/install',
        expect.objectContaining({
          body: { contract_id: 900, service_order_id: 11, ownership: 'sold', new_serial: 'SN-BOX-99', inventory_item_id: 3 },
        }),
      ));
    });
  });
});

describe('the installation charge agreed on an order', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRole = 'admin';
    mockPermissions = undefined;
    mockResponses([{ ...inProcessOrder, installation_fee: '500.00' }, newOrder]);
    mockAuthedFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ data: {} }) });
  });

  it('shows the amount on the row and saves a new one', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Installation charge: 500.00' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Installation charge of SO-000011' }));
    const field = dialog.getByLabelText(/Installation charge to invoice at activation/);
    expect(field).toHaveValue(500);
    fireEvent.change(field, { target: { value: '650.5' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save the charge' }));
    await waitFor(() => expect(mockAuthedFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockAuthedFetch.mock.calls[0];
    expect(url).toBe('/api/v1/service-orders/11');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body)).toEqual({ installation_fee: 650.5 });
  });

  it('an empty amount clears the charge', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Installation charge: 500.00' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Installation charge of SO-000011' }));
    fireEvent.change(dialog.getByLabelText(/Installation charge to invoice at activation/), { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save the charge' }));
    await waitFor(() => expect(mockAuthedFetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mockAuthedFetch.mock.calls[0][1].body)).toEqual({ installation_fee: 0 });
  });

  it('an order with none offers to set one; without invoices.create it is not offered', async () => {
    const first = renderPage();
    expect(await screen.findByRole('button', { name: 'Installation charge' })).toBeInTheDocument();
    first.unmount();

    mockRole = 'staff';
    mockPermissions = ['service_orders.view', 'service_orders.update'];
    renderPage();
    await screen.findByText('Beta LLC');
    expect(screen.queryByRole('button', { name: /Installation charge/ })).toBeNull();
  });

  it('the create form sends the charge for a new installation', async () => {
    renderPage();
    await screen.findByText('Beta LLC');
    fireEvent.click(screen.getByRole('button', { name: /New Order/ }));
    expect(await screen.findByLabelText(/Installation charge to invoice at activation/)).toBeInTheDocument();
  });
});
