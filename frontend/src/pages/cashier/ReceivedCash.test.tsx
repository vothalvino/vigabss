import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReceivedCashBox } from './ReceivedCashBox';
import { CashierReceiversBox } from './CashierReceiversBox';
import type { ReceivedCash } from '@/components/cashierReminderData';

const authedFetch = vi.fn();
vi.mock('@/api/client', () => ({ authedFetch: (...args: unknown[]) => authedFetch(...args) }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 5, role: 'admin', permissions: ['cash_reconciliation.approve'] } }) }));

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }) });
const refused = (message: string) => ({ ok: false, status: 422, json: async () => ({ error: { message } }) });
const wrap = (ui: React.ReactNode) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
};
const sent = () => authedFetch.mock.calls
  .filter(([, init]) => ['POST', 'PUT'].includes(String((init as RequestInit | undefined)?.method)))
  .map(([url, init]) => [url, JSON.parse(String((init as RequestInit).body))]);

const mine = (over: Partial<ReceivedCash> = {}): ReceivedCash => ({
  received_total: 4000, deposited_total: 1500, holding: 2500, waiting: 1, waiting_total: 250,
  pending: [{ id: 9, session_id: 3, amount: 250, note: 'corte de la tarde', created_at: 'x', from_user_id: 10, from_name: 'Ana Ruiz' }],
  deposits: [{ id: 4, amount: 1500, deposited_on: '2026-12-10', reference: 'Ficha 8841', note: null, created_at: 'x' }],
  ...over,
});
const everyone = [
  { user_id: 5, name: 'Sara Vela', received_total: 4000, deposited_total: 1500, holding: 2500, waiting: 1, waiting_total: 250, last_deposit_on: '2026-12-10' },
  { user_id: 6, name: 'Tito Rey', received_total: 900, deposited_total: 0, holding: 900, waiting: 0, waiting_total: 0, last_deposit_on: null },
  { user_id: 7, name: 'Olga Mena', received_total: 300, deposited_total: 300, holding: 0, waiting: 0, waiting_total: 0, last_deposit_on: '2026-12-01' },
];
function answer(received: ReceivedCash | null, holders: unknown[] = [], post: unknown = ok({})) {
  authedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST' || init?.method === 'PUT') return post;
    if (url.endsWith('/received')) return ok(received);
    if (url.endsWith('/receivers')) return ok(holders);
    if (url.endsWith('/receiver-candidates')) return ok(holders);
    return ok(null);
  });
}

describe('ReceivedCashBox', () => {
  beforeEach(() => { authedFetch.mockReset(); });

  it('shows nothing to someone who received no cash and supervises nobody holding any', async () => {
    answer(mine({ holding: 0, received_total: 0, deposited_total: 0, waiting: 0, pending: [], deposits: [] }));
    const { container } = wrap(<ReceivedCashBox supervisor={false} />);
    await waitFor(() => expect(authedFetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('a receiver confirms a hand-over by its amount, or rejects it', async () => {
    answer(mine());
    wrap(<ReceivedCashBox supervisor={false} />);
    expect(await screen.findByText('Ana Ruiz handed you $250.00.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'I received $250.00' }));
    await waitFor(() => expect(sent()).toEqual([['/api/v1/cash-reconciliation/pickups/9/confirm', {}]]));
    expect(await screen.findByRole('status')).toHaveTextContent('Confirmed. That cash is now with you.');
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));
    await waitFor(() => expect(sent()[1]).toEqual(['/api/v1/cash-reconciliation/pickups/9/cancel', {}]));
  });

  it('shows what the person holds and records a bank deposit for it', async () => {
    answer(mine({ pending: [], waiting: 0 }));
    wrap(<ReceivedCashBox supervisor={false} />);
    expect(await screen.findByTestId('received-holding')).toHaveTextContent('$2,500.00');
    expect(screen.getByText('Ficha 8841')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Record bank deposit' }));
    expect(screen.getByLabelText('Amount')).toHaveValue(2500);
    fireEvent.click(screen.getByRole('button', { name: 'Record bank deposit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Say where it was deposited');
    expect(sent()).toEqual([]);
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '2000' } });
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-12-14' } });
    fireEvent.change(screen.getByLabelText('Bank account or slip number'), { target: { value: 'Ficha 9010' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record bank deposit' }));
    await waitFor(() => expect(sent()).toEqual([['/api/v1/cash-reconciliation/deposits', { amount: 2000, deposited_on: '2026-12-14', reference: 'Ficha 9010' }]]));
    expect(await screen.findByRole('status')).toHaveTextContent('Deposit recorded.');
  });

  it('shows why the server refused a deposit', async () => {
    answer(mine({ pending: [] }), [], refused('You hold 2500.00 of picked-up cash; a deposit cannot be more than that'));
    wrap(<ReceivedCashBox supervisor={false} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record bank deposit' }));
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '9000' } });
    fireEvent.change(screen.getByLabelText('Bank account or slip number'), { target: { value: 'Ficha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record bank deposit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('a deposit cannot be more than that');
  });

  it('a supervisor sees who holds cash not yet deposited, and not who holds none', async () => {
    answer(null, everyone);
    wrap(<ReceivedCashBox supervisor />);
    const table = await screen.findByRole('table', { name: 'Cash not yet deposited, by person' });
    expect(within(table).getByText('Sara Vela').closest('tr')).toHaveTextContent('$2,500.00');
    expect(within(table).getByText('Tito Rey').closest('tr')).toHaveTextContent('Never');
    expect(within(table).queryByText('Olga Mena')).not.toBeInTheDocument();
  });
});

describe('CashierReceiversBox', () => {
  beforeEach(() => { authedFetch.mockReset(); });
  const candidates = [{ user_id: 5, name: 'Sara Vela' }, { user_id: 6, name: 'Tito Rey' }, { user_id: 10, name: 'Ana Ruiz' }];

  it('says any supervisor can take the cash while nobody is named', () => {
    answer(null, candidates);
    wrap(<CashierReceiversBox userId={10} name="Ana Ruiz" receivers={[]} canEdit={false} onSaved={() => {}} />);
    expect(screen.getByText('Any supervisor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save receivers' })).not.toBeInTheDocument();
  });

  it('a supervisor names the receivers; the cashier is not offered as their own receiver', async () => {
    answer(null, candidates);
    const onSaved = vi.fn();
    wrap(<CashierReceiversBox userId={10} name="Ana Ruiz" receivers={[{ user_id: 5, name: 'Sara Vela' }]} canEdit onSaved={onSaved} />);
    expect(await screen.findByLabelText('Sara Vela')).toBeChecked();
    expect(screen.queryByLabelText('Ana Ruiz')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Tito Rey'));
    fireEvent.click(screen.getByRole('button', { name: 'Save receivers' }));
    await waitFor(() => expect(sent()).toEqual([['/api/v1/cash-reconciliation/staff/10/receivers', { receiver_user_ids: [5, 6] }]]));
    expect(await screen.findByRole('status')).toHaveTextContent('Receivers saved.');
    expect(onSaved).toHaveBeenCalled();
  });

  it('shows the server\'s refusal', async () => {
    answer(null, candidates, refused('A receiver has to be an active supervisor or admin of this organization'));
    wrap(<CashierReceiversBox userId={10} name="Ana Ruiz" receivers={[]} canEdit onSaved={() => {}} />);
    fireEvent.click(await screen.findByLabelText('Tito Rey'));
    fireEvent.click(screen.getByRole('button', { name: 'Save receivers' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('has to be an active supervisor');
  });
});
