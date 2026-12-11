// =============================================================================
// The open tab of a tabbed page, kept in the address as ?tab=
// =============================================================================
// A page that took in another page's tabs needs its tabs to be linkable: the
// old page's address redirects to ?tab=<its first tab>, and a refresh or a
// shared link opens the same tab again.
// =============================================================================

import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Returns the tab named by ?tab= when it is one of `allowed`, otherwise the
 * first allowed tab, and a setter that writes ?tab= without adding a history
 * entry for every click.
 */
export function useTabParam<T extends string>(allowed: readonly T[]): [T, (tab: T) => void] {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as T | null;
  const tab = asked && allowed.includes(asked) ? asked : allowed[0];
  const setTab = useCallback((next: T) => {
    setParams(prev => {
      const out = new URLSearchParams(prev);
      out.set('tab', next);
      return out;
    }, { replace: true });
  }, [setParams]);
  return [tab, setTab];
}
