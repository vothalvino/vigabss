// Tabs of a page that took in another page: each needs the permission its
// old page did, and the open tab is in the address.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { InPageTabs } from '../InPageTabs';

let permissions: string[] = [];
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role: 'viewer', permissions } }) }));

function Address() { const l = useLocation(); return <output>{l.pathname + l.search}</output>; }
function renderTabs(at = '/payments') {
  return render(
    <MemoryRouter initialEntries={[at]}>
      <InPageTabs label="Payments" tabs={[
        { id: 'payments', label: 'Payments', permissions: ['payments.view'], render: () => <p>payment list</p> },
        { id: 'transactions', label: 'Gateway transactions', permissions: ['payment_transactions.view'], render: () => <p>transaction list</p> },
      ]} />
      <Address />
    </MemoryRouter>,
  );
}

describe('InPageTabs', () => {
  it('opens the first tab, and a click puts the tab in the address', () => {
    permissions = ['payments.view', 'payment_transactions.view'];
    renderTabs();
    expect(screen.getByText('payment list')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Gateway transactions' }));
    expect(screen.getByText('transaction list')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('/payments?tab=transactions');
  });

  it('opens the tab named in the address, which is where the old page redirects', () => {
    permissions = ['payments.view', 'payment_transactions.view'];
    renderTabs('/payments?tab=transactions');
    expect(screen.getByText('transaction list')).toBeInTheDocument();
  });

  it('shows only the tabs the user may open, with no tab bar for a single one', () => {
    permissions = ['payment_transactions.view'];
    renderTabs();
    expect(screen.getByText('transaction list')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });
});
