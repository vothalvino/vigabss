import { describe, it, expect, vi, beforeEach } from 'vitest';

const fetchMock = vi.fn();
vi.mock('@/api/client', () => ({ authedFetch: (...a: unknown[]) => fetchMock(...a) }));

import { buildProductPickerEntries, fetchSellableInventoryItems, promotionPrice, promotionTag } from '../addonCatalog';

const ok = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
const router = { id: 7, name: 'Router', sku: 'R1', sale_price: '100.00', unit_cost: '60.00', quantity_on_hand: 4 };
const cable = { id: 8, name: 'Cable', sku: null, sale_price: '20.00', unit_cost: null, quantity_on_hand: 9 };
const ten = { name: 'Verano', inventory_item_id: 7, discount_type: 'percentage', discount_value: '10' };
const thirty = { name: 'Liquidación', inventory_item_id: 7, discount_type: 'fixed_amount', discount_value: '30.00' };

function answer(promos: unknown, promoOk = true) {
  fetchMock.mockReset();
  fetchMock.mockImplementation((url: string) => {
    if (String(url).includes('/promotions/product-prices')) return promoOk ? ok({ data: promos }) : Promise.resolve({ ok: false });
    return ok({ data: [{ ...router }, { ...cable }], meta: { totalPages: 1 } });
  });
}

describe('product promotions in the product picker', () => {
  beforeEach(() => fetchMock.mockReset());

  it('works out the promotion price and never goes below zero', () => {
    expect(promotionPrice(100, ten)).toBe(90);
    expect(promotionPrice(100, thirty)).toBe(70);
    expect(promotionPrice(20, thirty)).toBe(0);
    expect(promotionTag(ten)).toBe('Verano (−10%)');
    expect(promotionTag(thirty)).toBe('Liquidación (−30.00)');
  });

  it('a product on promotion is offered at its promotion price, named in the line', async () => {
    answer([ten]);
    const entries = buildProductPickerEntries([], await fetchSellableInventoryItems());
    expect(entries[0]).toMatchObject({ value: 'item-7', label: 'Router (R1) · Verano (−10%)', price: '90.00', inventory_item_id: 7 });
    expect(entries[1]).toMatchObject({ label: 'Cable', price: '20.00' });
  });

  it('with two promotions on one product, the lower price wins', async () => {
    answer([ten, thirty]);
    const entries = buildProductPickerEntries([], await fetchSellableInventoryItems());
    expect(entries[0]).toMatchObject({ label: 'Router (R1) · Liquidación (−30.00)', price: '70.00' });
  });

  it('a catalog entry linked to the product gets the same promotion on its own price', async () => {
    answer([ten]);
    const items = await fetchSellableInventoryItems();
    const entries = buildProductPickerEntries([{ id: 3, name: 'Router instalado', price: '150.00', inventory_item_id: 7, quantity_on_hand: 4 }], items);
    expect(entries[0]).toMatchObject({ value: '3', label: 'Router instalado · Verano (−10%)', price: '135.00' });
    expect(entries.some(e => e.value === 'item-7')).toBe(false);
  });

  it('prices stay regular when promotions cannot be read', async () => {
    answer([], false);
    const entries = buildProductPickerEntries([], await fetchSellableInventoryItems());
    expect(entries[0]).toMatchObject({ label: 'Router (R1)', price: '100.00' });
  });
});
