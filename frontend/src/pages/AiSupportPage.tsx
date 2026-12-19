// =============================================================================
// VigaBSS 5.0 — AI Customer Support Page (Section 21)
// =============================================================================
// The one AI Support page. It used to be two menu items — this page and a
// separate "AI Assistant" settings page — which read as two products.
//   1. Conversations  — conversation list + message thread + escalation
//   2. Knowledge Base — article search/create/embed
//   3. Settings       — the reply assistant's policy, providers, phrase
//                       library and forbidden terms (AIAssistantSettings)
//   4. Metrics        — chat KPIs, then the reply assistant's activity log
// NOC Insights is network tooling and lives on its own page
// (NocInsightsPage), which renders NocInsightsTab from this file.
// =============================================================================

import { useNoDevices, DemoDataNote } from '@/lib/networkDemo';
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { localToday } from '@/lib/dates';
import { apiFetch } from '@/api/apiFetch';
import { AIAssistantSettings, AuditTab } from './AIAssistantSettings';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Tab = 'chat' | 'kb' | 'settings' | 'metrics';
const TABS: Tab[] = ['chat', 'kb', 'settings', 'metrics'];

/** `?tab=settings` opens a tab directly; the old settings URL redirects with it. */
function initialTab(): Tab {
  const wanted = new URLSearchParams(window.location.search).get('tab');
  return TABS.includes(wanted as Tab) ? (wanted as Tab) : 'chat';
}

interface SupportConversation {
  id: number;
  organization_id: number;
  client_id: number | null;
  channel: string;
  status: string;
  intent: string | null;
  confidence: number | null;
  created_at: string;
  updated_at: string;
}

interface SupportMessage {
  id: number;
  conversation_id: number;
  role: string;
  content: string;
  created_at: string;
}

interface KbArticle {
  id: number;
  organization_id: number;
  title: string;
  body: string;
  category: string | null;
  locale: string;
  tags: string[] | null;
  is_published: number;
  created_at: string;
}

interface SupportMetrics {
  resolution_rate: number | null;
  escalation_rate: number | null;
  avg_handle_time_seconds: number | null;
  csat: number | null;
  total_conversations: number;
  total_escalations: number;
}

interface NocInsight {
  id: number;
  organization_id: number;
  insight_type: string;
  alert_id: number | null;
  confidence: number | null;
  summary: string | null;
  recommendation: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Shared sub-components
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: string }) {
  const color =
    status === 'open' ? '#2563eb' :
    status === 'resolved' ? '#16a34a' :
    status === 'escalated' ? '#dc2626' :
    status === 'published' ? '#16a34a' :
    '#d97706';
  return (
    <span style={{
      background: color, color: '#fff',
      borderRadius: 4, padding: '2px 8px', fontSize: 12, fontWeight: 600,
    }}>
      {status}
    </span>
  );
}

