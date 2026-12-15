// What counts have come out short and over by: this month and since the first
// cashier. Short and over are shown apart, with the net beside them, because
// two large differences in opposite directions net to nothing and would hide
// both. A review does not change these figures: an approved difference still
// counts. Both closing counts and opening counts (against the last close) are
// in them.
import { useTranslation } from 'react-i18next';
import { formatMoney } from '@/lib/money';

export interface DifferenceFigures { short: number; over: number; net: number; counts: number }
export interface CashierDifferences { month: DifferenceFigures; all: DifferenceFigures }

const ZERO: DifferenceFigures = { short: 0, over: 0, net: 0, counts: 0 };

/** Everyone's figures added up, for the company-wide line. */
export function sumDifferences(list: (CashierDifferences | undefined)[]): CashierDifferences {
  const add = (pick: (d: CashierDifferences) => DifferenceFigures): DifferenceFigures => {
    let short = 0; let over = 0; let counts = 0;
    for (const d of list) {
      if (!d) continue;
      const f = pick(d);
      short += Math.round(f.short * 100); over += Math.round(f.over * 100); counts += f.counts;
    }
    return { short: short / 100, over: over / 100, net: (over - short) / 100, counts };
  };
  return { month: add((d) => d.month), all: add((d) => d.all) };
}

/** +$3.50, −$46.50, or $0.00. */
export function signedMoney(value: number): string {
  if (Math.round(value * 100) === 0) return formatMoney(0);
  return `${value > 0 ? '+' : '−'}${formatMoney(Math.abs(value))}`;
}

const card: React.CSSProperties = {
  background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: 8, padding: '16px 20px', marginBottom: 16,
};
const th: React.CSSProperties = { textAlign: 'left', padding: '4px 12px 4px 0', fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 };
const td: React.CSSProperties = { padding: '4px 12px 4px 0', fontVariantNumeric: 'tabular-nums' };

export function CashierDifferencesBox({ title, differences }: { title: string; differences?: CashierDifferences }) {
  const { t } = useTranslation();
  const d = differences ?? { month: ZERO, all: ZERO };
  const rows: [string, DifferenceFigures][] = [[t('cashierDifferences.month'), d.month], [t('cashierDifferences.all'), d.all]];
  return (
    <section style={card} aria-label={title}>
      <h2 style={{ margin: '0 0 4px', fontSize: '1rem' }}>{title}</h2>
      <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>{t('cashierDifferences.hint')}</p>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={th} />
              <th style={th}>{t('cashierDifferences.short')}</th>
              <th style={th}>{t('cashierDifferences.over')}</th>
              <th style={th}>{t('cashierDifferences.net')}</th>
              <th style={th}>{t('cashierDifferences.counts')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, f]) => (
              <tr key={label}>
                <th scope="row" style={{ ...th, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{label}</th>
                <td style={{ ...td, color: f.short > 0 ? 'var(--danger)' : undefined }}>{formatMoney(f.short)}</td>
                <td style={td}>{formatMoney(f.over)}</td>
                <td style={{ ...td, fontWeight: 600, color: f.net < 0 ? 'var(--danger)' : undefined }}>{signedMoney(f.net)}</td>
                <td style={td}>{f.counts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
