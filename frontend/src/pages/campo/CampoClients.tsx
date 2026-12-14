// =============================================================================
// Field mode (/campo/clientes) — find a client
// =============================================================================
// Type part of a name, a phone, an email or the client number; the matches
// open the client's screen.
// =============================================================================

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingState } from '@/components/FetchStates';
import { StatusChip, mutedText, pageTitle } from '../punto/puntoUi';
import { clientKeys, searchClients } from './campoApi';

const MIN_CHARS = 2;

export function CampoClients() {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  const ready = term.length >= MIN_CHARS;
  const found = useQuery({ queryKey: clientKeys.search(term), queryFn: () => searchClients(term), enabled: ready });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h1 style={{ ...pageTitle, margin: 0 }}>{t('campo.clients.title')}</h1>
      <label className="punto-field" style={{ margin: 0 }}>
        <span>{t('campo.clients.search')}</span>
        <input type="search" value={text} autoComplete="off" maxLength={100} onChange={e => setText(e.target.value)} />
      </label>
      {!ready && <p style={mutedText}>{t('campo.clients.hint')}</p>}
      {ready && found.isLoading && <LoadingState />}
      {ready && found.isError && <ErrorState message={t('campo.clients.loadError')} onRetry={() => { void found.refetch(); }} />}
      {ready && found.data && found.data.length === 0 && <EmptyState message={t('campo.clients.none', { term })} />}
      {ready && found.data && found.data.length > 0 && (
        <ul className="punto-list">
          {found.data.map(client => (
            <li key={client.id}>
              <Link to={`/campo/clientes/${client.id}`} className="punto-card punto-list-link" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <strong style={{ overflowWrap: 'anywhere' }}>{client.name}</strong>
                  <StatusChip status={client.status} />
                </span>
                <span style={mutedText}>{[`#${client.id}`, client.phone].filter(Boolean).join(' · ')}</span>
                {(client.address || client.city) && (
                  <span style={{ ...mutedText, overflowWrap: 'anywhere' }}>{[client.address, client.city].filter(Boolean).join(', ')}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