function ActionButton({
  onClick, label, variant = 'primary', disabled = false,
}: {
  onClick: () => void;
  label: string;
  variant?: 'primary' | 'danger' | 'secondary';
  disabled?: boolean;
}) {
  const bg = variant === 'danger' ? '#dc2626' : variant === 'secondary' ? '#6b7280' : '#2563eb';
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      style={{
        background: disabled ? '#9ca3af' : bg, color: 'var(--bg-card)', border: 'none',
        borderRadius: 4, padding: '4px 10px', cursor: disabled ? 'not-allowed' : 'pointer',
        fontSize: 12, marginRight: 4,
      }}
    >
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Chat Tab
// ---------------------------------------------------------------------------

function ChatTab() {
  const { t } = useTranslation();
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [selected, setSelected] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [msgLoading, setMsgLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [input, setInput] = useState('');
  const [newClientId, setNewClientId] = useState('');
  const [newMessage, setNewMessage] = useState('');

  const loadConversations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<{ data: SupportConversation[] }>('/support/conversations');
      setConversations(data.data);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadConversations(); }, [loadConversations]);

  const loadMessages = useCallback(async (conv: SupportConversation) => {
    setMsgLoading(true);
    try {
      // The thread lives on GET /conversations/:id, which returns { conversation, messages }.
      const data = await apiFetch<{ data: { messages: SupportMessage[] } }>(`/support/conversations/${conv.id}`);
      setMessages(data.data.messages);
    } catch (e) {
      setError(String(e));
    } finally {
      setMsgLoading(false);
    }
  }, []);

  const handleSelect = (conv: SupportConversation) => {
    setSelected(conv);
    loadMessages(conv);
  };

  const handleNewConversation = async () => {
    const clientId = Number(newClientId);
    if (!clientId || !newMessage.trim()) return;
    try {
      // The create endpoint requires clientId + an opening message and returns
      // { conversation, messages }, so select the nested conversation row.
      const data = await apiFetch<{ data: { conversation: SupportConversation; messages: SupportMessage[] } }>('/support/conversations', {
        method: 'POST',
        body: JSON.stringify({ clientId, channel: 'web', message: newMessage.trim() }),
      });
      setNewClientId('');
      setNewMessage('');
      await loadConversations();
      handleSelect(data.data.conversation);
    } catch (e) {
      setError(String(e));
    }
  };

  const handleSend = async () => {
    if (!selected || !input.trim()) return;
    setSending(true);
    try {
      await apiFetch(`/support/conversations/${selected.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: input.trim() }),
      });
      setInput('');
      loadMessages(selected);
    } catch (e) {
      setError(String(e));
    } finally {
      setSending(false);
    }
  };

  const handleEscalate = async () => {
    if (!selected) return;
    try {
      await apiFetch(`/support/conversations/${selected.id}/escalate`, { method: 'POST' });
      await loadConversations();
      const updated = conversations.find(c => c.id === selected.id);
      if (updated) setSelected({ ...updated, status: 'escalated' });
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div style={{ display: 'flex', gap: 16, height: 480 }}>
      {/* Conversation list */}
      <div style={{ width: 240, borderRight: '1px solid var(--border)', overflowY: 'auto' }}>
        <div style={{ padding: '8px 0', display: 'grid', gap: 4 }}>
          <input
            type="number"
            value={newClientId}
            onChange={e => setNewClientId(e.target.value)}
            placeholder={t('ui.aiSupportPage.clientId')}
            style={{ padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 4, fontSize: 13 }}
          />
          <input
            value={newMessage}
            onChange={e => setNewMessage(e.target.value)}
            placeholder={t('aiSupport.chat.send')}
            style={{ padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 4, fontSize: 13 }}
          />
          <ActionButton
            onClick={handleNewConversation}
            label={t('aiSupport.chat.newConversation')}
            disabled={!newClientId.trim() || !newMessage.trim()}
          />
        </div>
        {error && <div style={{ color: 'var(--danger)', fontSize: 12, padding: '0 4px' }}>{error}</div>}
        {loading ? (
          <div style={{ color: 'var(--text-muted)', padding: 8, fontSize: 13 }}>...</div>
        ) : conversations.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', padding: 8, fontSize: 13 }}>
            {t('aiSupport.chat.noConversations')}
            <br />{t('aiSupport.chat.startNew')}
          </div>
        ) : (
          conversations.map(conv => (
            <div
              key={conv.id}
              onClick={() => handleSelect(conv)}
              style={{
                padding: '8px 10px',
                cursor: 'pointer',
                background: selected?.id === conv.id ? 'var(--info-soft)' : 'transparent',
                borderLeft: selected?.id === conv.id ? '3px solid #2563eb' : '3px solid transparent',
                fontSize: 13,
              }}
            >
              <div style={{ fontWeight: 600 }}>#{conv.id}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t('aiSupport.chat.channel')}: {conv.channel}</div>
              <StatusBadge status={conv.status} />
            </div>
          ))
        )}
      </div>

      {/* Message thread */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
        {!selected ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}>
            {t('aiSupport.chat.startNew')}
          </div>
        ) : (
          <>
            <div style={{ padding: '4px 0 8px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 8, alignItems: 'center' }}>
              <strong>#{selected.id}</strong>
              <StatusBadge status={selected.status} />
              {selected.intent && (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {t('aiSupport.chat.intent')}: {selected.intent}
                  {selected.confidence != null && ` (${Math.round(selected.confidence * 100)}%)`}
                </span>
              )}
              <div style={{ marginLeft: 'auto' }}>
                <ActionButton
                  onClick={handleEscalate}
                  label={t('aiSupport.chat.escalate')}
                  variant="danger"
                  disabled={selected.status === 'escalated' || selected.status === 'resolved'}
                />
              </div>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0' }}>
              {msgLoading ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>{t('aiSupport.chat.typing')}</div>
              ) : (
                messages.map(msg => (
                  <div
                    key={msg.id}
                    style={{
                      marginBottom: 8,
                      display: 'flex',
                      flexDirection: msg.role === 'user' ? 'row-reverse' : 'row',
                      gap: 8,
                    }}
                  >
                    <div style={{
                      maxWidth: '70%',
                      background: msg.role === 'user' ? '#2563eb' : 'var(--bg-subtle)',
                      color: msg.role === 'user' ? '#fff' : 'var(--text-primary)',
                      borderRadius: 8,
                      padding: '6px 12px',
                      fontSize: 13,
                    }}>
                      <div style={{ fontWeight: 600, fontSize: 11, marginBottom: 2, opacity: 0.75 }}>{msg.role}</div>
                      {msg.content}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, paddingTop: 8 }}>
              <input
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                placeholder={t('aiSupport.chat.send')}
                style={{ flex: 1, padding: '6px 10px', border: '1px solid var(--border)', borderRadius: 4, fontSize: 13 }}
              />
              <ActionButton onClick={handleSend} label={t('aiSupport.chat.send')} disabled={sending || !input.trim()} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Knowledge Base Tab
// ---------------------------------------------------------------------------

function KbTab() {
  const { t } = useTranslation();
  const [articles, setArticles] = useState<KbArticle[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [embedding, setEmbedding] = useState<number | null>(null);
  const [form, setForm] = useState({
    title: '',
    body: '',
    category: '',
    locale: 'es',
    tags: '',
    is_published: false,
  });

  const load = useCallback(async (q?: string) => {
    setLoading(true);
    setError('');
    try {
      const qs = q ? `/search?q=${encodeURIComponent(q)}` : '';
      const data = await apiFetch<{ data: KbArticle[] }>(`/support/kb${qs}`);
      setArticles(data.data);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleSearch = () => { load(search); };

  const handleCreate = async () => {
    setCreating(true);
    setError('');
    try {
      await apiFetch('/support/kb', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          body: form.body,
          category: form.category || undefined,
          locale: form.locale,
          tags: form.tags ? form.tags.split(',').map(t => t.trim()).filter(Boolean) : undefined,
          is_published: form.is_published,
        }),
      });
      setShowCreate(false);
      setForm({ title: '', body: '', category: '', locale: 'es', tags: '', is_published: false });
      load();
    } catch (e) {
      setError(String(e));
    } finally {
      setCreating(false);
    }
  };

  // Drafts are listed too, so they can be published from here (RTE-06).
  const handleTogglePublished = async (a: KbArticle) => {
    setError('');
    try {
      await apiFetch(`/support/kb/${a.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_published: !a.is_published }),
      });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const handleEmbed = async (id: number) => {
    setEmbedding(id);
    try {
      await apiFetch(`/support/kb/${id}/embed`, { method: 'POST' });
      alert('Embedding generated');
    } catch (e) {
      alert(String(e));
    } finally {
      setEmbedding(null);
    }
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <input
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleSearch(); }}
          placeholder={t('aiSupport.kb.search')}
          style={{ flex: 1, padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 4, fontSize: 13 }}
        />
        <ActionButton onClick={handleSearch} label={t('aiSupport.kb.search')} variant="secondary" />
        <ActionButton onClick={() => setShowCreate(!showCreate)} label={t('aiSupport.kb.create')} />
      </div>

      {error && <div style={{ color: 'var(--danger)', marginBottom: 8 }}>{error}</div>}

      {showCreate && (
        <div style={{ background: 'var(--bg-body)', border: '1px solid var(--border)', borderRadius: 6, padding: 16, marginBottom: 16 }}>
          <h4 style={{ marginTop: 0 }}>{t('aiSupport.kb.create')}</h4>
          <div style={{ display: 'grid', gap: 8 }}>
            <div>
              <label style={{ fontSize: 13 }}>{t('aiSupport.kb.title')} *</label>
              <input
                value={form.title}
                onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
                style={{ display: 'block', width: '100%', padding: '4px 8px', marginTop: 2 }}
              />
            </div>
            <div>
              <label style={{ fontSize: 13 }}>{t('aiSupport.kb.body')} *</label>
              <textarea
                value={form.body}
                onChange={e => setForm(f => ({ ...f, body: e.target.value }))}
                rows={4}
                style={{ display: 'block', width: '100%', padding: '4px 8px', marginTop: 2, fontFamily: 'inherit', fontSize: 13 }}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <div>
                <label style={{ fontSize: 13 }}>{t('aiSupport.kb.category')}</label>
                <input
                  value={form.category}
                  onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                  style={{ display: 'block', width: '100%', padding: '4px 8px', marginTop: 2 }}
                />
              </div>
              <div>
                <label style={{ fontSize: 13 }}>{t('aiSupport.kb.locale')}</label>
                <select
                  value={form.locale}
                  onChange={e => setForm(f => ({ ...f, locale: e.target.value }))}
                  style={{ display: 'block', width: '100%', padding: '4px 8px', marginTop: 2 }}
                >
                  <option value="es">es</option>
                  <option value="en">en</option>
                  <option value="pt">pt</option>
                </select>
              </div>
            </div>
            <div>
              <label style={{ fontSize: 13 }}>{t('aiSupport.kb.tags')} {t('ui.aiSupportPage.commaSeparated')}</label>
              <input
                value={form.tags}
                onChange={e => setForm(f => ({ ...f, tags: e.target.value }))}
                placeholder={t('ui.aiSupportPage.billingServiceOutage')}
                style={{ display: 'block', width: '100%', padding: '4px 8px', marginTop: 2 }}
              />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input
                type="checkbox"
                id="kb-published"
                checked={form.is_published}
                onChange={e => setForm(f => ({ ...f, is_published: e.target.checked }))}
              />
              <label htmlFor="kb-published" style={{ fontSize: 13 }}>{t('aiSupport.kb.published')}</label>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <ActionButton onClick={handleCreate} label={t('aiSupport.kb.create')} disabled={!form.title || !form.body || creating} />
              <ActionButton onClick={() => setShowCreate(false)} label={t('ui.aiSupportPage.cancel')} variant="secondary" />
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div style={{ color: 'var(--text-muted)' }}>...</div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ background: 'var(--bg-subtle)' }}>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.kb.title')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.kb.category')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.kb.locale')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.kb.published')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('ui.aiSupportPage.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {articles.map(a => (
              <tr key={a.id} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '8px', fontWeight: 600 }}>{a.title}</td>
                <td style={{ padding: '8px', color: 'var(--text-muted)' }}>{a.category ?? '—'}</td>
                <td style={{ padding: '8px' }}>{a.locale}</td>
                <td style={{ padding: '8px' }}>
                  {a.is_published ? <StatusBadge status="published" /> : <StatusBadge status="draft" />}
                </td>
                <td style={{ padding: '8px' }}>
                  <ActionButton
                    onClick={() => handleEmbed(a.id)}
                    label={t('aiSupport.kb.embed')}
                    variant="secondary"
                    disabled={embedding === a.id}
                  />
                  <ActionButton
                    onClick={() => handleTogglePublished(a)}
                    label={a.is_published ? t('aiSupport.kb.unpublish') : t('aiSupport.kb.publish')}
                    variant="secondary"
                  />
                </td>
              </tr>
            ))}
            {articles.length === 0 && (
              <tr>
                <td colSpan={5} style={{ padding: 16, textAlign: 'center', color: 'var(--text-muted)' }}>
                  {t('aiSupport.kb.noArticles')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Metrics Tab
// ---------------------------------------------------------------------------

function MetricsTab() {
  const { t } = useTranslation();
  const [metrics, setMetrics] = useState<SupportMetrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => localToday());

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = `?from=${from}&to=${to}`;
      const data = await apiFetch<{ data: SupportMetrics }>(`/support/metrics${qs}`);
      setMetrics(data.data);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  function fmtPct(v: number | null | undefined) {
    if (v == null) return '—';
    return `${(v * 100).toFixed(1)}%`;
  }
  function fmtTime(v: number | null | undefined) {
    if (v == null) return '—';
    const m = Math.floor(v / 60);
    const s = Math.round(v % 60);
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }

  const kpis: { label: string; value: string }[] = metrics
    ? [
        { label: t('aiSupport.metrics.resolutionRate'), value: fmtPct(metrics.resolution_rate) },
        { label: t('aiSupport.metrics.escalationRate'), value: fmtPct(metrics.escalation_rate) },
        { label: t('aiSupport.metrics.handleTime'), value: fmtTime(metrics.avg_handle_time_seconds) },
        { label: t('aiSupport.metrics.csat'), value: metrics.csat != null ? metrics.csat.toFixed(2) : '—' },
        { label: t('aiSupport.metrics.totalConversations'), value: String(metrics.total_conversations) },
        { label: t('aiSupport.metrics.totalEscalations'), value: String(metrics.total_escalations) },
      ]
    : [];

  return (
    <div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 }}>
        <label style={{ fontSize: 13 }}>{t('aiSupport.metrics.dateRange')}:</label>
        <input
          type="date"
          value={from}
          onChange={e => setFrom(e.target.value)}
          style={{ padding: '4px 8px', fontSize: 13 }}
        />
        <span style={{ fontSize: 13 }}>—</span>
        <input
          type="date"
          value={to}
          onChange={e => setTo(e.target.value)}
          style={{ padding: '4px 8px', fontSize: 13 }}
        />
        <ActionButton onClick={load} label={t('ui.aiSupportPage.apply')} variant="secondary" disabled={loading} />
      </div>

      {error && <div style={{ color: 'var(--danger)', marginBottom: 8 }}>{error}</div>}

      {loading ? (
        <div style={{ color: 'var(--text-muted)' }}>...</div>
      ) : metrics == null ? (
        <div style={{ color: 'var(--text-muted)' }}>{t('aiSupport.metrics.noData')}</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
          {kpis.map(kpi => (
            <div
              key={kpi.label}
              style={{
                background: 'var(--bg-body)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: 20,
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 28, fontWeight: 700, color: '#2563eb' }}>{kpi.value}</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>{kpi.label}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NOC Insights Tab
// ---------------------------------------------------------------------------

// What the list shows while the system has no devices (see lib/networkDemo):
// the kind of notes this page writes, about the sample network on Topology.
function demoInsights(): NocInsight[] {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const row = { organization_id: 0, alert_id: null };
  return [
    { ...row, id: -1, insight_type: 'shift_summary', confidence: 0.9, created_at: ago(12),
      summary: 'One access point is down at the South Tower with 31 clients affected; the rest of the network is stable.',
      recommendation: 'Send a technician to South AP 2 and tell the affected clients.' },
    { ...row, id: -2, insight_type: 'capacity_warning', confidence: 0.82, created_at: ago(64),
      summary: 'The South Tower backhaul has run above 80% of its 500 Mbps every evening this week.',
      recommendation: 'Plan a larger link or move one access point to the North Tower.' },
    { ...row, id: -3, insight_type: 'interference', confidence: 0.67, created_at: ago(190),
      summary: 'North AP 2 shows rising noise on its channel since Tuesday.',
      recommendation: 'Scan the band and move it to a cleaner channel.' },
  ];
}

export function NocInsightsTab() {
  const { t } = useTranslation();
  const [liveInsights, setInsights] = useState<NocInsight[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState('');
  const [error, setError] = useState('');
  const [alertId, setAlertId] = useState('');

  const loadInsights = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<{ data: NocInsight[] }>('/noc-ai/insights');
      setInsights(data.data);
      setLoaded(true);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadInsights(); }, [loadInsights]);

  const runAction = async (type: string, body?: Record<string, unknown>) => {
    setRunning(type);
    setError('');
    try {
      await apiFetch(`/noc-ai/insights/${type}`, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      });
      loadInsights();
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning('');
    }
  };

  const handleExplainAlert = () => {
    if (!alertId.trim()) return;
    runAction('alert-explain', { alertId: Number(alertId) });
  };

  // No devices and nothing written yet: sample notes. The buttons stay, as
  // asking for a real one is how the sample is replaced.
  const isDemo = useNoDevices() && loaded && liveInsights.length === 0;
  const insights = isDemo ? demoInsights() : liveInsights;

  return (
    <div>
      {/* Action bar */}
      <div style={{ background: 'var(--bg-body)', border: '1px solid var(--border)', borderRadius: 6, padding: 12, marginBottom: 16 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <ActionButton
            onClick={() => runAction('shift-summary')}
            label={t('aiSupport.noc.shiftSummary')}
            disabled={running === 'shift-summary'}
          />
          <ActionButton
            onClick={() => runAction('capacity-warning')}
            label={t('aiSupport.noc.capacityWarning')}
            variant="secondary"
            disabled={running === 'capacity-warning'}
          />
          <ActionButton
            onClick={() => runAction('interference')}
            label={t('aiSupport.noc.interference')}
            variant="secondary"
            disabled={running === 'interference'}
          />
          <ActionButton
            onClick={() => runAction('alignment-drift')}
            label={t('aiSupport.noc.alignmentDrift')}
            variant="secondary"
            disabled={running === 'alignment-drift'}
          />
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
          <input
            value={alertId}
            onChange={e => setAlertId(e.target.value)}
            placeholder={t('aiSupport.noc.alertId')}
            style={{ padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 4, fontSize: 13, width: 160 }}
          />
          <ActionButton
            onClick={handleExplainAlert}
            label={t('aiSupport.noc.explainAlert')}
            disabled={!alertId.trim() || running === 'alert-explain'}
          />
        </div>
      </div>

      {error && <div style={{ color: 'var(--danger)', marginBottom: 8 }}>{error}</div>}
      {isDemo && <DemoDataNote />}

      {loading ? (
        <div style={{ color: 'var(--text-muted)' }}>...</div>
      ) : insights.length === 0 ? (
        <div style={{ color: 'var(--text-muted)', padding: 16, textAlign: 'center' }}>
          {t('aiSupport.noc.noInsights')}
        </div>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
          <thead>
            <tr style={{ background: 'var(--bg-subtle)' }}>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.noc.alertType')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.noc.alertId')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.noc.confidence')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.noc.summary')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('aiSupport.noc.recommendation')}</th>
              <th style={{ padding: '8px', textAlign: 'left' }}>{t('ui.aiSupportPage.time')}</th>
            </tr>
          </thead>
          <tbody>
            {insights.map(ins => (
              <tr key={ins.id} style={{ borderBottom: '1px solid var(--border)' }}>
                <td style={{ padding: '8px' }}><StatusBadge status={ins.insight_type} /></td>
                <td style={{ padding: '8px', color: 'var(--text-muted)' }}>{ins.alert_id ?? '—'}</td>
                <td style={{ padding: '8px' }}>
                  {ins.confidence != null ? `${Math.round(ins.confidence * 100)}%` : '—'}
                </td>
                <td style={{ padding: '8px', maxWidth: 240, fontSize: 12 }}>{ins.summary ?? '—'}</td>
                <td style={{ padding: '8px', maxWidth: 240, fontSize: 12, color: '#2563eb' }}>
                  {ins.recommendation ?? '—'}
                </td>
                <td style={{ padding: '8px', fontSize: 12, color: 'var(--text-muted)' }}>
                  {new Date(ins.created_at).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export function AiSupportPage() {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<Tab>(initialTab);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'chat', label: t('aiSupport.tabs.chat') },
    { id: 'kb', label: t('aiSupport.tabs.kb') },
    { id: 'settings', label: t('aiSupport.tabs.settings') },
    { id: 'metrics', label: t('aiSupport.tabs.metrics') },
  ];

  return (
    <div style={{ padding: 24 }}>
      <h2 style={{ marginTop: 0 }}>{t('aiSupport.title')}</h2>

      <div style={{ borderBottom: '2px solid #e5e7eb', marginBottom: 20, display: 'flex', gap: 0 }}>
        {tabs.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            style={{
              padding: '10px 18px',
              border: 'none',
              borderBottom: activeTab === tab.id ? '2px solid #2563eb' : '2px solid transparent',
              background: 'transparent',
              cursor: 'pointer',
              fontWeight: activeTab === tab.id ? 600 : 400,
              color: activeTab === tab.id ? '#2563eb' : 'var(--text-secondary)',
              fontSize: 14,
              marginBottom: -2,
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'chat' && <ChatTab />}
      {activeTab === 'kb' && <KbTab />}
      {activeTab === 'settings' && <AIAssistantSettings embedded />}
      {activeTab === 'metrics' && (
        <>
          <MetricsTab />
          <h3 style={{ margin: '32px 0 12px' }}>{t('aiSupport.replyActivity')}</h3>
          <AuditTab />
        </>
      )}
    </div>
  );
}
