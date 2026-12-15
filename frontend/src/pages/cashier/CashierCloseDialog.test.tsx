import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CashierCloseDialog } from './CashierCloseDialog';

const authedFetch = vi.fn();
vi.mock('@/api/client', () => ({ authedFetch: (...args: unknown[]) => authedFetch(...args) }));

const closed = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ data }) });
const show = (props: Partial<React.ComponentProps<typeof CashierCloseDialog>> = {}) => {
  const onClose = vi.fn();
  const onClosed = vi.fn();
  render(<CashierCloseDialog sessionId={7} expected={1400} onClose={onClose} onClosed={onClosed} {...props} />);
  return { onClose, onClosed };
};
const count = (value: string) => {
  fireEvent.change(screen.getByLabelText('Cash counted in the drawer'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Close Cashier' }));
};

describe('CashierCloseDialog', () => {
  beforeEach(() => { authedFetch.mockReset(); });

  it('explains that closing is only a count and the money stays in the drawer', () => {
    show();
    expect(screen.getByText('Count the cash in your drawer.')).toBeInTheDocument();
    expect(screen.getByText(/Leave the money in the drawer. Closing is only a count/)).toBeInTheDocument();
    expect(screen.getByText('The drawer should hold $1,400.00.')).toBeInTheDocument();
  });

  it('does not show what the drawer should hold when closing someone else\'s cashier', () => {
    show({ expected: undefined });
    expect(screen.queryByText(/The drawer should hold/)).not.toBeInTheDocument();
  });

  it('a count that matched: says it is approved and what stays in the drawer', async () => {
    authedFetch.mockResolvedValue(closed({ status: 'approved', counted_total: '1400.00', variance: '0.00' }));
    const { onClose, onClosed } = show();
    count('1400');
    expect(await screen.findByRole('status')).toHaveTextContent('Your count matched. The close is approved.');
    expect(authedFetch).toHaveBeenCalledWith('/api/v1/cash-reconciliation/sessions/7/close', expect.objectContaining({ method: 'POST', body: JSON.stringify({ counted_total: 1400 }) }));
    expect(screen.getByText('$1,400.00 stays in your drawer.')).toBeInTheDocument();
    expect(screen.getByText(/count the drawer again/)).toBeInTheDocument();
    expect(onClosed).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('a count that is short or over: says by how much and that a supervisor reviews it', async () => {
    authedFetch.mockResolvedValue(closed({ status: 'closed', counted_total: '1350.00', variance: '-50.00' }));
    show();
    count('1350');
    expect(await screen.findByRole('status')).toHaveTextContent('Your count is $50.00 short. A supervisor will review it.');
  });

  it('asks for the count, and shows why the server refused', async () => {
    const { onClosed } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Close Cashier' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the cash you counted in the drawer.');
    expect(authedFetch).not.toHaveBeenCalled();
    authedFetch.mockResolvedValue({ ok: false, status: 422, json: async () => ({ error: { message: 'A cash pickup is still waiting to be confirmed; confirm or cancel it before closing' } }) });
    count('1400');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('still waiting to be confirmed'));
    expect(onClosed).not.toHaveBeenCalled();
  });
});
