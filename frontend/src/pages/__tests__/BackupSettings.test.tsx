// =============================================================================
// VigaBSS 5.0 — BackupSettings page tests
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { BackupSettings } from '../BackupSettings';

const mockApiGet = vi.fn();
const mockApiPut = vi.fn();
const mockApiPost = vi.fn();
vi.mock('@/api/client', () => ({
  // Pages reach the API through authedFetch (FE-20); pass it to the stubbed fetch.
  authedFetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
  api: {
    GET: (...args: unknown[]) => mockApiGet(...args),
    PUT: (...args: unknown[]) => mockApiPut(...args),
    POST: (...args: unknown[]) => mockApiPost(...args),
  },
  tokenStore: { getAccess: () => 'tok', setAccess: vi.fn(), getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn() },
}));

const SETTINGS = {
  remote_enabled: true,
  provider: 'minio',
  bucket: 'vigabss-backups',
  region: 'us-east-1',
  endpoint: 'http://192.168.1.50:9000',
  prefix: 'db-backups/',
  access_key: 'minio-key',
  secret_configured: true,
  last_test_at: '2026-07-16T10:00:00.000Z',
  last_test_status: 'success',
  last_test_error: null,
  env_configured: false,
  effective_source: 'settings',
};

const RUN = {
  id: 1, trigger_source: 'scheduled', status: 'success', filename: 'vigabss_2026-07-17.sql.gz',
  size_bytes: 2 * 1024 * 1024, remote_status: 'uploaded', remote_url: 'http://x/y',
  error_message: null, started_at: '2026-07-17T03:00:00.000Z', finished_at: '2026-07-17T03:00:30.000Z',
};

function installGets({ settings = SETTINGS, runs = [RUN], files = [{ filename: 'vigabss_2026-07-17.sql.gz', size_bytes: 2 * 1024 * 1024, modified_at: '2026-07-17T03:00:30.000Z' }] } = {}) {
  mockApiGet.mockImplementation((path: string) => {
    if (path === '/backup-settings')
      return Promise.resolve({
        data: { data: { settings, schedule: { cron_expression: '0 3 * * *', is_enabled: 1, last_run_at: '2026-07-16T03:00:00.000Z', last_status: 'success', next_run_at: '2026-07-18T03:00:00.000Z' }, latest_run: runs[0] ?? null } },
        error: undefined,
      });
    if (path === '/backup-settings/runs')
      return Promise.resolve({ data: { data: { runs, files } }, error: undefined });
    return Promise.resolve({ data: {}, error: undefined });
  });
}

/**
 * Wait until the form has actually been hydrated from the fetched settings.
 *
 * The save tests used to wait only for the bucket input to show its value. That
 * flaked on CI — never locally: 15 isolated runs and 6 full-suite runs here were
 * clean, while GitHub's slower runners failed it repeatedly (it cost a main
 * rerun on #527 and again on #564). The recorded failure was always the same
 * shape: the PUT body carried `remote_enabled: false`, the INITIAL form state,
 * even though SETTINGS says true — i.e. Save fired against a form the hydrating
 * effect had not finished populating.
 *
 * Rather than wait on one field and hope the rest of the commit landed with it,
 * assert the field the failure actually reported. remote_enabled starts false
 * and the fixture sets it true, so a checked box proves the hydration effect ran
 * — the bucket value alone never did, because '' → 'vigabss-backups' can be
 * observed from a different commit than the checkbox flip.
 *
 * NOTE: this is a hardening of the wait, not a root-cause fix. I could not
 * reproduce the failure locally, so the exact interleaving that lets the click
 * see a stale form is still unidentified.
 */
