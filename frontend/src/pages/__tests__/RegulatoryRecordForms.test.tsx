// =============================================================================
// Concession titles and regulatory filings can be recorded and corrected from
// their pages by staff who hold the right; others see the list only.
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ConcessionTitleList } from '../ConcessionTitleList';
import { RegulatoryFilingList } from '../RegulatoryFilingList';

const mockGet = vi.fn();
const mockFetch = vi.fn();
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => mockGet(...a) } }));
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => mockFetch(...a) }));
let permissions: string[] | null = null;
vi.mock('@/auth/AuthContext', () => ({
  useAuth: () => ({ user: permissions ? { id: 2, role: 'staff', permissions } : { id: 1, role: 'admin' } }),
}));

const title = {
  id: 4, title_number: 'CT-2024-001', concession_type: 'commercial', regulatory_body: 'CRT',
  services_authorized: ['internet', 'voip'], geographic_scope: null, spectrum_bands: null,
  granted_date: '2024-03-01', expiration_date: '2054-03-01', renewal_filed_at: null, notes: null, status: 'active',
};
const filing = {
  id: 7, concession_title_id: 4, filing_type: 'annual_report', period_start: '2025-01-01', period_end: '2025-12-31',
  filed_at: null, acknowledgement_number: null, status: 'pending', notes: null,
};
const page = (rows: unknown[]) => Promise.resolve({ data: { data: rows, meta: { total: rows.length, page: 1, limit: 50, totalPages: 1 } }, error: undefined });

beforeEach(() => {
  vi.clearAllMocks();
  permissions = null;
  mockGet.mockImplementation((path: string) => page(path === '/concession-titles' ? [title] : path === '/regulatory-filings' ? [filing] : []));
  mockFetch.mockResolvedValue({ data: {} });
});

function mount(node: React.ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);
}
const sent = () => {
  const [path, init] = mockFetch.mock.calls[0] as [string, RequestInit];
  return { path, method: init.method, body: JSON.parse(init.body as string) as Record<string, unknown> };
};

describe('Concession Titles', () => {
  it('records a new title from the form', async () => {
    mount(<ConcessionTitleList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add title' }));
    const form = within(screen.getByRole('dialog', { name: 'New concession title' }));
    fireEvent.change(form.getByLabelText('Title number'), { target: { value: 'CT-2026-009' } });
    fireEvent.change(form.getByLabelText('Authorized services'), { target: { value: 'internet, data' } });
    fireEvent.change(form.getByLabelText('Date granted'), { target: { value: '2026-02-10' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(sent()).toEqual({
      path: '/concession-titles', method: 'POST',
      body: { title_number: 'CT-2026-009', concession_type: 'commercial', regulatory_body: 'CRT', services_authorized: 'internet, data', granted_date: '2026-02-10', status: 'active' },
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('asks for the three required fields before sending anything', async () => {
    mount(<ConcessionTitleList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add title' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);
    expect(await within(dialog).findByText(/Title number, authorized services and the date granted are required/)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('opens a stored title for editing with its services as a plain line', async () => {
    mount(<ConcessionTitleList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('dialog', { name: 'Edit title CT-2024-001' }));
    expect(form.getByLabelText('Authorized services')).toHaveValue('internet, voip');
    fireEvent.change(form.getByLabelText('Status'), { target: { value: 'pending_renewal' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(sent()).toMatchObject({ path: '/concession-titles/4', method: 'PUT', body: { status: 'pending_renewal', expiration_date: '2054-03-01' } });
  });

  it('shows the list only to someone who may not add or change titles', async () => {
    permissions = ['concession_titles.view'];
    mount(<ConcessionTitleList />);
    expect(await screen.findByText('CT-2024-001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add title' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

describe('Regulatory Filings', () => {
  it('records a filing against a title picked by its number', async () => {
    mount(<RegulatoryFilingList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add filing' }));
    const form = within(screen.getByRole('dialog', { name: 'New regulatory filing' }));
    await form.findByRole('option', { name: 'CT-2024-001' });
    fireEvent.change(form.getByLabelText('Type of filing'), { target: { value: 'quarterly_stats' } });
    fireEvent.change(form.getByLabelText('Concession title'), { target: { value: '4' } });
    fireEvent.change(form.getByLabelText('Period starts'), { target: { value: '2026-07-01' } });
    fireEvent.change(form.getByLabelText('Period ends'), { target: { value: '2026-09-30' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(sent()).toEqual({
      path: '/regulatory-filings', method: 'POST',
      body: { filing_type: 'quarterly_stats', status: 'pending', concession_title_id: 4, period_start: '2026-07-01', period_end: '2026-09-30' },
    });
  });

  it('refuses a period that ends before it starts', async () => {
    mount(<RegulatoryFilingList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add filing' }));
    const form = within(screen.getByRole('dialog'));
    fireEvent.change(form.getByLabelText('Period starts'), { target: { value: '2026-09-30' } });
    fireEvent.change(form.getByLabelText('Period ends'), { target: { value: '2026-07-01' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByText('The period cannot end before it starts.')).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('marks a stored filing as filed with its acknowledgement', async () => {
    mount(<RegulatoryFilingList />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const form = within(screen.getByRole('dialog', { name: 'Edit filing #7' }));
    fireEvent.change(form.getByLabelText('Status'), { target: { value: 'filed' } });
    fireEvent.change(form.getByLabelText('Filed on'), { target: { value: '2026-01-15' } });
    fireEvent.change(form.getByLabelText('Acknowledgement number'), { target: { value: 'ACK-0001' } });
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(sent()).toMatchObject({ path: '/regulatory-filings/7', method: 'PUT', body: { status: 'filed', filed_at: '2026-01-15', acknowledgement_number: 'ACK-0001', concession_title_id: 4 } });
  });

  it('shows the list only to someone who may not add or change filings', async () => {
    permissions = ['regulatory_filings.view'];
    mount(<RegulatoryFilingList />);
    expect(await screen.findByText('Annual report')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add filing' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});
