import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PublicReferral from '../PublicReferral';

const fetchMock = vi.fn();
const json = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={['/referido/ABCDEFGHJK']}>
      <Routes><Route path="/referido/:code" element={<PublicReferral />} /></Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);

describe('the public referral form', () => {
  beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
  afterEach(() => vi.unstubAllGlobals());

  it('says who invites and sends the details', async () => {
    fetchMock.mockImplementation((_url: string, init?: { method?: string }) => (init?.method === 'POST'
      ? json(201, { data: { received: true } })
      : json(200, { data: { referrer: 'Ana', organization: 'Red Uno' } })));
    show();
    expect(await screen.findByText(/Ana invited you/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Beto' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(screen.getByText(/Leave a phone or an email/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '555 999 0000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Thank you!')).toBeTruthy();
    const post = fetchMock.mock.calls.find(c => c[1]?.method === 'POST');
    expect(post?.[0]).toBe('/api/v1/public/referral/ABCDEFGHJK');
    expect(post?.[1].credentials).toBe('omit');
    expect(JSON.parse(post?.[1].body)).toMatchObject({ name: 'Beto', phone: '555 999 0000' });
  });

  it('a link that is unknown or turned off reads as not valid, with no form', async () => {
    fetchMock.mockImplementation(() => json(404, { error: { message: 'Referral link not found' } }));
    show();
    expect(await screen.findByText('This link is not valid.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('shows why the server refused', async () => {
    fetchMock.mockImplementation((_url: string, init?: { method?: string }) => (init?.method === 'POST'
      ? json(422, { error: { message: 'You cannot refer yourself' } })
      : json(200, { data: { referrer: 'Ana', organization: 'Red Uno' } })));
    show();
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@x.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByText('You cannot refer yourself')).toBeTruthy());
  });
});
