import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { IpRestrictedField } from '../IpRestrictedField';

const GET = vi.fn();
vi.mock('@/api/client', () => ({ api: { GET: (...a: unknown[]) => GET(...a) } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { name?: string }) => (opts?.name ? `${key}:${opts.name}` : key) }),
}));

function renderField(checked: boolean, onChange = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><IpRestrictedField checked={checked} onChange={onChange} /></QueryClientProvider>);
  return onChange;
}

describe('IpRestrictedField', () => {
  beforeEach(() => GET.mockReset());

  it('asks for nothing until it is ticked', () => {
    const onChange = renderField(false);
    expect(GET).not.toHaveBeenCalled();
    expect(screen.queryByRole('note')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('lists the addresses of this server and each standby once ticked', async () => {
    GET.mockResolvedValue({ data: { data: { servers: [
      { role: 'main', name: 'bss.example.com', addresses: ['203.0.113.10'] },
      { role: 'standby', name: 'second site', addresses: ['198.51.100.7'] },
      { role: 'standby', name: 'new one', addresses: [] },
    ] } } });
    renderField(true);
    expect(await screen.findByText('203.0.113.10')).toBeTruthy();
    expect(screen.getByText('198.51.100.7')).toBeTruthy();
    expect(screen.getByText('ipRestricted.notConnected')).toBeTruthy();
    expect(screen.queryByText('ipRestricted.noStandby')).toBeNull();
    expect(GET).toHaveBeenCalledWith('/settings/server-addresses', {});
  });

  it('says so when there is no standby yet', async () => {
    GET.mockResolvedValue({ data: { data: { servers: [{ role: 'main', name: 'bss.example.com', addresses: ['203.0.113.10'] }] } } });
    renderField(true);
    expect(await screen.findByText('ipRestricted.noStandby')).toBeTruthy();
  });
});
