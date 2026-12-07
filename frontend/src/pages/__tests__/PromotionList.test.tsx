// =============================================================================
// VigaBSS 5.0 — Promotions page tests
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';

const fetchMock = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => fetchMock(...a) }));
vi.mock('@/api/addonCatalog', () => ({ fetchSellableInventoryItems: () => Promise.resolve([{ id: 4, name: 'Router AX', sku: null, sale_price: '900.00', unit_cost: null, quantity_on_hand: 3 }]) }));

import { PromotionList, describePromotion } from '../PromotionList';
import { InstallPromotionSelect, ContractPromotionCard } from '@/components/promotions/InstallPromotion';

const install = {
  id: 1, name: 'Verano', description: null, kind: 'install', install_discount_type: 'percentage', install_discount_value: '100.00',
  monthly_discount_type: 'percentage', monthly_discount_value: '50.00', monthly_discount_months: 3, inventory_item_id: null,
  discount_type: null, discount_value: null, starts_at: null, ends_at: '2026-12-31T23:59:59.000Z', is_active: 1, times_used: 2,
};
const wrap = (ui: React.ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{ui}</MemoryRouter></QueryClientProvider>,
);
const t = (key: string, opts?: Record<string, unknown>) => `${key}${opts ? JSON.stringify(opts) : ''}`;

describe('describePromotion', () => {
  it('says what an install promotion gives', () => {
    expect(describePromotion(install as never, t)).toBe('promotions.gives.install{"amount":"100%"} · promotions.gives.monthly{"amount":"50%","count":3}');
  });
  it('says what a product promotion gives', () => {
    expect(describePromotion({ ...install, kind: 'product', discount_type: 'fixed_amount', discount_value: 150 } as never, t)).toBe('promotions.gives.product{"amount":"$150.00"}');
  });
});

describe('Promotions page', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation((path: string) => Promise.resolve(
      path.startsWith('/promotions?') ? { data: [install], meta: { total: 1, page: 1, totalPages: 1 } } : { data: {} },
    ));
  });

  it('lists a promotion with what it gives and how many contracts have it', async () => {
    wrap(<PromotionList />);
    expect(await screen.findByText('Verano')).toBeTruthy();
    expect(screen.getByText('Installation −100% · Monthly −50% for 3 invoices')).toBeTruthy();
    expect(screen.getByText('2026-12-31')).toBeTruthy();
  });

  it('saves an install promotion with only the fields of its kind', async () => {
    wrap(<PromotionList />);
    fireEvent.click(await screen.findByRole('button', { name: 'New promotion' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Instalación gratis' } });
    fireEvent.change(screen.getByLabelText('Installation charge'), { target: { value: 'percentage' } });
    fireEvent.change(screen.getByLabelText(/^Percent/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(c => c[1]?.method === 'POST')).toBe(true));
    const [path, init] = fetchMock.mock.calls.find(c => c[1]?.method === 'POST')!;
    expect(path).toBe('/promotions');
    expect(JSON.parse(init.body)).toMatchObject({
      name: 'Instalación gratis', kind: 'install', install_discount_type: 'percentage', install_discount_value: 100,
      monthly_discount_type: null, monthly_discount_months: null, inventory_item_id: null, discount_type: null,
    });
  });

  it('asks for a discount before saving an install promotion', async () => {
    wrap(<PromotionList />);
    fireEvent.click(await screen.findByRole('button', { name: 'New promotion' }));
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Vacía' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(fetchMock.mock.calls.some(c => c[1]?.method === 'POST')).toBe(false);
  });

  it('a product promotion asks for the product', async () => {
    wrap(<PromotionList />);
    fireEvent.click(await screen.findByRole('button', { name: 'New promotion' }));
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'product' } });
    expect(await screen.findByRole('option', { name: /Router AX/ })).toBeTruthy();
    expect(screen.queryByLabelText('Installation charge')).toBeNull();
  });
});

describe('the promotion on a contract', () => {
  beforeEach(() => fetchMock.mockReset());

  it('the picker is hidden when no promotion is in force', async () => {
    fetchMock.mockResolvedValue({ data: [] });
    const { container } = wrap(<InstallPromotionSelect value="" onChange={() => {}} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/promotions/install-options'));
    expect(container.querySelector('select')).toBeNull();
  });

  it('the picker offers the promotions in force', async () => {
    fetchMock.mockResolvedValue({ data: [install] });
    const onChange = vi.fn();
    wrap(<InstallPromotionSelect value="" onChange={onChange} />);
    fireEvent.change(await screen.findByLabelText('Promotion'), { target: { value: '1' } });
    expect(onChange).toHaveBeenCalledWith('1');
  });

  it('the card shows the terms and how much is used', async () => {
    fetchMock.mockResolvedValue({ data: { ...install, install_discount_amount: '500.00', months_applied: 1 } });
    wrap(<ContractPromotionCard contractId={9} />);
    expect(await screen.findByText('Promotion: Verano')).toBeTruthy();
    expect(screen.getByText('Installation: 500.00 taken off · Monthly discount: 1 of 3 invoices')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/contracts/9/promotion');
  });
});
