// =============================================================================
// Pages folded into another page keep their old address
// =============================================================================
// A page that became a tab or a panel of another page must not leave a dead
// bookmark behind: its old path is still routed, as a redirect to where the
// content now lives.
// =============================================================================

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES } from '@/nav/routes';

const appSrc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../App.tsx'), 'utf8');

const FOLDED: Array<[from: string, to: string]> = [
  ['ai-assistant', '/ai-support?tab=settings'],
  ['service-areas', '/coverage-zones'],
  ['queue-stats', '/scheduled-tasks'],
  ['poller-performance', '/poller-nodes'],
  ['config-backup-schedules', '/device-config-backups'],
  ['dsar', '/regulatory-compliance?tab=dsar'],
  ['analytics-dashboard', '/reports'],
  ['pon-port-management', '/olt-management?tab=utilization'],
  ['wireless-metrics', '/wireless?tab=signalDistribution'],
  ['ip-pools', '/ipam?tab=pools'],
  ['cpe-profiles', '/cpe-management?tab=profiles'],
  ['cpe-diagnostics', '/cpe-management?tab=diagnostics'],
  ['cpe-inventory', '/cpe-management?tab=lifecycle'],
  ['mac-move-events', '/pppoe-diagnostics?tab=mac_moves'],
  ['payment-transactions', '/payments?tab=transactions'],
  ['network-health', '/noc-dashboard?tab=history'],
  ['/portal/security', '/portal/account?tab=password'],
];

describe('folded pages', () => {
  it.each(FOLDED)('%s redirects to %s', (from, to) => {
    expect(appSrc).toContain(`<Route path="${from}" element={<Navigate to="${to}" replace />} />`);
  });

  it('a redirect has no menu entry of its own, and lands on a page that has one', () => {
    const registered = new Set(ROUTES.map(r => r.path));
    for (const [from, to] of FOLDED) {
      if (from.startsWith('/portal')) continue;
      expect(registered.has(`/${from}`), from).toBe(false);
      expect(registered.has(to.split('?')[0]), to).toBe(true);
    }
  });
});
