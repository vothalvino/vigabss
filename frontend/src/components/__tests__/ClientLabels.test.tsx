import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchMock = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => fetchMock(...a) }));

import { ClientLabelsBar, LabelChips } from '../ClientLabels';

const vip = { id: 1, name: 'VIP', color: '#ff0000', clients: 2 };
const late = { id: 2, name: 'Moroso', color: '#fde047', clients: 1 };
const show = (canEdit = true) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ClientLabelsBar clientId={12} canEdit={canEdit} /></QueryClientProvider>,
);
const sent = (method: string) => fetchMock.mock.calls.filter(c => c[1]?.method === method);

describe('client labels', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return Promise.resolve({ data: { id: 3, name: 'Nuevo', color: '#2563eb' } });
      if (init?.method) return Promise.resolve({ data: [] });
      return Promise.resolve({ data: path === '/client-labels' ? [vip, late] : [vip] });
    });
  });

  it('chips use dark ink on a light colour and white on a dark one', () => {
    render(<LabelChips labels={[vip, late]} />);
    expect(screen.getByText('VIP').style.color).toBe('rgb(255, 255, 255)');
    expect(screen.getByText('Moroso').style.color).toBe('rgb(17, 24, 39)');
  });

  it('shows the client\'s labels and saves the ticked set', async () => {
    show();
    expect(await screen.findByText('VIP')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit labels' }));
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes.map(b => (b as HTMLInputElement).checked)).toEqual([true, false]);
    fireEvent.click(boxes[1]);
    fireEvent.click(screen.getByRole('button', { name: 'Save labels' }));
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    expect(sent('PUT')[0][0]).toBe('/clients/12/labels');
    expect(JSON.parse(sent('PUT')[0][1].body)).toEqual({ label_ids: [1, 2] });
  });

  it('makes a new label and ticks it', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit labels' }));
    fireEvent.change(await screen.findByLabelText('New label'), { target: { value: ' Nuevo ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add label' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
    expect(sent('POST')[0][0]).toBe('/client-labels');
    expect(JSON.parse(sent('POST')[0][1].body)).toEqual({ name: 'Nuevo', color: '#2563eb' });
  });

  it('asks before deleting a label, saying how many clients carry it', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit labels' }));
    fireEvent.click((await screen.findAllByRole('button', { name: 'Delete' }))[0]);
    expect(screen.getByText('Delete "VIP"? It comes off 2 clients.')).toBeTruthy();
    expect(sent('DELETE')).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    await waitFor(() => expect(sent('DELETE')[0]?.[0]).toBe('/client-labels/1'));
  });

  it('someone who cannot edit sees the chips and no button', async () => {
    show(false);
    expect(await screen.findByText('VIP')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
