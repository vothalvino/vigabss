// =============================================================================
// Field mode — scan equipment, hand it out, take it back, and a visit's photos
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { CampoEquipment } from '../campo/CampoEquipment';
import { ClientEquipmentCard, JobPhotos } from '../campo/CampoJobExtras';
import type { FieldAsset, FieldJob } from '../campo/campoApi';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => {
  class ApiRequestError extends Error {
    constructor(message: string, readonly status: number) { super(message); }
  }
  return { apiFetch: (...a: unknown[]) => mockApiFetch(...a), apiUrl: (path: string) => `/api/v1${path}`, ApiRequestError };
});
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 1, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));
vi.mock('@/components/ClientPicker', () => ({
  ClientPicker: ({ onChange }: { onChange: (id: number, name: string) => void }) => (
    <button type="button" onClick={() => onChange(42, 'Luis Mora')}>pick client</button>
  ),
}));

const asset = (over: Partial<FieldAsset> = {}): FieldAsset => ({
  id: 7, name: 'ONU Huawei', asset_tag: 'ONU-007', serial_number: 'HW123', category: 'onu', lifecycle_status: 'in_stock',
  held_by_client_id: null, held_by_client_name: null, held_by_device_name: null, held_since: null, ...over,
});
const visit = { id: 5, title: 'Install fibre', client_id: 9, client_name: 'Ana Ruiz' } as FieldJob;
const calls = (method: string) => mockApiFetch.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === method);

function renderWith(ui: React.ReactNode, path = '/campo/equipo') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={qc}>
        <Routes><Route path="*" element={ui} /></Routes>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

