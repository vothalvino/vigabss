import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchMock = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...a: unknown[]) => fetchMock(...a) }));
vi.mock('@/components/ClientPicker', () => ({
  ClientPicker: ({ onChange }: { onChange: (id: number, name: string) => void }) => (
    <button type="button" onClick={() => onChange(30, 'Dora')}>pick Dora</button>
  ),
}));

import { WinbackRecipientsModal } from '../WinbackRecipients';

const ana = { client_id: 1, name: 'Ana', email: 'a@x.test', phone: null, can_contact: true, contacted_at: null, returned: false };
const beto = { client_id: 2, name: 'Beto', email: 'b@x.test', phone: null, can_contact: false, contacted_at: null, returned: false };
const caro = { client_id: 3, name: 'Caro', email: 'c@x.test', phone: null, can_contact: true, contacted_at: '2026-11-01T10:00:00Z', returned: true };
let list = { saved: false, channel: 'email' as string | null, recipients: [ana, beto, caro], counts: { chosen: 3, can_contact: 2, contacted: 1, returned: 1 } };

const show = (canSend = true) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <WinbackRecipientsModal campaign={{ id: 4, name: 'Vuelve' }} canEdit canSend={canSend} onClose={() => {}} />
  </QueryClientProvider>,
);
const sent = (method: string) => fetchMock.mock.calls.filter(c => c[1]?.method === method);

describe('win-back clients and send', () => {
  beforeEach(() => {
    list = { saved: false, channel: 'email', recipients: [ana, beto, caro], counts: { chosen: 3, can_contact: 2, contacted: 1, returned: 1 } };
    fetchMock.mockReset();
    fetchMock.mockImplementation((_path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return Promise.resolve({ data: { queued: 1, chosen: 2, channel: 'email' } });
      return Promise.resolve({ data: list });
    });
  });

  it('lists the group ticked, and says who came back and who has not agreed to offers', async () => {
    show();
    expect(await screen.findByText('Ana')).toBeTruthy();
    expect(screen.getAllByRole('checkbox').map(b => (b as HTMLInputElement).checked)).toEqual([true, true, true]);
    expect(screen.getByText('3 chosen · 1 contacted · 1 came back')).toBeTruthy();
    expect(screen.getByText('Came back')).toBeTruthy();
    expect(screen.getByText('Has not agreed to offers')).toBeTruthy();
  });

  it('saves the list with a client unticked and another added', async () => {
    show();
    fireEvent.click(await screen.findByLabelText('Include Beto'));
    fireEvent.click(screen.getByText('pick Dora'));
    fireEvent.click(screen.getByRole('button', { name: 'Save list' }));
    await waitFor(() => expect(sent('PUT')).toHaveLength(1));
    expect(sent('PUT')[0][0]).toBe('/winback-campaigns/4/recipients');
    expect(JSON.parse(sent('PUT')[0][1].body)).toEqual({ client_ids: [1, 3, 30] });
  });

  it('asks before sending, saves the choice first, and reports what was queued', async () => {
    show();
    await screen.findByLabelText('Include Ana');
    fireEvent.click(screen.getByRole('button', { name: 'Send…' }));
    expect(screen.getByText(/Send the message to 2 clients not yet contacted\?/)).toBeTruthy();
    expect(sent('POST')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Send now' }));
    await waitFor(() => expect(sent('POST')).toHaveLength(1));
    expect(sent('PUT')).toHaveLength(1);
    expect(sent('POST')[0][0]).toBe('/winback-campaigns/4/send');
    expect(await screen.findByText(/1 queued to send · 1 skipped/)).toBeTruthy();
  });

  it('cannot send without a message, and shows no Send button to someone who may not send', async () => {
    list = { ...list, channel: null };
    const first = show();
    expect(await screen.findByText(/has no message yet/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Send…' }) as HTMLButtonElement).disabled).toBe(true);
    first.unmount();
    show(false);
    await screen.findByText('Ana');
    expect(screen.queryByRole('button', { name: 'Send…' })).toBeNull();
  });
});
