// =============================================================================
// VigaBSS 5.0 — Nav registry invariants ("Faro" nav)
// =============================================================================
// Kills the URL-only-page bug class forever:
//   • every staff path routed in App.tsx has exactly one home in the registry
//   • every registry entry is actually routed (no dead nav rows)
//   • every entry is reachable — sidebar rail and/or hub card
//   • the registry `guard` mirrors the PrivateRoute wrapper in App.tsx, so
//     canSee() can never show a row that would render <NotAllowed/>
//   • every i18n key the nav consumes exists in all three locales
// =============================================================================

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HUB_CARDS, MAX_TABS, ROUTES, SECTIONS, SETUP_PAGES, TABSETS, WORKSPACES, routeForPath, setupPageFor, tabsetForPath, visibleHubCards, visibleRailItems, visibleRailRows, visibleSetupCards, visibleTabs, type Guard } from '@/nav/routes';
import en from '@/i18n/locales/en.json';
import es from '@/i18n/locales/es.json';
import ptBR from '@/i18n/locales/pt-BR.json';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appSrc = fs.readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8');

// Public/portal paths and the fallbacks are not staff nav destinations.
// A route that only redirects (a page folded into another keeps its old
// address working) has no page and so no nav home of its own; those are
// skipped where the routes are parsed.
// 'my-menu' is a person's own sidebar arrangement: reached from the sidebar's
// "Edit my menu" link, open to every signed-in user, and not a page of any section.
// 'campo/equipo' and 'campo/clientes' are screens inside field mode, reached
// from its own tab bar; field mode's one nav home is '/campo'.
const IGNORED = new Set(['login', 'forgot-password', 'reset-password', 'verify-email', '404', '*', 'my-menu', 'campo/equipo', 'campo/clientes']);

/** Parse App.tsx into (path → guard) using the PrivateRoute wrapper structure. */
function routedPaths(): Map<string, Guard> {
  const result = new Map<string, Guard>();
  let guard: Guard | 'portal' | null = null;
  for (const line of appSrc.split('\n')) {
    const wrapper = line.match(/<Route element={<(PrivateRoute|PortalRoute)(?:\s+requiredRole="(\w+)")?\s*\/>}>/);
    if (wrapper) {
      guard = wrapper[1] === 'PortalRoute' ? 'portal' : ((wrapper[2] as Guard) ?? 'any');
      continue;
    }
    const m = line.match(/<Route path="([^"]+)"/);
    if (!m) continue;
    const p = m[1];
    if (line.includes('element={<Navigate ')) continue;
    if (guard === 'portal' || p.startsWith('portal')) continue;
    if (IGNORED.has(p) || p.includes(':')) continue;
    if (guard === null) continue; // public routes before the wrappers
    result.set(`/${p}`, guard);
  }
  return result;
}

const HUB_PATHS: Record<string, string> = { '/billing': 'billing', '/network': 'network', '/admin': 'admin' };
const SETUP_PATHS = new Set(Object.values(SETUP_PAGES).map(page => page.path));

