// =============================================================================
// VigaBSS 5.0 — IP address overview: grouping, search and totals
// =============================================================================

export interface PoolRow {
  pool_id: number;
  pool_name: string;
  network: string;
  subnet_mask?: string | null;
  ip_version: '4' | '6';
  site_id: number | null;
  service_type: string | null;
  access_technology: 'wisp' | 'ftth' | 'both';
  default_prefix_len: number | null;
  status: string;
  total_usable: number;
  assigned: number;
  available: number;
  percent_used: number;
}

export interface SiteOption { id: number; name: string }

export interface AssignmentRow {
  id: number;
  ip_address: string;
  prefix_len: number | null;
  type: string | null;
  contract_id: number | null;
  device_id: number | null;
  notes: string | null;
}

export interface SiteGroup { key: string; name: string; pools: PoolRow[] }

/** A pool at 80% or more needs attention before it runs out. */
export const NEARLY_FULL = 80;

export function usageColor(percent: number): string {
  if (percent >= 95) return 'var(--danger)';
  if (percent >= NEARLY_FULL) return 'var(--warning)';
  return 'var(--success)';
}

/** Does the pool match what was typed: its name, its block, or its site. */
export function matches(pool: PoolRow, search: string, siteNames: Map<number, string>): boolean {
  const needle = search.trim().toLowerCase();
  if (!needle) return true;
  const site = pool.site_id != null ? siteNames.get(pool.site_id) ?? '' : '';
  return [pool.pool_name, pool.network, site].some(text => text.toLowerCase().includes(needle));
}

/**
 * Pools under their site, sites by name, pools with no site last. Inside a
 * site: IPv4 before IPv6, then by block.
 */
export function groupBySite(pools: PoolRow[], siteNames: Map<number, string>, noSiteName: string): SiteGroup[] {
  const groups = new Map<string, SiteGroup>();
  for (const pool of pools) {
    const key = pool.site_id == null ? 'none' : String(pool.site_id);
    const name = pool.site_id == null ? noSiteName : siteNames.get(pool.site_id) ?? `#${pool.site_id}`;
    if (!groups.has(key)) groups.set(key, { key, name, pools: [] });
    groups.get(key)!.pools.push(pool);
  }
  for (const group of groups.values()) {
    group.pools.sort((a, b) => a.ip_version.localeCompare(b.ip_version) || a.network.localeCompare(b.network, undefined, { numeric: true }));
  }
  return [...groups.values()].sort((a, b) => {
    if (a.key === 'none') return 1;
    if (b.key === 'none') return -1;
    return a.name.localeCompare(b.name);
  });
}

interface FamilyTotal { pools: number; assigned: number; usable: number }

/** Totals for the tiles: active pools only. */
export function summarize(pools: PoolRow[]): { v4: FamilyTotal; v6: FamilyTotal; nearlyFull: number } {
  const v4: FamilyTotal = { pools: 0, assigned: 0, usable: 0 };
  const v6: FamilyTotal = { pools: 0, assigned: 0, usable: 0 };
  let nearlyFull = 0;
  for (const pool of pools) {
    if (pool.status === 'inactive') continue;
    const family = pool.ip_version === '6' ? v6 : v4;
    family.pools += 1;
    family.assigned += pool.assigned;
    family.usable += pool.total_usable;
    if (pool.percent_used >= NEARLY_FULL) nearlyFull += 1;
  }
  return { v4, v6, nearlyFull };
}
