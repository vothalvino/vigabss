// =============================================================================
// VigaBSS 5.0 — Portal Privacy Notice page tests (LFPDPPP, j25)
// =============================================================================
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PortalPrivacy } from '../PortalPrivacy';

vi.mock('@/auth/PortalAuthContext', () => ({
  portalTokenStore: { getAccess: () => 'portal-token' },
  portalAuthedFetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
}));

type NoticeState = { accepted: boolean; accepted_at: string | null; language?: 'es' | 'en' | null };

function mockApi(state: NoticeState) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
    if (String(url).endsWith('/privacy-notice/accept') && opts?.method === 'POST') {
      state.accepted = true;
      state.accepted_at = '2026-07-27T12:00:00.000Z';
      return {
        ok: true, status: 201,
        json: async () => ({ data: { accepted: true, accepted_at: state.accepted_at } }),
      } as Response;
    }
    return {
      ok: true, status: 200,
      json: async () => ({
        data: {
          version: 'default-1',
          hash: 'a'.repeat(64),
          content: '# Aviso de Privacidad\n\nTexto del aviso.',
          language: state.language ?? null,
          accepted: state.accepted,
          accepted_at: state.accepted_at,
        },
      }),
    } as Response;
  });
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={['/portal/privacy']}>
      <QueryClientProvider client={qc}>
        <PortalPrivacy />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

describe('PortalPrivacy page', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('renders the notice text and an accept button when not yet accepted', async () => {
    mockApi({ accepted: false, accepted_at: null });
    renderPage();
    // MarkdownView is lazy — wait for the heading to arrive.
    await waitFor(() => expect(screen.getByText('Aviso de Privacidad')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /accept the privacy notice/i })).toBeInTheDocument();
  });

  it('accepting POSTs to the portal endpoint and swaps to the accepted state', async () => {
    const state: NoticeState = { accepted: false, accepted_at: null };
    const fetchSpy = mockApi(state);
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /accept/i })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /accept/i }));

    await waitFor(() => expect(screen.getByText(/you accepted this privacy notice/i)).toBeInTheDocument());
    // Acceptance names the exact text that was displayed (REG-11).
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/v1/portal/privacy-notice/accept',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ version: 'default-1', hash: 'a'.repeat(64) }) }),
    );
    expect(screen.queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
  });

  it('when the notice changed meanwhile, says so and reloads the current text', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opts) => {
      if (String(url).endsWith('/privacy-notice/accept') && opts?.method === 'POST') {
        return {
          ok: false, status: 409,
          json: async () => ({ error: { code: 'PRIVACY_NOTICE_CHANGED', message: 'changed' } }),
        } as Response;
      }
      return {
        ok: true, status: 200,
        json: async () => ({ data: { version: 'default-1', hash: 'a'.repeat(64), content: '# Aviso', accepted: false, accepted_at: null } }),
      } as Response;
    });
    renderPage();
    await waitFor(() => expect(screen.getByRole('button', { name: /accept/i })).toBeInTheDocument());
    const loads = () => fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/privacy-notice')).length;
    const before = loads();

    fireEvent.click(screen.getByRole('button', { name: /accept/i }));

    await waitFor(() => expect(screen.getByText(/updated while you were reading/i)).toBeInTheDocument());
    await waitFor(() => expect(loads()).toBeGreaterThan(before));
  });

  it('shows no accept button when the current version is already accepted', async () => {
    mockApi({ accepted: true, accepted_at: '2026-07-01T00:00:00.000Z' });
    renderPage();
    await waitFor(() => expect(screen.getByText(/you accepted this privacy notice/i)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /accept/i })).not.toBeInTheDocument();
  });

  it('tells a reader using another language that the notice is the legal text in its own language', async () => {
    mockApi({ accepted: false, accepted_at: null, language: 'es' });
    renderPage();
    expect(await screen.findByText(/official legal text and is written in Spanish/)).toBeInTheDocument();
  });

  it('says nothing about language when the notice is in the reader\'s language or the language is unknown', async () => {
    mockApi({ accepted: false, accepted_at: null, language: 'en' });
    renderPage();
    await waitFor(() => expect(screen.getByText('Aviso de Privacidad')).toBeInTheDocument());
    expect(screen.queryByText(/official legal text/)).toBeNull();
  });
});
