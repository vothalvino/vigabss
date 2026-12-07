// =============================================================================
// VigaBSS 5.0 — Settings / Version tab
// =============================================================================
// The tab answers "what am I running?", which had no home in the product: the
// update banner only appears when an update IS available AND the check is
// switched on, so an operator with neither condition true saw nothing at all
// and could not tell working-and-quiet from broken.
//
// The property under test is the ROLE GATE. GET /system/version 404s anyone who
// is not the legacy users.role='admin', so showing a tenant admin the tab would
// guarantee an error page — the exact "visible button that 403s" failure this
// codebase keeps producing. A test that only checked "the tab renders for an
// admin" would not catch that.
// =============================================================================

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { Settings } from '../Settings';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

let currentRole = 'admin';
// Backend-resolved: role alone cannot identify the install operator.
let currentIsOperator = true;
vi.mock('@/auth/AuthContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/auth/AuthContext')>()),
  useAuth: () => ({
    user: {
      id: 1, email: 'u@test.com', name: 'U', role: currentRole,
      is_install_operator: currentIsOperator,
      organization_id: 1, is_active: true, email_verified_at: null, twofa_enabled: false,
    },
    loading: false, initialized: true,
    login: vi.fn(), logout: vi.fn(), refresh: vi.fn(), switchOrganization: vi.fn(),
  }),
}));

vi.mock('@/api/client', () => ({
  api: { GET: vi.fn() },
  tokenStore: {
    getAccess: () => 'test-token', setAccess: vi.fn(),
    getRefresh: () => null, setRefresh: vi.fn(), clear: vi.fn(),
  },
  authedFetch: vi.fn().mockImplementation(
    (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
  ),
}));

const VERSION = {
  release_version: '0.1.0-alpha.64',
  running_sha: 'abcdef1234567890',
  latest_sha: '99999992222222',
  update_available: true,
  check_enabled: true,
  checked_at: '2026-08-01T00:00:00.000Z',
};

const DEPLOY = { request: null, agent_alive: false, agent_last_seen_at: null, agent_hostname: null };

function respondWith(over: Record<string, unknown> = {}, deploy: Record<string, unknown> = {}) {
  mockFetch.mockImplementation(async (url: string) => {
    if (String(url).includes('/system/version')) {
      return { ok: true, status: 200, json: async () => ({ data: { ...VERSION, ...over } }) };
    }
    if (String(url).includes('/system/deploy')) {
      return { ok: true, status: 200, json: async () => ({ data: { ...DEPLOY, ...deploy } }) };
    }
    return { ok: true, status: 200, json: async () => ({ data: [] }) };
  });
}

function renderSettings() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter><Settings /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  currentRole = 'admin';
  currentIsOperator = true;
  respondWith();
});

describe('the tab is install-operator only', () => {
  it('is offered to the legacy admin', () => {
    renderSettings();
    expect(screen.getByRole('button', { name: /Version/i })).toBeInTheDocument();
  });

  it.each([['manager'], ['technician'], ['billing'], ['support'], ['readonly']])(
    'is hidden from a %s', (role) => {
      currentRole = role;
      currentIsOperator = false;
      renderSettings();
      expect(screen.queryByRole('button', { name: /Version/i })).not.toBeInTheDocument();
    },
  );

  // The regression that matters: a TENANT admin carries role='admin' too, so
  // the old exact-role check offered them a tab whose endpoint 404s them.
  it('is hidden from a tenant admin — same legacy role, not the operator', () => {
    currentRole = 'admin';
    currentIsOperator = false;
    renderSettings();
    expect(screen.queryByRole('button', { name: /Version/i })).not.toBeInTheDocument();
  });

  it('does not request /system/version for a non-operator', async () => {
    // The endpoint 404s them. Asking anyway would put an error in their console
    // and advertise that the route exists.
    currentRole = 'manager';
    currentIsOperator = false;
    renderSettings();
    await waitFor(() => {
      expect(mockFetch.mock.calls.some(([u]) => String(u).includes('/system/version'))).toBe(false);
    });
  });
});

