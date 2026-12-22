import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SimpleGroupModal, CopyGroupModal } from './SimpleGroupEditor';

const mockGet = vi.fn();
const mockPut = vi.fn();
const mockPost = vi.fn();
vi.mock('@/api/client', () => ({
  api: {
    GET: (...a: unknown[]) => mockGet(...a),
    PUT: (...a: unknown[]) => mockPut(...a),
    POST: (...a: unknown[]) => mockPost(...a),
  },
}));

let mockUser: { has_global_organization_access?: boolean } = { has_global_organization_access: true };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (k: string, o?: { defaultValue?: string; name?: string }) => (o?.name ? `${k}:${o.name}` : k) }),
}));

const SUPPORT = { id: 3, name: 'support', kind: 'support', is_system: 1 };
const CHOICE = {
  available: true,
  area_order: ['clients', 'tickets', 'devices'],
  switch_order: ['delete', 'restart'],
  areas: { clients: 'see', tickets: 'manage', devices: 'custom' },
  switches: { delete: null, restart: true },
};

function show(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const radio = (area: string, level: string) =>
  screen.getByLabelText(`userGroups.simple.areas.${area}.name — userGroups.simple.level.${level}`) as HTMLInputElement;

beforeEach(() => {
  mockGet.mockReset();
  mockPut.mockReset();
  mockPost.mockReset();
  mockUser = { has_global_organization_access: true };
  mockGet.mockResolvedValue({ data: { data: CHOICE } });
});

describe('SimpleGroupModal', () => {
  it('shows one row per area at the level the group has', async () => {
    show(<SimpleGroupModal role={SUPPORT} onClose={() => {}} onAdvanced={() => {}} />);
    await waitFor(() => expect(radio('clients', 'see').checked).toBe(true));
    expect(radio('tickets', 'manage').checked).toBe(true);
    // A custom row has no level picked and says so.
    expect(radio('devices', 'none').checked).toBe(false);
    expect(radio('devices', 'see').checked).toBe(false);
    expect(radio('devices', 'manage').checked).toBe(false);
    expect(screen.getByText('userGroups.simple.customRow')).toBeInTheDocument();
    const restart = screen.getByLabelText(/userGroups\.simple\.switches\.restart\.name/) as HTMLInputElement;
    expect(restart.checked).toBe(true);
    const del = screen.getByLabelText(/userGroups\.simple\.switches\.delete\.name/) as HTMLInputElement;
    expect(del.indeterminate).toBe(true);
  });

  it('saves the picked levels and leaves an untouched custom row as custom', async () => {
    mockPut.mockResolvedValue({ data: { data: CHOICE } });
    const onClose = vi.fn();
    show(<SimpleGroupModal role={SUPPORT} onClose={onClose} onAdvanced={() => {}} />);
    await waitFor(() => expect(radio('clients', 'see').checked).toBe(true));
    fireEvent.click(radio('clients', 'manage'));
    fireEvent.click(screen.getByLabelText(/userGroups\.simple\.switches\.restart\.name/));
    fireEvent.click(screen.getByText('userGroups.simple.save'));
    await waitFor(() => expect(mockPut).toHaveBeenCalled());
    expect(mockPut.mock.calls[0][0]).toBe('/roles/{id}/simple');
    expect(mockPut.mock.calls[0][1]).toEqual({
      params: { path: { id: 3 } },
      body: {
        areas: { clients: 'manage', tickets: 'manage', devices: 'custom' },
        switches: { delete: null, restart: false },
      },
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('shows the server message when saving fails', async () => {
    mockPut.mockResolvedValue({ error: { error: { message: 'Not allowed' } } });
    show(<SimpleGroupModal role={SUPPORT} onClose={() => {}} onAdvanced={() => {}} />);
    await waitFor(() => expect(radio('clients', 'see').checked).toBe(true));
    fireEvent.click(screen.getByText('userGroups.simple.save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed');
  });

  it('is read-only for someone who is not an installation administrator', async () => {
    mockUser = { has_global_organization_access: false };
    show(<SimpleGroupModal role={SUPPORT} onClose={() => {}} onAdvanced={() => {}} />);
    await waitFor(() => expect(radio('clients', 'see').checked).toBe(true));
    expect(radio('clients', 'manage').disabled).toBe(true);
    expect(screen.queryByText('userGroups.simple.save')).toBeNull();
    expect(screen.getByText('userGroups.simple.readOnly')).toBeInTheDocument();
  });

  it('says so when a group has no simple view, and still offers Advanced', async () => {
    mockGet.mockResolvedValue({ data: { data: { ...CHOICE, available: false, areas: null, switches: null } } });
    const onAdvanced = vi.fn();
    show(<SimpleGroupModal role={{ id: 1, name: 'admin', kind: 'admin', is_system: 1 }} onClose={() => {}} onAdvanced={onAdvanced} />);
    expect(await screen.findByText('userGroups.simple.notAvailable')).toBeInTheDocument();
    expect(screen.queryByText('userGroups.simple.save')).toBeNull();
    fireEvent.click(screen.getByText('userGroups.simple.advanced'));
    expect(onAdvanced).toHaveBeenCalled();
  });
});

describe('CopyGroupModal', () => {
  it('copies under the typed name', async () => {
    mockPost.mockResolvedValue({ data: { data: { id: 40 } } });
    const onCopied = vi.fn();
    show(<CopyGroupModal role={SUPPORT} onClose={() => {}} onCopied={onCopied} />);
    const submit = screen.getByText('userGroups.copy.submit') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('userGroups.copy.nameLabel'), { target: { value: ' Night support ' } });
    fireEvent.click(submit);
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0]).toEqual(['/roles/{id}/copy', { params: { path: { id: 3 } }, body: { name: 'Night support' } }]);
    await waitFor(() => expect(onCopied).toHaveBeenCalled());
  });
});
