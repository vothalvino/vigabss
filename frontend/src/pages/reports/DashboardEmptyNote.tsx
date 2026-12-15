// Shown on Reports when the dashboard has no widgets yet: says why another
// report stands in its place, and leads to where widgets are added.
import { useTranslation } from 'react-i18next';

export function DashboardEmptyNote({ onAdd }: { onAdd?: () => void }) {
  const { t } = useTranslation();
  return (
    <p style={{ margin: '0 0 1rem', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
      {t('reports.dashboardEmpty')}{' '}
      {onAdd && (
        <button type="button" onClick={onAdd}
          style={{ background: 'none', border: 'none', padding: 0, color: 'var(--primary)', cursor: 'pointer', font: 'inherit', textDecoration: 'underline' }}>
          {t('reports.dashboardAddWidgets')}
        </button>
      )}
    </p>
  );
}