describe('what it shows', () => {
  it('reports the semantic release separately from the build commit', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText('0.1.0-alpha.64')).toBeInTheDocument();
    expect(screen.getAllByText('Alpha').some((el) => el.className === 'vigabss-brand__channel')).toBe(true);
    expect(screen.getByText('abcdef1')).toBeInTheDocument();
  });

  it('reports the running commit, shortened', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText('abcdef1')).toBeInTheDocument();
  });

  it('says up to date when the commits match', async () => {
    respondWith({ latest_sha: 'abcdef1234567890', update_available: false });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/^Up to date$/i)).toBeInTheDocument();
  });

  it.each([
    ['running build commit', { running_sha: null }],
    ['latest main commit', { latest_sha: null }],
  ])('does not claim to be up to date when the %s is unknown', async (_label, missing) => {
    respondWith({ ...missing, update_available: false });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));

    expect(await screen.findByText(/Unable to compare this build with the latest one/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Up to date$/i)).not.toBeInTheDocument();
  });

  it('flags an available update', async () => {
    // No longer asserts a CLI command alongside it: the agent installs itself
    // with the deploy now, so the panel offers the Update button rather than
    // instructions. The command is still in docs/deployment.md for anyone whose
    // host has no systemd.
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/newer build is available/i)).toBeInTheDocument();
  });

  it('explains how to switch the check OFF, since on is now the default', async () => {
    // The disabled state is the DEFAULT, so this is the first thing most
    // operators will see. It has to say what to do, not just "Disabled".
    respondWith({ check_enabled: false, latest_sha: null, update_available: false, checked_at: null });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/Disabled/i)).toBeInTheDocument();
    expect(screen.getByText('VIGABSS_UPDATE_CHECK=0')).toBeInTheDocument();
  });

  it('hides the upstream rows entirely when the check is off', async () => {
    // Showing "Latest build: —" would imply a failed check rather than one
    // that was never made.
    respondWith({ check_enabled: false, latest_sha: null, update_available: false, checked_at: null });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    await screen.findByText(/Disabled/i);
    expect(screen.queryByText(/Latest build/i)).not.toBeInTheDocument();
  });

  it('says so plainly when the image carries no commit stamp', async () => {
    // A locally-built image. Showing "—" alone would read as a bug.
    respondWith({ running_sha: null });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/not built by CI/i)).toBeInTheDocument();
  });
});


// ---------------------------------------------------------------------------
// The deploy panel
// ---------------------------------------------------------------------------
// The Update button only appears once a host agent has checked in — that is the
// whole security design (#611): the container can only insert a row, and a root
// systemd timer outside Docker services it. So the state an operator sees FIRST,
// before installing anything, is the no-agent state — and if that renders as
// nothing at all, the feature looks broken rather than unconfigured.
//
// This panel was shipped untested. Reported as "no update button yet", which is
// correct behaviour; these assert that the alternative is actually shown.

describe('deploy panel — before the agent is installed', () => {
  it('does not offer a button that would 503', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    await screen.findByText(/Installed version/i);
    expect(screen.queryByRole('button', { name: /Update now/i })).not.toBeInTheDocument();
  });

  it('says the agent is pending rather than showing nothing', async () => {
    // The units are installed by redeploy now, so there is no command list to
    // show — but an empty panel would read as broken, which is the complaint
    // that produced this whole thread.
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/has not reported in/i)).toBeInTheDocument();
  });

  it('names the command that turns the agent on', async () => {
    // Reported from a new server: the message named only a log command, so
    // there was no way to tell how to turn updates on.
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/run this once on the server: sudo redeploy/i)).toBeInTheDocument();
  });

  it('names the one command that diagnoses a stuck agent', async () => {
    // If it never checks in, this is the single line that says why — which is
    // what was missing when the agent was calling a compose service that did
    // not exist.
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/journalctl -u vigabss-deploy-agent/)).toBeInTheDocument();
  });

  it('explains WHY there is an agent rather than a direct button', async () => {
    // Without this the indirection reads as busywork.
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/never given permission to restart/i)).toBeInTheDocument();
  });
});