/** Answer /assets/scan with `found`, the visit by id, and accept every other write. */
function serve(found: FieldAsset | null) {
  mockApiFetch.mockImplementation(async (path: string) => {
    if (path === '/assets/scan') {
      if (found) return { data: found };
      const { ApiRequestError } = await import('@/api/apiFetch');
      throw new ApiRequestError('No asset found with that barcode', 404);
    }
    if (path === '/work-orders/5') return { data: visit };
    return { data: {} };
  });
}
const find = async (code: string) => {
  fireEvent.change(screen.getByLabelText('Code on the label'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Find' }));
};

beforeEach(() => { mockApiFetch.mockReset(); permissions = null; });

describe('Scan equipment', () => {
  it('shows what the code belongs to and that nobody holds it', async () => {
    serve(asset());
    renderWith(<CampoEquipment />);
    await find(' HW123 ');
    expect(await screen.findByRole('heading', { name: 'ONU Huawei' })).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/assets/scan', { method: 'POST', body: JSON.stringify({ barcode: 'HW123' }) });
    expect(screen.getByText('Nobody: it is in stock')).toBeInTheDocument();
    expect(screen.getByText('HW123')).toBeInTheDocument();
  });

  it('says so when no equipment has the code', async () => {
    serve(null);
    renderWith(<CampoEquipment />);
    await find('NOPE');
    expect(await screen.findByRole('alert')).toHaveTextContent('No equipment has the code NOPE.');
  });

  it('asks for a client, then assigns the equipment to them', async () => {
    serve(asset());
    renderWith(<CampoEquipment />);
    await find('HW123');
    expect(await screen.findByRole('button', { name: 'Choose a client' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'pick client' }));
    fireEvent.click(screen.getByRole('button', { name: 'Assign to Luis Mora' }));
    expect(await screen.findByRole('status')).toHaveTextContent('ONU Huawei is now with Luis Mora.');
    expect(mockApiFetch).toHaveBeenCalledWith('/assets/7/assign', { method: 'POST', body: JSON.stringify({ client_id: 42 }) });
  });

  it('from a visit, offers that visit\'s client in one tap and notes the work order', async () => {
    serve(asset());
    renderWith(<CampoEquipment />, '/campo/equipo?trabajo=5');
    expect(await screen.findByText('For Ana Ruiz')).toBeInTheDocument();
    await find('HW123');
    fireEvent.click(await screen.findByRole('button', { name: 'Assign to Ana Ruiz' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/assets/7/assign', {
      method: 'POST', body: JSON.stringify({ client_id: 9, notes: 'Work order 5' }),
    }));
    expect(screen.queryByRole('button', { name: 'pick client' })).not.toBeInTheDocument();
  });

  it('moves equipment that someone else holds in one step', async () => {
    serve(asset({ lifecycle_status: 'assigned', held_by_client_id: 3, held_by_client_name: 'Otro Cliente' }));
    renderWith(<CampoEquipment />, '/campo/equipo?trabajo=5');
    await find('HW123');
    expect(await screen.findByText('Otro Cliente')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Assign to Ana Ruiz' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/assets/7/swap', expect.objectContaining({ method: 'POST' })));
  });

  it('does not offer to assign what the client already has', async () => {
    serve(asset({ lifecycle_status: 'assigned', held_by_client_id: 9, held_by_client_name: 'Ana Ruiz' }));
    renderWith(<CampoEquipment />, '/campo/equipo?trabajo=5');
    await find('HW123');
    expect(await screen.findByText('Ana Ruiz already has it.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Assign to Ana Ruiz' })).not.toBeInTheDocument();
  });

  it('takes equipment back only after a second tap', async () => {
    serve(asset({ lifecycle_status: 'assigned', held_by_client_id: 3, held_by_client_name: 'Otro Cliente' }));
    renderWith(<CampoEquipment />);
    await find('HW123');
    fireEvent.click(await screen.findByRole('button', { name: 'Take back' }));
    expect(calls('POST').some(([path]) => String(path).endsWith('/unassign'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, take it back' }));
    expect(await screen.findByRole('status')).toHaveTextContent('ONU Huawei is back in stock.');
    expect(mockApiFetch).toHaveBeenCalledWith('/assets/7/unassign', { method: 'POST', body: '{}' });
  });

  it('offers nothing for equipment that is disposed of', async () => {
    serve(asset({ lifecycle_status: 'disposed' }));
    renderWith(<CampoEquipment />);
    await find('HW123');
    expect(await screen.findByText(/cannot be handed out/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign|Choose a client/ })).not.toBeInTheDocument();
  });

  it('shows the equipment but no action to someone who may not assign', async () => {
    permissions = ['assets.scan', 'assets.view'];
    serve(asset());
    renderWith(<CampoEquipment />);
    await find('HW123');
    expect(await screen.findByRole('heading', { name: 'ONU Huawei' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Assign|Choose a client|Take back/ })).not.toBeInTheDocument();
  });

  it('says nothing was saved when the assignment gets no answer', async () => {
    mockApiFetch.mockImplementation(async (path: string) => {
      if (path === '/assets/scan') return { data: asset() };
      if (path === '/work-orders/5') return { data: visit };
      throw new TypeError('Failed to fetch');
    });
    renderWith(<CampoEquipment />, '/campo/equipo?trabajo=5');
    await find('HW123');
    fireEvent.click(await screen.findByRole('button', { name: 'Assign to Ana Ruiz' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved: there is no connection.');
    expect(screen.getByRole('heading', { name: 'ONU Huawei' })).toBeInTheDocument();
  });
});

describe('A visit\'s equipment', () => {
  it('lists what the client holds and links to the scanner for this visit', async () => {
    mockApiFetch.mockResolvedValue({ data: [asset({ lifecycle_status: 'assigned' })] });
    renderWith(<ClientEquipmentCard clientId={9} jobId={5} />);
    expect(await screen.findByText('ONU Huawei')).toBeInTheDocument();
    expect(mockApiFetch).toHaveBeenCalledWith('/assets?held_by_client_id=9&limit=100');
    expect(screen.getByRole('link', { name: 'Scan equipment for this job' })).toHaveAttribute('href', '/campo/equipo?trabajo=5');
  });

  it('takes a piece back after a second tap and reloads the list', async () => {
    mockApiFetch.mockResolvedValue({ data: [asset({ lifecycle_status: 'assigned' })] });
    renderWith(<ClientEquipmentCard clientId={9} jobId={5} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Take back ONU Huawei' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, take it back' }));
    await waitFor(() => expect(mockApiFetch).toHaveBeenCalledWith('/assets/7/unassign', { method: 'POST', body: '{}' }));
    await waitFor(() => expect(mockApiFetch.mock.calls.filter(([path]) => path === '/assets?held_by_client_id=9&limit=100').length).toBe(2));
  });
});

describe('A visit\'s photos', () => {
  it('lists them and sends a new one as a file', async () => {
    mockApiFetch.mockImplementation(async (_path: string, init?: RequestInit) => (
      init?.method === 'POST' ? { data: { id: 2 } } : { data: [{ id: 1, original_filename: 'antenna.jpg', mime_type: 'image/jpeg', file_size: 10, created_at: '2026-12-14T10:00:00Z' }] }
    ));
    renderWith(<JobPhotos job={visit} />);
    expect(await screen.findByRole('link', { name: 'antenna.jpg' })).toHaveAttribute('href', '/api/v1/work-orders/5/attachments/1/download');
    const file = new File(['x'], 'mast.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Add a photo', { selector: 'input' }), { target: { files: [file] } });
    await waitFor(() => expect(calls('POST').length).toBe(1));
    const [path, init] = calls('POST')[0] as [string, RequestInit];
    expect(path).toBe('/work-orders/5/attachments');
    expect((init.body as FormData).get('file')).toBe(file);
  });

  it('has no add button for someone who may only look', async () => {
    permissions = ['work_order_attachments.view'];
    mockApiFetch.mockResolvedValue({ data: [] });
    renderWith(<JobPhotos job={visit} />);
    expect(await screen.findByText('No photos yet.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add a photo' })).not.toBeInTheDocument();
  });
});
