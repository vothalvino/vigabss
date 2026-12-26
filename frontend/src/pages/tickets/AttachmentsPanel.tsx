// Files attached to a ticket: list, download, and add or delete for those who may.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@/api/useMutation';
import { tokenStore, authedFetch } from '@/api/client';
import { parseApiError } from '@/api/errors';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';
import { btnPrimary, card, cardTitle, commentDeleteBtn, errStyle } from './ticketStyles';

const API_BASE = '/api/v1';

interface TicketAttachment {
  id: number;
  filename: string;
  original_filename: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

async function fetchAttachments(ticketId: number): Promise<TicketAttachment[]> {
  const token = tokenStore.getAccess();
  const res = await authedFetch(`${API_BASE}/tickets/${ticketId}/attachments`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) return [];
  const body = await res.json() as { data: TicketAttachment[] };
  return body.data ?? [];
}

async function deleteAttachment(ticketId: number, attachmentId: number): Promise<void> {
  const res = await authedFetch(`${API_BASE}/tickets/${ticketId}/attachments/${attachmentId}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw new Error('Failed to delete attachment');
}

export function AttachmentsPanel({ ticketId }: { ticketId: number }) {
  const { user } = useAuth();
  const { t } = useTranslation();
  const [uploading, setUploading] = useState(false);
  const [uploadErr, setUploadErr] = useState('');

  const { data: attachments = [], refetch } = useQuery({
    queryKey: ['ticket-attachments', ticketId],
    queryFn: () => fetchAttachments(ticketId),
  });

  const deleteMut = useMutation({
    mutationFn: (attachmentId: number) => deleteAttachment(ticketId, attachmentId),
    onSuccess: () => void refetch(),
  });

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadErr('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await authedFetch(`${API_BASE}/tickets/${ticketId}/attachments`, {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(parseApiError(err, 'Upload failed'));
      }
      void refetch();
    } catch (err) {
      setUploadErr((err as Error).message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  const fmtSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div style={{ ...card, marginTop: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
        <h3 style={{ ...cardTitle, margin: 0 }}>{t('ticketDetail.attachments')}</h3>
        {can(user, 'ticket_attachments.create') && (
          <label style={{ ...btnPrimary, fontSize: '0.78rem', padding: '4px 12px', cursor: 'pointer' }}>
            {uploading ? t('ticketDetail.attachmentsUploading') : t('ticketDetail.attachmentsUpload')}
            <input type="file" style={{ display: 'none' }} disabled={uploading} onChange={e => void handleFileChange(e)} />
          </label>
        )}
      </div>

      {uploadErr && <div style={errStyle}>{uploadErr}</div>}

      {attachments.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: 0 }}>{t('ticketDetail.attachmentsNone')}</p>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {attachments.map(att => (
            <li key={att.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid var(--border)', fontSize: '0.85rem' }}>
              <span style={{ flex: 1, color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{att.original_filename}</span>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>{fmtSize(att.file_size)}</span>
              <a
                href={`${API_BASE}/tickets/${ticketId}/attachments/${att.id}/download`}
                style={{ color: 'var(--link)', fontSize: '0.78rem', textDecoration: 'none' }}
                download={att.original_filename}
              >
                {t('ticketDetail.attachmentsDownload')}
              </a>
              {can(user, 'ticket_attachments.delete') && (
                <button
                  style={{ ...commentDeleteBtn, fontSize: '0.75rem', padding: '2px 8px' }}
                  disabled={deleteMut.isPending}
                  onClick={() => deleteMut.mutate(att.id)}
                >
                  {t('ticketDetail.attachmentsDelete')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
