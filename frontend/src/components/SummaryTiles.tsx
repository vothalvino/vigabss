// The key facts of a record on one screen: a row of tiles, each a figure with
// a label and an optional note. A tile with onOpen is a button that opens the
// tab holding the detail behind the figure.

export interface SummaryTile {
  key: string;
  label: string;
  value: string;
  note?: string;
  tone?: 'ok' | 'warn' | 'bad';
  onOpen?: () => void;
}

const TONE: Record<NonNullable<SummaryTile['tone']>, string> = {
  ok: 'var(--success)',
  warn: 'var(--warning)',
  bad: 'var(--danger)',
};

export function SummaryTiles({ tiles }: { tiles: SummaryTile[] }) {
  return (
    <div style={grid}>
      {tiles.map(tile => {
        const body = (
          <>
            <span style={label}>{tile.label}</span>
            <span style={{ ...value, ...(tile.tone ? { color: TONE[tile.tone] } : {}) }}>{tile.value}</span>
            {tile.note && <span style={note}>{tile.note}</span>}
          </>
        );
        return tile.onOpen ? (
          <button key={tile.key} type="button" style={{ ...card, cursor: 'pointer' }} onClick={tile.onOpen}>
            {body}
          </button>
        ) : (
          <div key={tile.key} style={card}>{body}</div>
        );
      })}
    </div>
  );
}

/** A count from a list fetched with a page limit: "100+" when the page is full. */
export function countText(rows: unknown[] | undefined, limit: number): string {
  if (!rows) return '…';
  return rows.length >= limit ? `${limit}+` : String(rows.length);
}

const grid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
  gap: '0.75rem',
  padding: '1.25rem',
} as const;
const card = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: '0.2rem',
  padding: '0.85rem 1rem',
  background: 'var(--bg-subtle)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  textAlign: 'left',
  font: 'inherit',
  color: 'inherit',
} as const;
const label = { fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 600 } as const;
const value = { fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-primary)' } as const;
const note = { fontSize: '0.75rem', color: 'var(--text-muted)' } as const;
