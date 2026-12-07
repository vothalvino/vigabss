import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const fetchMock = vi.fn();
vi.mock('@/auth/PortalAuthContext', () => ({ portalAuthedFetch: (...a: unknown[]) => fetchMock(...a) }));

import { PortalReferralCard } from '../PortalReferralCard';

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PortalReferralCard cardStyle={{}} titleStyle={{}} /></QueryClientProvider>,
);
const answer = (data: unknown, ok = true) => fetchMock.mockResolvedValue({ ok, json: () => Promise.resolve({ data }) });

describe('the referral card in the client portal', () => {
  beforeEach(() => fetchMock.mockReset());

  it('shows the personal link and what it earns when referrals are on', async () => {
    answer({ enabled: true, code: 'ABCDEFGHJK', reward_amount: 200, referred: 3, rewarded: 1, earned: 200 });
    show();
    const input = await screen.findByLabelText('Your personal link') as HTMLInputElement;
    expect(input.value).toBe(`${window.location.origin}/referido/ABCDEFGHJK`);
    expect(screen.getByText(/pays their first invoice, you get/)).toBeTruthy();
    expect(screen.getByText(/3 signed up through your link · 1 rewarded/)).toBeTruthy();
  });

  it('shows nothing at all while referrals are off, or when the answer fails', async () => {
    answer({ enabled: false });
    const first = show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(first.container.textContent).toBe('');
    first.unmount();
    answer(null, false);
    const second = show();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(second.container.textContent).toBe('');
  });
});
