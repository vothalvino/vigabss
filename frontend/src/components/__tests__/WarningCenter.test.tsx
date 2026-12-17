import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { WarningCenter } from '../WarningCenter';
import { SignOutWithCashierDialog } from '../SignOutWithCashierDialog';
import type { CashierAttention, MyCashier, ReceivedCash } from '../cashierReminderData';

let mine: MyCashier | null = null;
let attention: CashierAttention | null = null;
let received: ReceivedCash | null = null;
vi.mock('../cashierReminderData', () => ({
  useMyCashier: () => ({ data: mine }),
  useCashierAttention: () => ({ data: attention }),
  useReceivedCash: () => ({ data: received }),
}));

const open = (over: Partial<MyCashier> = {}): MyCashier => ({
  id: 7, opened_at: '2026-11-25T15:02:00Z', hours_open: 3, expected_total: 3450, max_open_hours: 16, overdue: false, ...over,
});
const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockApiFetch(...args) }));
vi.mock('@/api/client', () => ({ authedFetch: vi.fn() }));
let user: Record<string, unknown>;
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user, refresh: vi.fn() }) }));

const mount = (path = '/payments') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><WarningCenter /></MemoryRouter>
  </QueryClientProvider>,
);
const icon = () => screen.getByRole('button', { name: /warning/ });
const show = (path?: string) => { const view = mount(path); fireEvent.click(icon()); return view; };