describe('nav registry ↔ App.tsx invariants', () => {
  const routed = routedPaths();

  it('parses a plausible number of staff routes from App.tsx', () => {
    expect(routed.size).toBeGreaterThan(100);
  });

  it('has no duplicate paths in the registry', () => {
    const seen = new Set<string>();
    for (const r of ROUTES) {
      expect(seen.has(r.path), `duplicate registry entry for ${r.path}`).toBe(false);
      seen.add(r.path);
    }
  });

  it('uses the most specific registered route for shell page context', () => {
    expect(routeForPath('/clients')?.path).toBe('/clients');
    expect(routeForPath('/admin/user-tunnels')?.path).toBe('/admin/user-tunnels');
    expect(routeForPath('/admin/user-tunnels/42')?.path).toBe('/admin/user-tunnels');
    expect(routeForPath('/clients/42')?.path).toBe('/clients');
    expect(routeForPath('/not-a-staff-route')).toBeNull();
  });

  it('every staff path routed in App.tsx has exactly one nav home', () => {
    for (const [p] of routed) {
      if (HUB_PATHS[p]) continue; // hub landing pages are section headers, not items
      if (SETUP_PATHS.has(p)) continue; // a setup page is reached by its own sidebar row
      const matches = ROUTES.filter(r => r.path === p);
      expect(matches.length, `route ${p} must appear exactly once in the nav registry`).toBe(1);
    }
  });

  it('every registry entry is actually routed in App.tsx', () => {
    for (const r of ROUTES) {
      expect(routed.has(r.path), `registry entry ${r.path} is not routed in App.tsx`).toBe(true);
    }
  });

  it('registry guards mirror the App.tsx PrivateRoute wrappers', () => {
    for (const r of ROUTES) {
      expect(routed.get(r.path), `guard mismatch for ${r.path}`).toBe(r.guard);
    }
  });

  it('keeps Regulatory Compliance discoverable only through explicit view permissions', () => {
    const route = ROUTES.find(r => r.path === '/regulatory-compliance');
    expect(route?.guard).toBe('any');
    expect(route?.requiredAnyPermissions).toContain('gov_data_requests.view');
    expect(route?.requiredAnyPermissions).toContain('subscriber_consents.view');
    expect(route?.roles).toBeUndefined();
  });

  // The sidebar shows "View all" to anyone with a page in the section, whatever
  // their role tier, and the hub lists only the pages that person may open. A
  // role gate on the hub route refused people the link had been shown to.
  it('hub landing pages are open to any signed-in user', () => {
    for (const [p, sectionId] of Object.entries(HUB_PATHS)) {
      const section = SECTIONS.find(s => s.id === sectionId);
      expect(section?.kind).toBe('hub');
      expect(section?.hubPath).toBe(p);
      expect(routed.get(p), `hub ${p} must not be behind a role gate`).toBe('any');
    }
  });

  it('every registry entry is reachable (rail row, hub card or tab set)', () => {
    const tabbed = new Set(TABSETS.flatMap(set => set.paths));
    for (const r of ROUTES) {
      expect(
        Boolean(r.rail || r.card || tabbed.has(r.path)),
        `${r.path} is neither a rail row, on a hub card nor in a tab set — unreachable`,
      ).toBe(true);
    }
  });

  it('every card id is declared in HUB_CARDS for its section', () => {
    for (const r of ROUTES) {
      if (!r.card) continue;
      expect(
        HUB_CARDS[r.section] ?? [],
        `${r.path} uses card "${r.card}" missing from HUB_CARDS.${r.section}`,
      ).toContain(r.card);
    }
  });
});

describe('nav registry i18n coverage', () => {
  type Dict = Record<string, unknown>;
  function lookup(dict: Dict, dotted: string): unknown {
    return dotted.split('.').reduce<unknown>((acc, k) => (acc as Dict | undefined)?.[k as keyof Dict], dict);
  }

  const locales: [string, Dict][] = [
    ['en', en as Dict],
    ['es', es as Dict],
    ['pt-BR', ptBR as Dict],
  ];

  it('every nav i18n key exists in all three locales', () => {
    const keys = new Set<string>();
    for (const s of SECTIONS) keys.add(s.labelKey);
    for (const set of TABSETS) { keys.add(set.labelKey); if (set.hintKey) keys.add(set.hintKey); }
    for (const [section, page] of Object.entries(SETUP_PAGES)) { keys.add(page.labelKey); keys.add(`nav.setup.${section}.hint`); }
    for (const r of ROUTES) {
      keys.add(r.labelKey);
      if (r.tabLabelKey) keys.add(r.tabLabelKey);
      if (r.sub) keys.add(`nav.subsections.${r.sub}`);
      if (r.card) keys.add(`nav.cards.${r.card}`);
    }
    keys.add('nav.viewAll');
    keys.add('nav.hubs.empty');
    keys.add('nav.toggleSection');
    for (const w of WORKSPACES) keys.add(w.labelKey);
    for (const k of ['title', 'placeholder', 'searchButton', 'noResults', 'hint']) keys.add(`nav.palette.${k}`);
    for (const k of ['label', 'hint', 'focusedAreas', 'allAreas']) keys.add(`nav.workspaces.${k}`);
    for (const hub of Object.values(SECTIONS).filter(s => s.kind === 'hub')) {
      keys.add(`nav.hubs.${hub.id}.title`);
      keys.add(`nav.hubs.${hub.id}.hint`);
    }
    for (const [name, dict] of locales) {
      for (const key of keys) {
        expect(typeof lookup(dict, key), `${name} is missing ${key}`).toBe('string');
      }
    }
  });
});