async function waitForFormHydrated() {
  await waitFor(() => {
    expect(screen.getByDisplayValue('vigabss-backups')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { checked: true })).toBeInTheDocument();
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <BackupSettings />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('BackupSettings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installGets();
  });

  it('renders schedule, saved destination, and run history', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByText(/Database Backups/)).toBeInTheDocument());
    expect(await screen.findByText(/Every day at 03:00/)).toBeInTheDocument();
    expect(await screen.findByDisplayValue('vigabss-backups')).toBeInTheDocument();
    // The filename shows in BOTH the runs table and the local-files table.
    expect((await screen.findAllByText('vigabss_2026-07-17.sql.gz')).length).toBe(2);
    expect(screen.getAllByText('uploaded').length).toBeGreaterThan(0);
    // 2 MB run + identical local file size both render
    expect(screen.getAllByText('2.0 MB').length).toBeGreaterThan(0);
  });

  it('masks the saved secret and OMITS secret_key when saving with the field blank', async () => {
    mockApiPut.mockResolvedValue({ data: { data: SETTINGS }, error: undefined });
    renderPage();
    await waitForFormHydrated();

    const secretInput = screen.getByPlaceholderText(/saved — leave blank to keep/);
    expect(secretInput).toHaveValue('');

    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mockApiPut).toHaveBeenCalledTimes(1));
    const body = (mockApiPut.mock.calls[0][1] as { body: Record<string, unknown> }).body;
    expect(body).not.toHaveProperty('secret_key');
    expect(body).toMatchObject({ bucket: 'vigabss-backups', provider: 'minio' });
  });

  it('a Save clicked the moment the saved settings render sends those settings', async () => {
    // The mutation used to read `form` from its closure, and TanStack Query
    // swaps in a new mutationFn only in an effect after the render. A click
    // between the commit and that effect (seen on the slower CI runner) sent
    // the blank defaults. Click from a MutationObserver, which runs right
    // after the commit and before passive effects.
    mockApiPut.mockResolvedValue({ data: { data: SETTINGS }, error: undefined });
    const { container } = renderPage();
    let clicked = false;
    const observer = new MutationObserver(() => {
      const bucket = container.querySelector('input[placeholder="vigabss-backups"]') as HTMLInputElement | null;
      if (clicked || bucket?.value !== 'vigabss-backups') return;
      clicked = true;
      (screen.getByText('Save') as HTMLButtonElement).click();
    });
    observer.observe(container, { subtree: true, childList: true, attributes: true, characterData: true });
    try {
      await waitFor(() => expect(mockApiPut).toHaveBeenCalledTimes(1));
    } finally {
      observer.disconnect();
    }
    const body = (mockApiPut.mock.calls[0][1] as { body: Record<string, unknown> }).body;
    expect(body).toMatchObject({ bucket: 'vigabss-backups', provider: 'minio', remote_enabled: true });
  });

  it('sends a typed secret on save', async () => {
    mockApiPut.mockResolvedValue({ data: { data: SETTINGS }, error: undefined });
    renderPage();
    await waitForFormHydrated();

    fireEvent.change(screen.getByPlaceholderText(/saved — leave blank to keep/), { target: { value: 'new-secret' } });
    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(mockApiPut).toHaveBeenCalledTimes(1));
    const body = (mockApiPut.mock.calls[0][1] as { body: Record<string, unknown> }).body;
    expect(body.secret_key).toBe('new-secret');
  });

  it('shows the failure message when the connection test fails', async () => {
    mockApiPost.mockResolvedValue({
      data: { data: { success: false, source: 'settings', error: 'HTTP 403 — AccessDenied' } },
      error: undefined,
    });
    renderPage();
    await waitFor(() => expect(screen.getByText('Test connection')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Test connection'));
    await waitFor(() => expect(screen.getByText(/Connection test failed/)).toBeInTheDocument());
    expect(screen.getByText(/AccessDenied/)).toBeInTheDocument();
  });

  it('triggers a manual backup via Run now', async () => {
    mockApiPost.mockResolvedValue({ data: { data: { started: true } }, error: undefined });
    renderPage();
    await waitFor(() => expect(screen.getByText(/Run backup now/)).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Run backup now/));
    await waitFor(() => expect(mockApiPost).toHaveBeenCalledWith('/backup-settings/run-now', {}));
  });

  it('disables Test connection while the form has unsaved edits, with a hint', async () => {
    renderPage();
    const bucket = await screen.findByDisplayValue('vigabss-backups');
    const testBtn = screen.getByText('Test connection');
    expect(testBtn).not.toBeDisabled();

    fireEvent.change(bucket, { target: { value: 'edited-bucket' } });
    expect(testBtn).toBeDisabled();
    expect(screen.getByText(/save first; the test runs against the saved destination/)).toBeInTheDocument();
  });

  it('shows an error when the test request itself fails (network/HTTP)', async () => {
    mockApiPost.mockRejectedValue(new Error('boom'));
    renderPage();
    await waitFor(() => expect(screen.getByText('Test connection')).toBeInTheDocument());
    fireEvent.click(screen.getByText('Test connection'));
    await waitFor(() => expect(screen.getByText(/Connection test request failed|boom/)).toBeInTheDocument());
  });

  it('clears a stale fixed endpoint when switching away from GCS', async () => {
    renderPage();
    await screen.findByDisplayValue('vigabss-backups');
    const select = screen.getByDisplayValue('MinIO / self-hosted');

    fireEvent.change(select, { target: { value: 'gcs' } });
    expect(screen.getByDisplayValue('https://storage.googleapis.com')).toBeInTheDocument();

    fireEvent.change(select, { target: { value: 'custom' } });
    // The GCS endpoint must not stick to a provider without a fixed endpoint.
    expect(screen.queryByDisplayValue('https://storage.googleapis.com')).toBeNull();
  });

  it('downloads a backup file with the bearer token via blob anchor', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(new Blob(['gz'])),
    });
    vi.stubGlobal('fetch', fetchSpy);
    // jsdom has no createObjectURL/revokeObjectURL — assign, don't spy.
    URL.createObjectURL = vi.fn(() => 'blob:x') as never;
    URL.revokeObjectURL = vi.fn() as never;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    renderPage();
    const btn = (await screen.findAllByTitle(/Download this backup file/))[0];
    fireEvent.click(btn);

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const [url] = fetchSpy.mock.calls[0];
    // authedFetch attaches the token and refreshes on 401 (FE-20; its own tests).
    expect(url).toBe('/api/v1/backup-settings/download/vigabss_2026-07-17.sql.gz');
    await waitFor(() => expect(clickSpy).toHaveBeenCalled());

    clickSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('surfaces a download failure inline', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }));
    renderPage();
    const btn = (await screen.findAllByTitle(/Download this backup file/))[0];
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByText(/Download failed \(403\)/)).toBeInTheDocument());
    vi.unstubAllGlobals();
  });

  it('warns when no off-site destination is configured at all', async () => {
    installGets({ settings: { ...SETTINGS, remote_enabled: false, secret_configured: false, effective_source: 'none' }, runs: [], files: [] });
    renderPage();
    await waitFor(() => expect(screen.getByText(/backups stay on this server only/)).toBeInTheDocument());
  });
});
