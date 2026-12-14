// =============================================================================
// Field mode (/campo) — My jobs
// =============================================================================
// The open work orders assigned to the person signed in, grouped by when they
// are due: in progress first, then late, today, upcoming and those with no
// date. Each card opens the visit.
// =============================================================================

import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingState } from '@/components/FetchStates';
import { Chip, mutedText, pageTitle, sectionTitle } from '../punto/puntoUi';
import { JOB_GROUPS, campoKeys, fetchMyJobs, jobGroup, jobPlace, type FieldJob, type JobGroup } from './campoApi';
import { JobStatusChip, formatVisitTime } from './campoUi';

function JobCard({ job }: { job: FieldJob }) {
  const { t, i18n } = useTranslation();
  const place = jobPlace(job).address;
  const when = formatVisitTime(job.scheduled_at, i18n.language);
  const who = job.client_name || job.site_name || job.device_name;
  return (
    <li>
      <Link to={`/campo/trabajo/${job.id}`} className="punto-card punto-list-link" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 700, overflowWrap: 'anywhere' }}>{job.title}</h3>
          <JobStatusChip status={job.status} />
        </div>
        {who && <p style={{ margin: 0, overflowWrap: 'anywhere' }}>{who}</p>}
        {place && <p style={{ ...mutedText, overflowWrap: 'anywhere' }}>{place}</p>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Chip>{t(`campo.workType.${job.work_type}`, { defaultValue: job.work_type })}</Chip>
          {(job.priority === 'high' || job.priority === 'critical') && (
            <Chip tone="danger">{t(`campo.priority.${job.priority}`)}</Chip>
          )}
          {when && <span style={mutedText}>{when}</span>}
        </div>
      </Link>
    </li>
  );
}

export function CampoHome() {
  const { t } = useTranslation();
  const jobs = useQuery({ queryKey: campoKeys.jobs, queryFn: fetchMyJobs, refetchInterval: 60_000 });
  const groups = new Map<JobGroup, FieldJob[]>();
  for (const job of jobs.data ?? []) {
    const group = jobGroup(job);
    groups.set(group, [...(groups.get(group) ?? []), job]);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h1 style={{ ...pageTitle, margin: 0 }}>{t('campo.jobs.title')}</h1>
        <button type="button" className="punto-btn-secondary" disabled={jobs.isFetching} onClick={() => { void jobs.refetch(); }}>
          {t('campo.jobs.refresh')}
        </button>
      </div>
      {jobs.isLoading && <LoadingState />}
      {jobs.isError && <ErrorState message={t('campo.jobs.loadError')} onRetry={() => { void jobs.refetch(); }} />}
      {jobs.data && jobs.data.length === 0 && <EmptyState message={t('campo.jobs.empty')} />}
      {JOB_GROUPS.filter(group => groups.has(group)).map(group => (
        <section key={group} aria-labelledby={`campo-group-${group}`}>
          <h2 id={`campo-group-${group}`} style={sectionTitle}>
            {t(`campo.jobs.groups.${group}`)} ({groups.get(group)!.length})
          </h2>
          <ul className="punto-list">
            {groups.get(group)!.map(job => <JobCard key={job.id} job={job} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}
