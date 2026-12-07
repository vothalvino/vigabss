// The Quotes tab of a client's page: this client's quotes, newest first, each
// linking to the quote. "New quote" opens the same window as the Quotes page,
// with the client already chosen.
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { formatMoney } from '@/lib/money';
import { GenerateQuoteModal } from '@/components/GenerateQuoteModal';
import { styles } from '../crudStyles';

interface Quote {
  id: number;
  quote_number: string | null;
  valid_until: string | null;
  total: string | number | null;
  currency: string | null;
  status: string;
  converted_invoice_id?: number | null;
}

async function fetchClientQuotes(clientId: number): Promise<Quote[]> {
  const res = await apiFetch<{ data: Quote[] }>(`/quotes?client_id=${clientId}&limit=100&order_by=id&order=DESC`);
  return res.data ?? [];
}

export function ClientQuotesTab({ clientId, clientName }: { clientId: number; clientName: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showNew, setShowNew] = useState(false);
  const { data: quotes = [], isLoading, error } = useQuery({ queryKey: ['quotes', 'client', clientId], queryFn: () => fetchClientQuotes(clientId) });

  return (
    <>
      {can(user, 'quotes.create') && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.75rem' }}>
          <button type="button" style={styles.btnPrimary} onClick={() => setShowNew(true)}>{t('clientQuotes.new')}</button>
        </div>
      )}
      {isLoading && <p style={styles.msg}>{t('clientQuotes.loading')}</p>}
      {error && <p style={styles.msg} role="alert">{t('clientQuotes.failed')}</p>}
      {!isLoading && !error && quotes.length === 0 && <p style={styles.msg}>{t('clientQuotes.none')}</p>}
      {quotes.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>{t('clientQuotes.number')}</th>
                <th style={styles.th}>{t('clientQuotes.total')}</th>
                <th style={styles.th}>{t('clientQuotes.validUntil')}</th>
                <th style={styles.th}>{t('clientQuotes.status')}</th>
              </tr>
            </thead>
            <tbody>
              {quotes.map(q => (
                <tr key={q.id} style={styles.tr}>
                  <td style={styles.td}>
                    <Link to={`/quotes/${q.id}`} style={{ color: 'var(--accent)', textDecoration: 'none', fontWeight: 600 }}>
                      {q.quote_number || `#${q.id}`}
                    </Link>
                  </td>
                  <td style={{ ...styles.td, fontVariantNumeric: 'tabular-nums' }}>{formatMoney(q.total, q.currency ?? undefined)}</td>
                  <td style={styles.td}>{q.valid_until ? String(q.valid_until).slice(0, 10) : '—'}</td>
                  <td style={styles.td}>
                    {t(`clientQuotes.statuses.${q.status}`, { defaultValue: q.status })}
                    {q.converted_invoice_id ? <> · <Link to={`/invoices/${q.converted_invoice_id}`} style={{ color: 'var(--accent)' }}>{t('clientQuotes.invoiced')}</Link></> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {showNew && (
        <GenerateQuoteModal
          lockedClientId={clientId}
          lockedClientName={clientName}
          onClose={() => setShowNew(false)}
          onGenerated={(quote) => {
            queryClient.invalidateQueries({ queryKey: ['quotes'] });
            navigate(`/quotes/${quote.id}`);
          }}
        />
      )}
    </>
  );
}
