// Sample data for the monitoring pages of a system that has no equipment yet.
// The main dashboard shows sample figures until the first client exists; the
// network pages do the same until the first device is added, so a new install
// shows what each page is for instead of an empty box.
//
// The gate is the dashboard summary's device count: sample data only when the
// summary loaded and says there are none. A summary this person may not read,
// or one still loading, is not an empty system.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { Badge } from '@/components/ui';

interface Summary { devices?: { total: number } | null }

async function fetchSummary(): Promise<Summary> {
  const res = await api.GET('/dashboard/summary');
  if (res.error) throw new Error('Failed to load summary');
  return (res.data as { data: Summary }).data;
}

/** True only when the system is known to have no devices at all. */
export function useNoDevices(): boolean {
  const { data } = useQuery({ queryKey: ['dashboard-summary'], queryFn: fetchSummary, staleTime: 30_000, retry: false });
  return data?.devices?.total === 0;
}

/** The label and one line that say the page is showing sample data. */
export function DemoDataNote() {
  const { t } = useTranslation();
  return (
    <p role="note" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '0 0 12px', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
      <Badge tone="warning">{t('ui.operationsConsole.demoData')}</Badge>
      <span>{t('ui.networkDemo.note')}</span>
    </p>
  );
}
