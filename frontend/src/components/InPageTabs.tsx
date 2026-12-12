// =============================================================================
// Tabs inside one page, for pages that took in another page
// =============================================================================
// Each tab is shown to whoever holds one of its permissions, which are those
// of the page it used to be. The open tab is kept in the address as ?tab=.
// =============================================================================
import type { ReactNode } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { useTabParam } from '@/lib/useTabParam';

export interface InPageTab {
  id: string;
  label: string;
  /** Any one of these opens the tab. */
  permissions: string[];
  render: () => ReactNode;
}

const bar: React.CSSProperties = { display: 'flex', gap: '0.25rem', borderBottom: '1px solid var(--border)', margin: '1rem 1.5rem 0', flexWrap: 'wrap' };
const button = (active: boolean): React.CSSProperties => ({
  padding: '0.45rem 1rem', border: 'none', background: 'transparent', cursor: 'pointer',
  borderBottom: active ? '2px solid var(--primary)' : '2px solid transparent',
  fontWeight: active ? 700 : 400, color: active ? 'var(--primary)' : 'var(--text-secondary)',
});

export function InPageTabs({ tabs, label }: { tabs: InPageTab[]; label: string }) {
  const { user } = useAuth();
  const shown = tabs.filter(tab => tab.permissions.some(permission => can(user, permission)));
  const ids = shown.map(tab => tab.id);
  const [open, setOpen] = useTabParam<string>(ids.length ? ids : ['']);
  const current = shown.find(tab => tab.id === open);
  if (!current) return null;
  return (
    <div>
      {shown.length > 1 && (
        <div role="tablist" aria-label={label} style={bar}>
          {shown.map(tab => (
            <button key={tab.id} type="button" role="tab" aria-selected={tab.id === open} style={button(tab.id === open)} onClick={() => setOpen(tab.id)}>
              {tab.label}
            </button>
          ))}
        </div>
      )}
      {current.render()}
    </div>
  );
}
