import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/client', () => ({
  api: { GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

let mockLocale: 'global' | 'MX' | undefined = 'global';
vi.mock('@/auth/AuthContext', () => ({
  useOptionalAuth: () => (mockLocale ? { user: { id: 1, organization_locale: mockLocale } } : undefined),
}));

import { ClientFormModal } from '../ClientFormModal';
import type { ClientFormModalProps } from '../ClientFormModal';

function renderModal(props: Partial<ClientFormModalProps> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ClientFormModal mode="create" onClose={vi.fn()} onSaved={vi.fn()} {...props} />
    </QueryClientProvider>,
  );
  return screen.getByLabelText('Tax rules') as HTMLSelectElement;
}

beforeEach(() => { mockLocale = 'global'; });

describe('ClientFormModal locale default', () => {
  it("a new client in an MX organization starts as MX", () => {
    mockLocale = 'MX';
    expect(renderModal().value).toBe('MX');
  });

  it('a new client in a global organization starts as global', () => {
    expect(renderModal().value).toBe('global');
  });

  it('without an auth context it falls back to global', () => {
    mockLocale = undefined;
    expect(renderModal().value).toBe('global');
  });

  it("editing keeps the client's own locale", () => {
    mockLocale = 'MX';
    expect(renderModal({ mode: 'edit', initial: { id: 5, name: 'Acme', locale: 'global' } }).value).toBe('global');
  });
});

describe('ClientFormModal layout', () => {
  it('offers the five client types and starts on Home', () => {
    renderModal();
    const types = screen.getAllByRole('radio');
    expect(types.map(type => type.textContent)).toEqual(['Home', 'Business', 'Company', 'Government', 'Wholesale']);
    expect(screen.getByRole('radio', { name: 'Home' })).toHaveAttribute('aria-checked', 'true');
  });

  it('a company has no CURP field; a home does', () => {
    renderModal();
    expect(screen.getByLabelText('CURP')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Company' }));
    expect(screen.queryByLabelText('CURP')).not.toBeInTheDocument();
  });

  it('a new client opens short: map, tax and account sections start closed', () => {
    renderModal();
    const sections = [...document.querySelectorAll('details')];
    expect(sections).toHaveLength(3);
    expect(sections.every(section => !section.open)).toBe(true);
  });

  it('an older type name is shown as Home rather than as an unknown choice', () => {
    renderModal({ mode: 'edit', initial: { id: 1, name: 'Old', client_type: 'personal' } });
    expect(screen.getByRole('radio', { name: 'Home' })).toHaveAttribute('aria-checked', 'true');
  });
});
