// Service areas are created and edited on the Coverage Zones page. Before,
// an area could only be made through the API, and the page needs one to exist.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';

const mockApiFetch = vi.fn();
vi.mock('@/api/apiFetch', () => ({ apiFetch: (...args: unknown[]) => mockApiFetch(...args) }));
vi.mock('@/api/client', () => ({ authedFetch: vi.fn() }));
let role = 'admin';
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, role, permissions: role === 'admin' ? [] : ['service_areas.view', 'coverage_zones.view'] } }) }));

vi.mock('@/components/MapTiles', () => ({ MapTiles: () => <div data-testid="tiles" /> }));
let mapClick: ((e: { latlng: { lat: number; lng: number } }) => void) | null = null;
const fitBounds = vi.fn();
vi.mock('react-leaflet', () => ({
  MapContainer: ({ children }: { children: React.ReactNode }) => <div data-testid="map">{children}</div>,
  useMap: () => ({ fitBounds }),
  useMapEvents: (h: { click?: (e: { latlng: { lat: number; lng: number } }) => void }) => { mapClick = h.click ?? null; return null; },
  Polygon: ({ children, ...rest }: { children?: React.ReactNode; 'data-testid'?: string }) => <div data-testid={rest['data-testid'] ?? 'shape'}>{children}</div>,
  Polyline: () => null,
  CircleMarker: () => <div data-testid="corner" />,
  Tooltip: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

import { authedFetch } from '@/api/client';
import { CoverageZoneMap } from '../../CoverageZoneMap';

const square = { type: 'Polygon', coordinates: [[[-99.2, 19.3], [-99.1, 19.3], [-99.1, 19.4], [-99.2, 19.4], [-99.2, 19.3]]] };
let areas: unknown[];
const writes = () => mockApiFetch.mock.calls.filter(([, init]) => init?.method);

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CoverageZoneMap />
    </QueryClientProvider>,
  );
}

function drawTriangle() {
  fireEvent.click(screen.getByRole('button', { name: /Draw Polygon/ }));
  for (const [lng, lat] of [[-99.2, 19.3], [-99.1, 19.3], [-99.15, 19.4]]) act(() => mapClick!({ latlng: { lat, lng } }));
  expect(screen.getAllByTestId('corner')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: /Complete Polygon/ }));
}

beforeEach(async () => {
  vi.clearAllMocks();
  role = 'admin';
  await i18n.changeLanguage('en');
  areas = [];
  mockApiFetch.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method) return Promise.resolve({ data: { id: 7, name: 'North', status: 'planned', color: '#3B82F6', boundary: square } });
    return Promise.resolve({ data: path.startsWith('/service-areas') ? areas : [] });
  });
});

describe('service areas on the Coverage Zones page', () => {
  it('creates an area from a polygon drawn on the map, with no area existing yet', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'New area' }));
    // No boundary yet: the form says so and refuses to save.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'North' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Draw the area's boundary/);
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    drawTriangle();
    fireEvent.click(screen.getByRole('button', { name: 'New area' }));
    expect(screen.getByText('Boundary drawn: 3 corners.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' North ' } });
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'active' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [path, init] = writes()[0];
    expect(path).toBe('/service-areas');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ name: 'North', status: 'active', color: '#3B82F6' });
    // The corners are the places clicked on the map, as longitude then latitude.
    expect(body.boundary.coordinates[0].slice(0, 3)).toEqual([[-99.2, 19.3], [-99.1, 19.3], [-99.15, 19.4]]);
    expect(body.boundary.type).toBe('Polygon');
    // Three corners and the closing point.
    expect(body.boundary.coordinates[0]).toHaveLength(4);
    expect(body.boundary.coordinates[0][0]).toEqual(body.boundary.coordinates[0][3]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('edits the selected area and leaves its boundary alone unless a new one is drawn', async () => {
    areas = [{ id: 7, name: 'North', status: 'planned', color: '#112233', description: 'Old', boundary: square }];
    renderPage();
    await screen.findByRole('option', { name: 'North' });
    expect(screen.queryByRole('button', { name: 'Edit area' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '7' } });
    // The area's own outline is drawn.
    await waitFor(() => expect(screen.getByTestId('area-outline')).toBeInTheDocument());
    // Over a real map, framed on the area.
    expect(screen.getByTestId('tiles')).toBeInTheDocument();
    expect(fitBounds).toHaveBeenLastCalledWith([[19.3, -99.2], [19.4, -99.1]], expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Edit area' }));
    expect(screen.getByLabelText('Name')).toHaveValue('North');
    expect(screen.getByText(/The boundary stays as it is/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'New text' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    const [path, init] = writes()[0];
    expect(path).toBe('/service-areas/7');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body)).toEqual({ name: 'North', description: 'New text', status: 'planned', color: '#112233' });
  });

  it('shows the server\'s refusal in the form', async () => {
    mockApiFetch.mockImplementation((_path: string, init?: { method?: string }) => (init?.method
      ? Promise.reject(new Error('boundary ring must be closed'))
      : Promise.resolve({ data: [] })));
    renderPage();
    await screen.findByRole('button', { name: 'New area' });
    drawTriangle();
    fireEvent.click(screen.getByRole('button', { name: 'New area' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'North' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('boundary ring must be closed');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a polygon drawn before New Zone is the new zone\'s boundary', async () => {
    areas = [{ id: 7, name: 'North', status: 'planned', color: null, boundary: square }];
    renderPage();
    await screen.findByRole('option', { name: 'North' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '7' } });
    drawTriangle();
    fireEvent.click(await screen.findByRole('button', { name: /New Zone/ }));
    expect(screen.queryByText(/Close this modal and draw a polygon/)).not.toBeInTheDocument();
    fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'ZZ zone' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$|Create/ }));
    await waitFor(() => expect(authedFetch).toHaveBeenCalled());
    const [path, init] = vi.mocked(authedFetch).mock.calls[0] as [string, { method: string; body: string }];
    expect(path).toBe('/api/v1/coverage-zones');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body).boundary.coordinates[0]).toHaveLength(4);
  });

  it('offers neither button to someone who can only view', async () => {
    role = 'viewer';
    areas = [{ id: 7, name: 'North', status: 'planned', color: null, boundary: square }];
    renderPage();
    await screen.findByRole('option', { name: 'North' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '7' } });
    expect(screen.queryByRole('button', { name: 'New area' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit area' })).not.toBeInTheDocument();
  });
});
