// =============================================================================
// Field mode (/campo) — small shared pieces
// =============================================================================

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { wallClock } from '@/lib/dates';
import { Chip } from '../punto/puntoUi';
import type { JobStatus } from './campoApi';

/** Whether the phone reports a connection, kept current. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Shown across the top while there is no connection: nothing saves until it is back. */
export function ConnectionBanner() {
  const { t } = useTranslation();
  const online = useOnline();
  if (online) return null;
  return (
    <div role="alert" className="campo-offline">
      <strong>{t('campo.offline.title')}</strong> {t('campo.offline.body')}
    </div>
  );
}

const STATUS_TONE = {
  pending: 'neutral', assigned: 'info', in_progress: 'warning', completed: 'success', cancelled: 'neutral',
} as const;

export function JobStatusChip({ status }: { status: JobStatus }) {
  const { t } = useTranslation();
  return <Chip tone={STATUS_TONE[status] ?? 'neutral'}>{t(`campo.status.${status}`, { defaultValue: status })}</Chip>;
}

/** The planned day and time of a visit in the reader's language, e.g. "Mon 14 Dec, 09:30". */
export function formatVisitTime(value: string | null, language: string): string {
  return dayAndTime(wallClock(value), language);
}

/** When something happened, such as a photo being added, in the reader's own time. */
export function formatMoment(value: string | null, language: string): string {
  return dayAndTime(value ? new Date(value) : null, language);
}

function dayAndTime(d: Date | null, language: string): string {
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(language, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