describe('WarningCenter', () => {
  beforeEach(() => {
    mine = null; attention = null; received = null;
    user = { id: 1, organization_id: 1, email_verified_at: '2026-01-01T00:00:00.000Z', is_install_operator: false };
    mockApiFetch.mockReset();
  });

  it('shows only the icon and its count until it is pressed, and closes again', () => {
    user.email_verified_at = null;
    mine = open();
    mount();
    expect(icon()).toHaveAccessibleName('2 warnings');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(icon());
    expect(screen.getByRole('dialog', { name: 'Warnings' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Resend verification email' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(icon()).toHaveFocus();
  });

  it('closes when a warning\'s link is followed, and keeps the warning', () => {
    mine = open({ over_threshold: true, pickup_threshold: 10 });
    show();
    fireEvent.click(screen.getByRole('link', { name: 'Close it' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(icon()).toHaveClass('warning-btn--warning');
  });

  it('warns the install operator while admin IP protection is off', async () => {
    user.is_install_operator = true;
    mockApiFetch.mockResolvedValue({ data: { enabled: false, source: 'none' } });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '1 warning' }));
    expect(screen.getByTestId('warning-admin-ip-allowlist')).toHaveTextContent(/not been activated/i);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/security-access-control#admin-ip-allowlist');
  });

  it('has nothing to show once that protection is on', async () => {
    user.is_install_operator = true;
    mockApiFetch.mockResolvedValue({ data: { enabled: true, source: 'database' } });
    const { container } = mount();
    await vi.waitFor(() => expect(mockApiFetch).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('does not ask about that protection for an organization\'s own administrator', () => {
    const { container } = mount();
    expect(mockApiFetch).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it('tells a receiver that a cashier handed them cash and waits for them to confirm', () => {
    received = {
      received_total: 0, deposited_total: 0, holding: 0, waiting: 1, waiting_total: 1200, deposits: [],
      pending: [{ id: 9, session_id: 3, amount: 1200, note: null, created_at: 'x', from_user_id: 10, from_name: 'Ana Ruiz' }],
    };
    show();
    expect(screen.getByTestId('warning-cashier-received')).toHaveTextContent('A cashier handed you 1,200.00 and waits for you to confirm it.');
    expect(screen.getByRole('link', { name: 'Confirm it' })).toHaveAttribute('href', '/cash-reconciliation');
  });

  it('shows nothing to someone with no open cashier and nothing to review', () => {
    const { container } = mount();
    expect(container).toBeEmptyDOMElement();
  });

  it('tells the owner their cashier is open, the cash it expects, and links to close it', () => {
    mine = open();
    show();
    const bar = screen.getByTestId('warning-my-cashier');
    expect(icon()).toHaveClass('warning-btn--info');
    expect(bar).toHaveTextContent('Your cashier has been open since');
    expect(bar).toHaveTextContent('Cash in the drawer: 3,450.00.');
    expect(screen.getByRole('link', { name: 'Close it' })).toHaveAttribute('href', '/cash-reconciliation');
  });

  it('turns the icon red once the cashier is past the allowed hours', () => {
    mine = open({ overdue: true, hours_open: 20 });
    show();
    const bar = screen.getByTestId('warning-my-cashier');
    expect(icon()).toHaveClass('warning-btn--urgent');
    expect(icon()).toHaveAccessibleName('1 warning, urgent');
    expect(bar).toHaveTextContent('open for more than 16 hours');
  });

  it('says when the drawer is over the limit, and that a supervisor has to pick up cash', () => {
    mine = open({ expected_total: 6200, pickup_threshold: 5000, over_threshold: true });
    show();
    expect(screen.getByTestId('warning-my-cashier')).toHaveTextContent('That is over the 5,000.00 limit: ask a supervisor to pick up cash.');
  });

  it('says so more firmly when the limit is strict', () => {
    mine = open({ expected_total: 6200, pickup_threshold: 5000, over_threshold: true, pickup_strict: true });
    show();
    expect(screen.getByTestId('warning-my-cashier')).toHaveTextContent('a supervisor has to pick up cash before you can record more');
  });

  it('asks the owner to confirm a pickup a supervisor recorded', () => {
    mine = open({ pending_pickups: 1, pending_pickups_total: 4000 });
    show();
    expect(screen.getByTestId('warning-my-cashier')).toHaveTextContent('A supervisor recorded a pickup of 4,000.00 that waits for you to confirm.');
    expect(screen.getByRole('link', { name: 'Confirm it' })).toHaveAttribute('href', '/cash-reconciliation');
  });

  it('tells a supervisor who is over the cash limit and who opened with a different amount', () => {
    attention = {
      max_open_hours: 16, awaiting_review: 0, overdue_open: [],
      over_threshold: [{ id: 4, agent_user_id: 11, agent_name: 'Luis Peña', opened_at: 'x', hours_open: 2, cash_on_hand: 5500 }],
      opening_differences: [{ id: 5, agent_user_id: 12, agent_name: null, opened_at: 'x', hours_open: 1, opening_difference: -200 }],
    };
    show();
    expect(screen.getByTestId('warning-cashiers-over-limit')).toHaveTextContent('1 cashier holds more than the cash limit: Luis Peña.');
    expect(screen.getByTestId('warning-cashiers-opened-different')).toHaveTextContent('1 cashier was opened with a different amount than it was closed with: #12.');
  });

  it('drops the link on the cashier page itself', () => {
    mine = open();
    show('/cash-reconciliation');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('tells a supervisor who left a cashier open and how many counts wait for a review', () => {
    attention = {
      max_open_hours: 16, awaiting_review: 2,
      overdue_open: [{ id: 3, agent_user_id: 10, agent_name: 'Ana Ruiz', opened_at: 'x', hours_open: 30 }],
    };
    show();
    expect(icon()).toHaveClass('warning-btn--urgent');
    expect(screen.getByTestId('warning-cashiers-overdue')).toHaveTextContent('1 cashier has been open for more than 16 hours: Ana Ruiz.');
    expect(screen.getByTestId('warning-cashier-counts')).toHaveTextContent('2 counts did not match and wait for a review.');
    expect(screen.queryByTestId('warning-my-cashier')).not.toBeInTheDocument();
  });

  it('does not list a supervisor\'s own overdue cashier twice', () => {
    mine = open({ id: 3, overdue: true });
    attention = { max_open_hours: 16, awaiting_review: 0, overdue_open: [{ id: 3, agent_user_id: 1, agent_name: 'Me', opened_at: 'x', hours_open: 30 }] };
    show();
    expect(screen.getByTestId('warning-my-cashier')).toBeInTheDocument();
    expect(screen.queryByTestId('warning-cashiers-overdue')).not.toBeInTheDocument();
  });
});

describe('SignOutWithCashierDialog', () => {
  it('offers to go to the cashier, sign out anyway or stay', () => {
    const go = vi.fn(); const out = vi.fn(); const cancel = vi.fn();
    render(<SignOutWithCashierDialog onGoToCashier={go} onSignOut={out} onCancel={cancel} />);
    expect(screen.getByRole('dialog', { name: 'Close your cashier first?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to my cashier' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Go to my cashier' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign out anyway' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect([go.mock.calls.length, out.mock.calls.length, cancel.mock.calls.length]).toEqual([1, 1, 1]);
  });
});