describe('FE-25 — every page names the permissions that open it', () => {
  // Every permission slug the migrations seed.
  const migrations = path.join(__dirname, '..', '..', '..', 'database', 'migrations');
  const seeded = new Set<string>();
  for (const file of fs.readdirSync(migrations)) {
    for (const m of fs.readFileSync(path.join(migrations, file), 'utf8').matchAll(/'([a-z0-9_]+(?:\.[a-z0-9_]+)+)'/g)) seeded.add(m[1]);
  }

  it('every registry entry has view permissions', () => {
    const missing = ROUTES.filter(r => !(r.viewPermissions ?? r.requiredAnyPermissions)?.length).map(r => r.path);
    expect(missing).toEqual([]);
  });

  it('every view permission is a slug the migrations seed', () => {
    const unknown = ROUTES.flatMap(r => (r.viewPermissions ?? []).filter(p => !seeded.has(p)).map(p => `${r.path}: ${p}`));
    expect(unknown).toEqual([]);
  });
});

// A section with tab sets is described by them alone: its sidebar rows, the
// tabs over each page and its hub cards all come from TABSETS.
describe('tab sets', () => {
  const admin = { role: 'admin' } as Parameters<typeof visibleRailItems>[0];
  const tabbedSections = [...new Set(TABSETS.map(set => set.section))];

  it('every page of a tabbed section is in exactly one tab set, and every tab is a page of that section', () => {
    for (const section of tabbedSections) {
      const inSets = TABSETS.filter(set => set.section === section).flatMap(set => set.paths);
      const pages = ROUTES.filter(r => r.section === section).map(r => r.path);
      expect([...inSets].sort()).toEqual([...pages].sort());
      expect(new Set(inSets).size).toBe(inSets.length);
    }
    expect(new Set(TABSETS.map(set => set.id)).size).toBe(TABSETS.length);
  });

  it('a tabbed section leaves rail, sub and card to its tab sets', () => {
    const stray = ROUTES.filter(r => tabbedSections.includes(r.section) && (r.rail || r.sub || r.card)).map(r => r.path);
    expect(stray).toEqual([]);
    expect(tabbedSections.filter(section => HUB_CARDS[section])).toEqual([]);
  });

  it('a short tab name is only given to a page that is in a tab set', () => {
    const tabbed = new Set(TABSETS.flatMap(set => set.paths));
    expect(ROUTES.filter(r => r.tabLabelKey && !tabbed.has(r.path)).map(r => r.path)).toEqual([]);
  });

  it('every strip fits a narrow window in English (about 90 characters of tab names)', () => {
    const dict = en as unknown as Record<string, unknown>;
    const text = (key: string) => String(key.split('.').reduce<unknown>((acc, k) => (acc as Record<string, unknown>)[k], dict));
    const long = TABSETS.map(set => {
      const names = set.paths.map(path => { const r = ROUTES.find(route => route.path === path)!; return text(r.tabLabelKey ?? r.labelKey); });
      // Each tab costs its letters plus padding worth about three more.
      return { id: set.id, size: names.reduce((sum, name) => sum + name.length + 3, 0) };
    }).filter(set => set.size > 90);
    expect(long).toEqual([]);
  });

  it('no tab set has more pages than fit a strip', () => {
    expect(TABSETS.filter(set => set.paths.length > MAX_TABS).map(set => set.id)).toEqual([]);
  });

  it('Network shows its everyday sets as rows, then one row for setup', () => {
    const rows = visibleRailRows(admin, 'network');
    expect(rows.map(r => r.key)).toEqual(['monitor', 'topology', 'subscribers', 'equipment', 'addresses', 'setup']);
    expect(rows.map(r => r.to)).toEqual(['/noc-dashboard', '/topology-map', '/radius-sessions', '/sites', '/ipam', '/network/setup']);
    // The setup row stands for the setup page and every page on it.
    const setup = rows[rows.length - 1];
    expect(setup.labelKey).toBe('nav.setup.network.title');
    expect(setup.tabset).toBeUndefined();
    // This admin does not run the install, so the operator's pages are left out.
    const operatorOnly = new Set(ROUTES.filter(r => r.installOperatorOnly).map(r => r.path));
    const setupPages = TABSETS.filter(set => set.section === 'network' && set.setup).flatMap(set => set.paths).filter(p => !operatorOnly.has(p));
    expect(setup.paths).toEqual(['/network/setup', ...setupPages]);
    // Between them the rows reach every Network page.
    expect(rows.flatMap(r => r.paths).filter(p => p !== '/network/setup').sort()).toEqual(ROUTES.filter(r => r.section === 'network' && !r.installOperatorOnly).map(r => r.path).sort());
  });

  it('the record collector is in Network setup for the install operator only', () => {
    const operator = { ...admin, is_install_operator: true };
    const setupOf = (user: typeof admin) => visibleRailRows(user, 'network').find(r => r.key === 'setup')!.paths;
    expect(setupOf(operator)).toContain('/flow-collector');
    expect(setupOf(admin)).not.toContain('/flow-collector');
    expect(TABSETS.find(set => set.id === 'addressing')!.paths).toContain('/flow-collector');
  });

  it('the setup page lists each setup set as a card with a line on what it is for', () => {
    const cards = visibleSetupCards(admin, 'network');
    expect(cards.map(c => c.set.id)).toEqual(['polling', 'alerts', 'deviceConfig', 'fibrePlant', 'sessionsSpeed', 'addressing', 'equipmentTools', 'access']);
    expect(cards.every(c => c.set.hintKey)).toBe(true);
    expect(TABSETS.filter(set => set.setup && !SETUP_PAGES[set.section])).toEqual([]);
    expect(routedPaths().get('/network/setup')).toBe('any');
  });

  it('a setup page links back to the setup page, unless it is the only one the person has', () => {
    const alerts = TABSETS.find(set => set.id === 'alerts')!;
    expect(setupPageFor(admin, alerts)?.path).toBe('/network/setup');
    expect(setupPageFor(admin, TABSETS.find(set => set.id === 'monitor')!)).toBeNull();
    const billing = { role: 'billing', organization_locale: 'MX' } as Parameters<typeof visibleRailItems>[0];
    expect(setupPageFor(billing, TABSETS.find(set => set.id === 'access')!)).toBeNull();
    expect(visibleRailRows(billing, 'network').map(r => [r.key, r.labelKey, r.to])).toEqual([['setup', 'nav.myWgTunnels', '/wg-tunnels']]);
  });

  it('Billing shows its everyday sets as rows, then one row for setup', () => {
    const rows = visibleRailRows(admin, 'billing');
    expect(rows.map(r => [r.key, r.to])).toEqual([
      ['invoicing', '/invoices'], ['paymentsIn', '/payments'], ['collections', '/payment-plans'],
      ['plans', '/plans'], ['billingReports', '/reports'], ['setup', '/billing/setup'],
    ]);
    expect(visibleSetupCards(admin, 'billing').map(c => [c.set.id, c.items.length])).toEqual([
      ['taxes', 2], ['invoiceLook', 1], ['gateways', 1], ['lateAndReminders', 2], ['importData', 1],
    ]);
    expect(routedPaths().get('/billing/setup')).toBe('any');
    // An organization outside Mexico has no CFDI tab; the set keeps its other pages.
    const elsewhere = { role: 'admin', organization_locale: 'global' } as Parameters<typeof visibleRailItems>[0];
    expect(visibleRailRows(elsewhere, 'billing')[0].paths).toEqual(['/invoices', '/credit-notes', '/billing-adjustments']);
    // Someone with one billing page sees it by its own name, with no setup row.
    const onlyInvoices = { role: 'custom', permissions: ['credit_notes.view'] } as Parameters<typeof visibleRailItems>[0];
    expect(visibleRailRows(onlyInvoices, 'billing').map(r => [r.labelKey, r.to])).toEqual([['nav.creditNotes', '/credit-notes']]);
  });

  it('Administration shows its everyday sets as rows, then one row for setup', () => {
    const rows = visibleRailRows(admin, 'admin');
    expect(rows.map(r => [r.key, r.to])).toEqual([
      ['peopleAccess', '/users'], ['organization', '/organizations'], ['pointsOfSale', '/resellers'],
      ['auditSafety', '/audit-logs'], ['setup', '/admin/setup'],
    ]);
    expect(visibleSetupCards(admin, 'admin').map(c => [c.set.id, c.items.map(i => i.path)])).toEqual([
      ['automation', ['/automation', '/scheduled-tasks']],
      ['connections', ['/integrations', '/webhooks', '/message-templates']],
      ['assistant', ['/ai-support']],
    ]);
    expect(routedPaths().get('/admin/setup')).toBe('any');
    // Backups and the DR drill belong to whoever runs the install, not to a tenant's administrator.
    const tenant = rows.find(r => r.key === 'auditSafety')!.paths;
    expect(tenant).toEqual(['/audit-logs']);
    const operator = { role: 'admin', is_install_operator: true } as Parameters<typeof visibleRailItems>[0];
    expect(visibleRailRows(operator, 'admin').find(r => r.key === 'auditSafety')!.paths).toEqual(['/audit-logs', '/backups', '/dr-drill', '/standby-servers']);
  });

  it('Compliance shows three sets in Mexico and only the general page elsewhere', () => {
    const mx = { role: 'admin', organization_locale: 'MX' } as Parameters<typeof visibleRailItems>[0];
    expect(visibleRailRows(mx, 'compliance').map(r => [r.key, r.paths.length])).toEqual([['cfdiSat', 4], ['ift', 4], ['consumer', 2]]);
    expect(visibleRailRows(admin, 'compliance').map(r => [r.labelKey, r.to])).toEqual([['nav.regulatoryCompliance', '/regulatory-compliance']]);
  });

  it('a section without tab sets keeps one row per rail page', () => {
    const rows = visibleRailRows(admin, 'fieldops');
    expect(rows.map(r => r.to)).toEqual(visibleRailItems(admin, 'fieldops').map(r => r.path));
    expect(rows.every(r => r.paths.length === 1 && !r.tabset)).toBe(true);
  });

  it('the hub shows every set, everyday ones first', () => {
    const cards = visibleHubCards(admin, 'network');
    expect(cards.map(c => c.card)).toEqual(TABSETS.filter(set => set.section === 'network').map(set => set.id));
    expect(cards.find(c => c.card === 'alerts')?.items.map(i => i.path)).toEqual(['/alert-rules', '/alert-channels', '/alert-escalation-chains', '/alert-suppression-rules']);
    expect(cards.find(c => c.card === 'alerts')?.labelKey).toBe('nav.tabsets.alerts');
    expect(visibleHubCards(admin, 'admin')[0].labelKey).toBe('nav.tabsets.peopleAccess');
    // Every hub section is described by tab sets now; none lists cards of its own.
    expect(Object.keys(HUB_CARDS)).toEqual([]);
  });

  it('a detail page belongs to the tab set of its list', () => {
    expect(tabsetForPath('/devices/42')?.id).toBe('equipment');
    expect(tabsetForPath('/topology-map')?.id).toBe('topology');
    expect(tabsetForPath('/clients')).toBeNull();
  });

  it('shows only the tabs a person can open, and names a one-page row after that page', () => {
    const support = { role: 'support', organization_locale: 'MX' } as Parameters<typeof visibleRailItems>[0];
    const rows = visibleRailRows(support, 'network');
    expect(rows.map(r => [r.key, r.labelKey, r.paths])).toEqual([
      ['monitor', 'nav.tabsets.monitor', ['/noc-dashboard', '/outages']],
      ['subscribers', 'nav.tabsets.subscribers', ['/connection-logs', '/pppoe-diagnostics']],
      ['setup', 'nav.myWgTunnels', ['/wg-tunnels']],
    ]);
    const onlyOutages = { role: 'custom', permissions: ['outages.view'] } as Parameters<typeof visibleRailItems>[0];
    expect(visibleRailRows(onlyOutages, 'network').map(r => [r.labelKey, r.to])).toEqual([['nav.outages', '/outages']]);
    const monitor = TABSETS.find(set => set.id === 'monitor')!;
    expect(visibleTabs(onlyOutages, monitor).map(tab => tab.path)).toEqual(['/outages']);
  });
});
