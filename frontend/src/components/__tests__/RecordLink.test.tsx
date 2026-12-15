import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RecordLink } from '../RecordLink';

let user: { role: string; permissions?: string[] } = { role: 'support', permissions: [] };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user }) }));

function show(node: React.ReactNode) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

describe('RecordLink', () => {
  it('links the name to the record page for someone who may open it', () => {
    user = { role: 'support', permissions: ['clients.view'] };
    show(<RecordLink kind="client" id={33} name="North Bakery" />);
    expect(screen.getByRole('link', { name: 'North Bakery' })).toHaveAttribute('href', '/clients/33');
  });

  it('shows plain text, with no link, for someone who may not open the page', () => {
    user = { role: 'support', permissions: ['tickets.view'] };
    show(<RecordLink kind="client" id={33} name="North Bakery" />);
    expect(screen.getByText('North Bakery')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('falls back to the number when the name is not known', () => {
    user = { role: 'support', permissions: ['contracts.view'] };
    show(<RecordLink kind="contract" id={15} />);
    expect(screen.getByRole('link', { name: '#15' })).toHaveAttribute('href', '/contracts/15');
  });

  it('shows a dash when the row names no record', () => {
    show(<RecordLink kind="device" id={null} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
});
