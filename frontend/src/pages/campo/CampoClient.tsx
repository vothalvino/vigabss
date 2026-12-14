// =============================================================================
// Field mode (/campo/clientes/:id) — one client
// =============================================================================
// Who they are and where, with call and map buttons; their service lines;
// the equipment they hold; and their open work orders.
// =============================================================================

import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { ErrorState, LoadingState } from '@/components/FetchStates';
import { telHref } from '../ruta/rutaApi';
import { StatusChip, mutedText, pageTitle, sectionTitle } from '../punto/puntoUi';
import { clientKeys, clientMapHref, fetchClient, fetchClientContracts, fetchClientJobs } from './campoApi';
import { ClientEquipmentCard } from './CampoJobExtras';
import { JobStatusChip, formatVisitTime } from './campoUi';

export function CampoClient() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const id = Number(useParams().id);
  const valid = Number.isInteger(id) && id > 0;
  const canContracts = can(user, 'contracts.view');
  const canJobs = can(user, 'work_orders.view');
  const client = useQuery({ queryKey: clientKeys.client(id), queryFn: () => fetchClient(id), enabled: valid });
  const contracts = useQuery({ queryKey: clientKeys.contracts(id), queryFn: () => fetchClientContracts(id), enabled: valid && canContracts });
  const jobs = useQuery({ queryKey: clientKeys.jobs(id), queryFn: () => fetchClientJobs(id), enabled: valid && canJobs });

  if (client.isLoading) return <LoadingState />;
  if (client.isError || !client.data) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <ErrorState message={t('campo.client.loadError')} onRetry={() => { void client.refetch(); }} />
        <Link to="/campo/clientes" className="punto-btn-secondary">{t('campo.client.back')}</Link>
      </div>
    );
  }

  const data = client.data;
  const place = [data.address, data.city].filter(Boolean).join(', ');
  const map = clientMapHref(data);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <Link to="/campo/clientes" className="punto-header-link" style={{ alignSelf: 'flex-start' }}>‹ {t('campo.client.back')}</Link>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <h1 style={{ ...pageTitle, margin: 0, overflowWrap: 'anywhere' }}>{data.name}</h1>
        <StatusChip status={data.status} />
      </div>

      <section className="punto-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-label={t('campo.job.where')}>
        <p style={mutedText}>{t('campo.client.number', { id: data.id })}</p>
        {place && <p style={{ margin: 0, overflowWrap: 'anywhere' }}>{place}</p>}
        {(data.phone || map) && (
          <div className="campo-links">
            {data.phone && <a className="punto-btn-secondary" href={telHref(data.phone)}>{t('campo.job.call', { phone: data.phone })}</a>}
            {map && <a className="punto-btn-secondary" href={map} target="_blank" rel="noopener noreferrer">{t('campo.job.map')}</a>}
          </div>
        )}
      </section>

      {canContracts && (
        <section className="punto-card" aria-labelledby="campo-client-service" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 id="campo-client-service" style={{ ...sectionTitle, margin: 0 }}>{t('campo.client.service')}</h2>
          {contracts.isError && <p style={mutedText}>{t('campo.client.serviceError')}</p>}
          {contracts.data && contracts.data.length === 0 && <p style={mutedText}>{t('campo.client.noService')}</p>}
          {contracts.data && contracts.data.length > 0 && (
            <ul className="punto-list">
              {contracts.data.map(contract => (
                <li key={contract.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                  <span>
                    {t('campo.client.contract', { id: contract.id })}
                    {contract.ip_address && <span style={{ ...mutedText, display: 'block' }}>{contract.ip_address}</span>}
                  </span>
                  <StatusChip status={contract.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {can(user, 'assets.view') && <ClientEquipmentCard clientId={data.id} />}

      {canJobs && (
        <section className="punto-card" aria-labelledby="campo-client-jobs" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h2 id="campo-client-jobs" style={{ ...sectionTitle, margin: 0 }}>{t('campo.client.jobs')}</h2>
          {jobs.isError && <p style={mutedText}>{t('campo.client.jobsError')}</p>}
          {jobs.data && jobs.data.length === 0 && <p style={mutedText}>{t('campo.client.noJobs')}</p>}
          {jobs.data && jobs.data.length > 0 && (
            <ul className="punto-list">
              {jobs.data.map(job => (
                <li key={job.id}>
                  <Link to={`/campo/trabajo/${job.id}`} className="punto-list-link" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                    <span style={{ overflowWrap: 'anywhere' }}>
                      {job.title}
                      <span style={{ ...mutedText, display: 'block' }}>{formatVisitTime(job.scheduled_at, i18n.language)}</span>
                    </span>
                    <JobStatusChip status={job.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
