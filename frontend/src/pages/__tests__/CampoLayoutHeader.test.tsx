// Field mode header: who is signed in, never the title twice.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CampoLayout } from '../campo/CampoLayout';

let user: Record<string, unknown> = {};
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user, logout: vi.fn() }) }));

const mount = () => render(<MemoryRouter><CampoLayout /></MemoryRouter>);
const header = () => screen.getByRole('banner');

describe('Field mode header', () => {
  it('shows the name, with "Field mode" once under it', () => {
    user = { id: 1, role: 'admin', name: 'Ana Ruiz', email: 'ana@example.com' };
    mount();
    expect(header()).toHaveTextContent('Ana Ruiz');
    expect(header().textContent?.match(/Field mode/g)).toHaveLength(1);
  });

  it('shows the email when the account has no name', () => {
    user = { id: 1, role: 'admin', name: '', email: 'ana@example.com' };
    mount();
    expect(header()).toHaveTextContent('ana@example.com');
    expect(header().textContent?.match(/Field mode/g)).toHaveLength(1);
  });

  it('with neither, says "Field mode" once', () => {
    user = { id: 1, role: 'admin' };
    mount();
    expect(header().textContent?.match(/Field mode/g)).toHaveLength(1);
  });
});