describe('deploy panel — once the agent is alive', () => {
  it('offers the button', async () => {
    respondWith({}, { agent_alive: true, agent_last_seen_at: '2026-08-01T00:00:00.000Z' });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByRole('button', { name: /Update now/i })).toBeInTheDocument();
  });

  it('disables it while a deploy is already running', async () => {
    respondWith({}, {
      agent_alive: true,
      request: { id: 1, status: 'running', requested_at: '2026-08-01T00:00:00.000Z', started_at: null, finished_at: null, exit_code: null, output_tail: null },
    });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    const btn = await screen.findByRole('button', { name: /Deploy in progress/i });
    expect(btn).toBeDisabled();
  });

  it('shows the output tail when a deploy failed', async () => {
    // A failed deploy with no detail is the worst of both worlds.
    respondWith({}, {
      agent_alive: true,
      request: { id: 1, status: 'failed', requested_at: '2026-08-01T00:00:00.000Z', started_at: null, finished_at: '2026-08-01T00:05:00.000Z', exit_code: 1, output_tail: 'error: could not pull ghcr.io/...' },
    });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/could not pull ghcr/i)).toBeInTheDocument();
  });
});


// ---------------------------------------------------------------------------
// Check now / Update now
// ---------------------------------------------------------------------------
// Two separate asks: a button that forces a fresh look upstream, and an Update
// button that appears only when there is actually something to deploy.
//
// The second half matters more than it looks: a button that redeploys the
// commit you are already on is at best a no-op and at worst a restart nobody
// asked for. But hiding it silently would read as broken — which is exactly the
// complaint that produced this change — so the up-to-date case says so.

describe('Check for updates now', () => {
  it('is offered when checks are enabled', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByRole('button', { name: /Check for updates now/i })).toBeInTheDocument();
  });

  it('POSTs to the force endpoint', async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Check for updates now/i }));
    await waitFor(() => {
      const call = mockFetch.mock.calls.find(([u]) => String(u).includes('/system/version/check'));
      expect(call).toBeDefined();
      // Optional chaining rather than indexing: expect(...).toBeDefined() does
      // not narrow the type for TypeScript, so `call[1]` is a compile error
      // (TS18048). The assertion below still fails correctly if `call` is
      // undefined — it just does not break the build to say so.
      expect(call?.[1]?.method).toBe('POST');
    });
  });

  it('is hidden when checks are switched off — there is nothing to check', async () => {
    respondWith({ check_enabled: false, latest_sha: null, update_available: false, checked_at: null });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    await screen.findByText(/Disabled/i);
    expect(screen.queryByRole('button', { name: /Check for updates now/i })).not.toBeInTheDocument();
  });
});

describe('Update now appears only when there is an update', () => {
  it('is offered when an update exists and the agent is alive', async () => {
    respondWith({}, { agent_alive: true });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByRole('button', { name: /Update now/i })).toBeInTheDocument();
  });

  it('is NOT offered when already on the latest', async () => {
    respondWith({ latest_sha: 'abcdef1234567890', update_available: false }, { agent_alive: true });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    await screen.findByText(/^Up to date$/i);
    expect(screen.queryByRole('button', { name: /Update now/i })).not.toBeInTheDocument();
  });

  it('says WHY rather than showing an empty panel', async () => {
    // Hiding it silently is what made the previous version look broken.
    respondWith({ latest_sha: 'abcdef1234567890', update_available: false }, { agent_alive: true });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/nothing to deploy/i)).toBeInTheDocument();
  });

  it.each([
    ['running build commit', { running_sha: null }],
    ['latest main commit', { latest_sha: null }],
  ])('explains why deployment is unavailable when the %s is unknown', async (_label, missing) => {
    respondWith({ ...missing, update_available: false }, { agent_alive: true });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));

    expect(await screen.findByText(/cannot confirm whether an update is available/i)).toBeInTheDocument();
    expect(screen.queryByText(/nothing to deploy/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Update now/i })).not.toBeInTheDocument();
  });

  it('explains the disabled-checks case differently', async () => {
    // No update_available is knowable at all, which is a different situation
    // from being up to date and deserves different words.
    respondWith({ check_enabled: false, latest_sha: null, update_available: false, checked_at: null }, { agent_alive: true });
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText(/nothing to compare against/i)).toBeInTheDocument();
  });
});

