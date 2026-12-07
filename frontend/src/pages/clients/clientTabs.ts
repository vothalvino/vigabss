// The client page's tabs, sorted into four named groups. Fourteen tabs in one
// row were icons nobody could read; now the page shows the four groups and,
// under them, the tabs of the open group.
export type TabId = 'activity' | 'contracts' | 'invoices' | 'quotes' | 'payments' | 'creditNotes' | 'devices' | 'tickets' | 'ledger' | 'contacts' | 'profile' | 'customFields' | 'documents' | 'duplicates' | 'communication';
export type GroupId = 'service' | 'billing' | 'support' | 'details';

// In the order shown: the first tab listed for a group is the one it opens on.
const GROUP_OF: Record<TabId, GroupId> = {
  contracts: 'service',
  devices: 'service',
  invoices: 'billing',
  quotes: 'billing',
  payments: 'billing',
  creditNotes: 'billing',
  ledger: 'billing',
  tickets: 'support',
  activity: 'support',
  contacts: 'details',
  profile: 'details',
  customFields: 'details',
  documents: 'details',
  communication: 'details',
  duplicates: 'details',
};

const GROUP_ORDER: GroupId[] = ['service', 'billing', 'support', 'details'];

export const TAB_GROUPS: { id: GroupId; tabs: TabId[] }[] = GROUP_ORDER.map(id => ({
  id,
  tabs: (Object.keys(GROUP_OF) as TabId[]).filter(tab => GROUP_OF[tab] === id),
}));

export function groupOfTab(tab: TabId) {
  return TAB_GROUPS.find(group => group.id === GROUP_OF[tab]) ?? TAB_GROUPS[0];
}
