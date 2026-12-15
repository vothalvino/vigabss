// A search box for a list page.
//
// The page keeps the term it sends to the server; this box holds what is being
// typed and hands the term over a moment after the typing stops, so a list is
// not asked for on every key.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface ListSearchProps {
  /** Called with the trimmed term once typing pauses ('' when cleared). */
  onSearch: (term: string) => void;
  /** What can be searched, e.g. "Search by subject, client or number". */
  placeholder: string;
}

export function ListSearch({ onSearch, placeholder }: ListSearchProps) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const sent = useRef('');
  const send = useRef(onSearch);
  send.current = onSearch;

  useEffect(() => {
    const term = text.trim();
    if (term === sent.current) return undefined;
    const handle = setTimeout(() => { sent.current = term; send.current(term); }, 300);
    return () => clearTimeout(handle);
  }, [text]);

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 240px', maxWidth: 380 }}>
      <input
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={e => setText(e.target.value)}
        style={{ flex: 1, minWidth: 0, padding: '7px 10px', border: '1px solid var(--border-strong)', borderRadius: 6, background: 'var(--bg-card)', color: 'var(--text-primary)', fontSize: '0.875rem' }}
      />
      {text && (
        <button type="button" onClick={() => setText('')} style={{ padding: '6px 10px', border: '1px solid var(--border)', borderRadius: 6, background: 'transparent', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '0.8rem' }}>
          {t('listSearch.clear')}
        </button>
      )}
    </span>
  );
}
