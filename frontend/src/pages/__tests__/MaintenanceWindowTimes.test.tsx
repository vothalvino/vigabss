// A maintenance window is typed and shown in local time and sent in UTC,
// which is what the alert engine compares with. Tests run in Mexico City.
import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { localInputToUtc, utcToLocalInput } from '@/lib/dates';
import { MaintenanceWindowList } from '../MaintenanceWindowList';

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn(), DELETE: vi.fn() }));
vi.mock('@/api/client', () => ({ api: mocks }));

const saved = {
  id: 7, name: 'Tower work', description: null, device_id: null, site_id: null, is_recurring: false, status: 'scheduled',
  starts_at: '2027-01-15T04:00:00.000Z', ends_at: '2027-01-15T06:30:00.000Z',
};

beforeEach(async () => {
  vi.clearAllMocks();
  await i18n.changeLanguage('en');
  mocks.GET.mockResolvedValue({ data: { data: [saved], meta: { total: 1, page: 1, limit: 25 } } });
  mocks.POST.mockResolvedValue({ data: {} });
  mocks.PUT.mockResolvedValue({ data: {} });
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <MaintenanceWindowList />
    </QueryClientProvider>,
  );
}
const times = (c: HTMLElement) => [...c.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')];

it('sends 3 PM in Mexico City as 21:00 UTC', async () => {
  const { container } = renderPage();
  await screen.findByText('Tower work');
  fireEvent.click(screen.getByRole('button', { name: /New Maintenance Window/ }));
  fireEvent.change(container.querySelector('form input:not([type])')!, { target: { value: 'Fiber splice' } });
  const [from, to] = times(container);
  fireEvent.change(from, { target: { value: '2027-01-15T15:00' } });
  fireEvent.change(to, { target: { value: '2027-01-15T18:30' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mocks.POST).toHaveBeenCalled());
  expect(mocks.POST.mock.calls[0][1].body).toMatchObject({ starts_at: '2027-01-15 21:00:00', ends_at: '2027-01-16 00:30:00' });
});

it('lists and edits a window in local time, and saving it untouched keeps its times', async () => {
  const { container } = renderPage();
  expect(await screen.findByText(/14 ene 2027, 22:00:00/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(times(container).map(i => i.value)).toEqual(['2027-01-14T22:00', '2027-01-15T00:30']);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(mocks.PUT).toHaveBeenCalled());
  expect(mocks.PUT.mock.calls[0][1].body).toMatchObject({ starts_at: '2027-01-15 04:00:00', ends_at: '2027-01-15 06:30:00' });
});

it('an empty or broken time stays empty', () => {
  expect(utcToLocalInput(null)).toBe('');
  expect(localInputToUtc('')).toBe('');
});