describe('shared queryKey with UpdateAvailableDialog', () => {
  // The banner caches ['system-version'] as the UNWRAPPED SystemVersion. In the
  // real app both observers live in one QueryClient with staleTime 30s, so if
  // the tab expects a different shape it reads undefined off the banner's fresh
  // entry and renders an EMPTY card — seen live on 2026-08-02: operator logs
  // in (banner fetches), opens Settings → Version within 30s, tab is blank.
  it('renders from a fresh banner-shaped cache entry instead of going blank', async () => {
    const qc = new QueryClient({
      // Mirror App.tsx: staleTime keeps the primed entry fresh so the tab's
      // observer does NOT refetch-and-repair — the collision must not need one.
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    });
    qc.setQueryData(['system-version'], { ...VERSION });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter><Settings /></MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    expect(await screen.findByText('abcdef1')).toBeInTheDocument();
  });
});

describe('release channel', () => {
  const open = async () => {
    renderSettings();
    fireEvent.click(screen.getByRole('button', { name: /Version/i }));
    return screen.findByRole('radio', { name: /Stable/ });
  };

  it('shows the three channels with the current one picked', async () => {
    respondWith({ channel: 'beta' }, { agent_alive: true });
    await open();
    expect(screen.getByRole('radio', { name: /Beta/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Stable/ })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /Alpha/ })).not.toBeChecked();
    expect(screen.queryByRole('radio', { name: /Unreleased/ })).not.toBeInTheDocument();
  });

  it('sends the choice and shows it as being saved', async () => {
    respondWith({ channel: 'alpha' }, { agent_alive: true });
    const stable = await open();
    await waitFor(() => expect(stable).toBeEnabled());
    mockFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (String(url).includes('/system/channel')) {
        return { ok: true, status: 200, json: async () => ({ data: { ...VERSION, channel: 'alpha', channel_pending: 'stable' } }) };
      }
      if (String(url).includes('/system/deploy')) {
        return { ok: true, status: 200, json: async () => ({ data: { ...DEPLOY, agent_alive: true } }) };
      }
      void init;
      return { ok: true, status: 200, json: async () => ({ data: { ...VERSION, channel: 'alpha', channel_pending: 'stable' } }) };
    });
    fireEvent.click(stable);
    expect(await screen.findByText(/Saving the channel on the server/)).toBeInTheDocument();
    const call = mockFetch.mock.calls.find(([u]) => String(u).includes('/system/channel'));
    expect(call?.[1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ channel: 'stable' }) });
    expect(screen.getByRole('radio', { name: /Stable/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /Stable/ })).toBeDisabled();
  });

  it('cannot be changed while the update agent has not reported in', async () => {
    respondWith({ channel: 'alpha' }, { agent_alive: false });
    const stable = await open();
    expect(stable).toBeDisabled();
    expect(screen.getByText(/once the update agent on the server has reported in/)).toBeInTheDocument();
  });

  it('says so when the channel has no release yet', async () => {
    respondWith({ channel: 'stable', latest_sha: null, latest_release: null, update_available: false, no_release_on_channel: true }, { agent_alive: true });
    await open();
    expect(screen.getByText('No Stable release exists yet')).toBeInTheDocument();
    expect(screen.getAllByText(/stays on the installed version until a release for this channel exists/).length).toBeGreaterThan(0);
  });

  it('says so when the server is ahead of its channel', async () => {
    respondWith({ channel: 'stable', latest_release: 'v0.0.9', update_available: false }, { agent_alive: true });
    await open();
    expect(screen.getAllByText(/runs a newer version than the latest release on this channel/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: 'Update now' })).not.toBeInTheDocument();
  });
});
